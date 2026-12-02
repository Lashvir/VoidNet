import path from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDb,
  type AppDatabase,
  type DatabaseConnection,
} from "@/db";
import * as schema from "@/db/schema";

const MIGRATIONS_FOLDER = path.resolve(process.cwd(), "drizzle");

const testDbHolder: { current: AppDatabase | null } = { current: null };

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  const dbProxy = new Proxy({} as AppDatabase, {
    get(_target, prop, receiver) {
      if (!testDbHolder.current) {
        throw new Error("Test database not initialized");
      }
      const value = Reflect.get(testDbHolder.current, prop, receiver);
      return typeof value === "function"
        ? value.bind(testDbHolder.current)
        : value;
    },
  });

  return {
    ...actual,
    db: dbProxy,
  };
});

import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { hashPassword, verifyPassword } from "./password";
import {
  createSession,
  getSessionTokenFromRequest,
  hashSessionToken,
  revokeSessionByToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  validateSessionToken,
} from "./session";
import { isValidOrigin } from "@/lib/security/origin";
import { loginSchema, signupSchema } from "@/lib/validation/auth";

function extractSessionCookie(response: Response): {
  rawHeader: string;
  token: string;
} {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Missing Set-Cookie header");
  }

  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match?.[1]) {
    throw new Error(`Missing ${SESSION_COOKIE_NAME} value in Set-Cookie`);
  }

  return { rawHeader: setCookie, token: match[1] };
}

function makeJsonRequest(
  url: string,
  body: unknown,
  options?: {
    origin?: string | null;
    host?: string | null;
    cookie?: string;
  },
): Request {
  const headers = new Headers({
    "content-type": "application/json",
  });

  const host = options?.host === undefined ? "localhost:3000" : options.host;
  const origin =
    options?.origin === undefined ? "http://localhost:3000" : options.origin;

  if (host !== null) {
    headers.set("host", host);
  }
  if (origin !== null) {
    headers.set("origin", origin);
  }
  if (options?.cookie) {
    headers.set("cookie", options.cookie);
  }

  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("Milestone 2: Authentication", () => {
  let conn: DatabaseConnection;

  beforeEach(() => {
    conn = createDb(":memory:");
    migrate(conn.db, { migrationsFolder: MIGRATIONS_FOLDER });
    testDbHolder.current = conn.db;
  });

  afterEach(() => {
    testDbHolder.current = null;
    conn.sqlite.close();
  });

  describe("password hashing", () => {
    it("hashes with per-user random salt and verifies in constant time", async () => {
      const hash1 = await hashPassword("Sup3rS3cret!");
      const hash2 = await hashPassword("Sup3rS3cret!");

      expect(hash1).not.toBe(hash2);
      expect(hash1.split(":")).toHaveLength(2);
      expect(await verifyPassword("Sup3rS3cret!", hash1)).toBe(true);
      expect(await verifyPassword("Sup3rS3cret!", hash2)).toBe(true);
      expect(await verifyPassword("WrongPassword!", hash1)).toBe(false);
    });

    it("rejects malformed stored hashes safely", async () => {
      expect(await verifyPassword("password", "")).toBe(false);
      expect(await verifyPassword("password", "not-a-valid-hash")).toBe(false);
      expect(await verifyPassword("password", "zz:yy")).toBe(false);
    });
  });

  describe("session token storage and lifecycle", () => {
    it("stores only SHA-256 hash in sessions.id, resolves valid tokens, and cleans up expired/revoked sessions", () => {
      const now = new Date("2026-12-01T12:00:00.000Z");
      conn.db
        .insert(schema.users)
        .values({
          id: "user-1",
          username: "void_user",
          email: "void@example.com",
          passwordHash: "salt:hash",
          createdAt: now,
        })
        .run();

      const { token, session } = createSession("user-1", conn.db, now);

      // Raw 32-byte base64url token is 43 chars and is NOT stored in DB
      expect(Buffer.from(token, "base64url").length).toBe(32);
      expect(session.id).toBe(hashSessionToken(token));
      expect(session.id).not.toBe(token);

      const storedRows = conn.db.select().from(schema.sessions).all();
      expect(storedRows).toHaveLength(1);
      expect(storedRows[0]?.id).toBe(hashSessionToken(token));

      // Lookup by raw token succeeds without exposing passwordHash
      const valid = validateSessionToken(token, conn.db, now);
      expect(valid).not.toBeNull();
      expect(valid?.user.username).toBe("void_user");
      expect("passwordHash" in (valid?.user ?? {})).toBe(false);

      // Passing the DB hash directly as a cookie token fails
      expect(validateSessionToken(session.id, conn.db, now)).toBeNull();

      // Expired session returns null and is removed from DB
      const afterExpiry = new Date(now.getTime() + SESSION_TTL_MS + 1);
      expect(validateSessionToken(token, conn.db, afterExpiry)).toBeNull();
      expect(conn.db.select().from(schema.sessions).all()).toHaveLength(0);

      // Revocation removes active session
      const second = createSession("user-1", conn.db, now);
      expect(validateSessionToken(second.token, conn.db, now)).not.toBeNull();
      revokeSessionByToken(second.token, conn.db);
      expect(validateSessionToken(second.token, conn.db, now)).toBeNull();

      // Oversized token is rejected immediately
      expect(validateSessionToken("a".repeat(129), conn.db, now)).toBeNull();

      // Cookie parser skips empty duplicate cookies ahead of a valid one
      const dupCookieReq = new Request("http://localhost:3000/api/auth/me", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=; ${SESSION_COOKIE_NAME}=valid-token-123`,
        },
      });
      expect(getSessionTokenFromRequest(dupCookieReq)).toBe("valid-token-123");
    });
  });

  describe("Zod validation and normalization", () => {
    it("normalizes email to trimmed lowercase and enforces username rules", () => {
      const signup = signupSchema.safeParse({
        username: "  Alice_01  ",
        email: "  ALICE@Example.COM  ",
        password: "strongpassword123",
      });
      expect(signup.success).toBe(true);
      if (signup.success) {
        expect(signup.data.username).toBe("Alice_01");
        expect(signup.data.email).toBe("alice@example.com");
      }

      const login = loginSchema.safeParse({
        email: "  ALICE@Example.COM ",
        password: "x",
      });
      expect(login.success).toBe(true);
      if (login.success) {
        expect(login.data.email).toBe("alice@example.com");
      }

      // Invalid usernames
      expect(
        signupSchema.safeParse({
          username: "ab",
          email: "a@example.com",
          password: "strongpassword123",
        }).success,
      ).toBe(false);
      expect(
        signupSchema.safeParse({
          username: "a".repeat(21),
          email: "a@example.com",
          password: "strongpassword123",
        }).success,
      ).toBe(false);
      expect(
        signupSchema.safeParse({
          username: "bad-name!",
          email: "a@example.com",
          password: "strongpassword123",
        }).success,
      ).toBe(false);
    });
  });

  describe("Origin vs Host check", () => {
    it("accepts matching origin and host and rejects missing or mismatched values", () => {
      const okReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
      });
      expect(isValidOrigin(okReq)).toBe(true);

      const caseInsensitiveReq = new Request("https://VoidNet.dev/api/auth/login", {
        method: "POST",
        headers: {
          host: "VoidNet.dev",
          origin: "https://voidnet.dev",
        },
      });
      expect(isValidOrigin(caseInsensitiveReq)).toBe(true);

      const mismatchReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "https://evil.example",
        },
      });
      expect(isValidOrigin(mismatchReq)).toBe(false);

      const missingOriginReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
        },
      });
      expect(isValidOrigin(missingOriginReq)).toBe(false);

      const nullOriginReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "null",
        },
      });
      expect(isValidOrigin(nullOriginReq)).toBe(false);
    });
  });

  describe("auth API routes", () => {
    it("enforces Origin vs Host on signup, login, and logout", async () => {
      const badSignup = await signupPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/signup",
          {
            username: "alice",
            email: "alice@example.com",
            password: "password123",
          },
          { origin: "https://attacker.test" },
        ),
      );
      expect(badSignup.status).toBe(403);

      const badLogin = await loginPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/login",
          {
            email: "alice@example.com",
            password: "password123",
          },
          { origin: null },
        ),
      );
      expect(badLogin.status).toBe(403);

      const badLogout = await logoutPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/logout",
          {},
          { origin: "https://attacker.test" },
        ),
      );
      expect(badLogout.status).toBe(403);
    });

    it("handles signup, duplicate email/case-insensitive username, login, me, and logout end-to-end", async () => {
      // 1. Signup with uppercase/padded email
      const signupRes = await signupPost(
        makeJsonRequest("http://localhost:3000/api/auth/signup", {
          username: "Alice_01",
          email: "  Alice@Example.COM  ",
          password: "password123",
        }),
      );
      expect(signupRes.status).toBe(201);

      const signupJson = (await signupRes.json()) as {
        user: { id: string; username: string; email: string; passwordHash?: string };
      };
      expect(signupJson.user.username).toBe("Alice_01");
      expect(signupJson.user.email).toBe("alice@example.com");
      expect(signupJson.user.passwordHash).toBeUndefined();

      const { rawHeader, token } = extractSessionCookie(signupRes);
      expect(rawHeader.toLowerCase()).toContain("httponly");
      expect(rawHeader.toLowerCase()).toContain("samesite=lax");
      expect(rawHeader.toLowerCase()).toContain("path=/");

      // DB stores hashed token only
      const storedSession = conn.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, hashSessionToken(token)))
        .get();
      expect(storedSession).toBeDefined();

      // 2. Duplicate email (different casing/whitespace) rejected with 409
      const dupEmailRes = await signupPost(
        makeJsonRequest("http://localhost:3000/api/auth/signup", {
          username: "Bob_02",
          email: "ALICE@example.com",
          password: "password123",
        }),
      );
      expect(dupEmailRes.status).toBe(409);

      // 3. Case-insensitive duplicate username rejected with 409
      const dupUsernameRes = await signupPost(
        makeJsonRequest("http://localhost:3000/api/auth/signup", {
          username: "alice_01",
          email: "other@example.com",
          password: "password123",
        }),
      );
      expect(dupUsernameRes.status).toBe(409);

      // 4. GET /api/auth/me resolves current user with Cache-Control: no-store
      const meRes = await meGet(
        new Request("http://localhost:3000/api/auth/me", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${token}`,
          },
        }),
      );
      expect(meRes.status).toBe(200);
      expect(meRes.headers.get("cache-control")).toBe("no-store");
      const meJson = (await meRes.json()) as {
        user: { username: string; email: string; passwordHash?: string };
      };
      expect(meJson.user.username).toBe("Alice_01");
      expect(meJson.user.email).toBe("alice@example.com");
      expect(meJson.user.passwordHash).toBeUndefined();

      // 5. Logout revokes session and clears cookie
      const logoutRes = await logoutPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/logout",
          {},
          { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        ),
      );
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.headers.get("set-cookie")?.toLowerCase()).toContain(
        "max-age=0",
      );

      // Old session token is no longer accepted by /api/auth/me
      const meAfterLogout = await meGet(
        new Request("http://localhost:3000/api/auth/me", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${token}`,
          },
        }),
      );
      expect(meAfterLogout.status).toBe(401);
      expect(meAfterLogout.headers.get("cache-control")).toBe("no-store");

      // 6. Login with generic invalid-credential error (no account enumeration)
      const wrongPasswordRes = await loginPost(
        makeJsonRequest("http://localhost:3000/api/auth/login", {
          email: "alice@example.com",
          password: "wrong-password",
        }),
      );
      const unknownEmailRes = await loginPost(
        makeJsonRequest("http://localhost:3000/api/auth/login", {
          email: "nobody@example.com",
          password: "wrong-password",
        }),
      );
      expect(wrongPasswordRes.status).toBe(401);
      expect(unknownEmailRes.status).toBe(401);
      const wrongPasswordBody = (await wrongPasswordRes.json()) as {
        error: string;
      };
      const unknownEmailBody = (await unknownEmailRes.json()) as {
        error: string;
      };
      expect(wrongPasswordBody.error).toBe(unknownEmailBody.error);

      // 7. Login succeeds with normalized email
      const loginRes = await loginPost(
        makeJsonRequest("http://localhost:3000/api/auth/login", {
          email: "  ALICE@EXAMPLE.COM  ",
          password: "password123",
        }),
      );
      expect(loginRes.status).toBe(200);
      const loginCookie = extractSessionCookie(loginRes);
      const meAfterLogin = await meGet(
        new Request("http://localhost:3000/api/auth/me", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${loginCookie.token}`,
          },
        }),
      );
      expect(meAfterLogin.status).toBe(200);

      // 8. Re-login revokes the previous session cookie so no orphaned session remains
      const reloginRes = await loginPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/login",
          {
            email: "alice@example.com",
            password: "password123",
          },
          { cookie: `${SESSION_COOKIE_NAME}=${loginCookie.token}` },
        ),
      );
      expect(reloginRes.status).toBe(200);
      const reloginCookie = extractSessionCookie(reloginRes);
      expect(reloginCookie.token).not.toBe(loginCookie.token);

      const oldTokenMe = await meGet(
        new Request("http://localhost:3000/api/auth/me", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${loginCookie.token}`,
          },
        }),
      );
      expect(oldTokenMe.status).toBe(401);

      // 9. Signing up over an active session revokes the previous session cookie
      const secondSignupRes = await signupPost(
        makeJsonRequest(
          "http://localhost:3000/api/auth/signup",
          {
            username: "Bob_02",
            email: "bob@example.com",
            password: "password123",
          },
          { cookie: `${SESSION_COOKIE_NAME}=${reloginCookie.token}` },
        ),
      );
      expect(secondSignupRes.status).toBe(201);

      const reloginTokenAfterSignup = await meGet(
        new Request("http://localhost:3000/api/auth/me", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${reloginCookie.token}`,
          },
        }),
      );
      expect(reloginTokenAfterSignup.status).toBe(401);
    });
  });
});

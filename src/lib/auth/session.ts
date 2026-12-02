import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { db, type AppDatabase } from "@/db";
import { sessions, users, type Session } from "@/db/schema";

export const SESSION_COOKIE_NAME = "voidnet_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  createdAt: Date;
}

export interface ValidatedSession {
  session: Session;
  user: AuthUser;
}

export interface CreatedSession {
  token: string;
  session: Session;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function createSession(
  userId: string,
  database: AppDatabase = db,
  now: Date = new Date(),
): CreatedSession {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  const session: Session = {
    id: tokenHash,
    userId,
    expiresAt,
    createdAt: now,
  };

  database.insert(sessions).values(session).run();

  return { token, session };
}

export function validateSessionToken(
  rawToken: string,
  database: AppDatabase = db,
  now: Date = new Date(),
): ValidatedSession | null {
  if (!rawToken || rawToken.length > 128) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const row = database
    .select({
      session: sessions,
      user: {
        id: users.id,
        username: users.username,
        email: users.email,
        createdAt: users.createdAt,
      },
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.id, tokenHash))
    .get();

  if (!row) {
    return null;
  }

  if (row.session.expiresAt.getTime() <= now.getTime()) {
    database.delete(sessions).where(eq(sessions.id, tokenHash)).run();
    return null;
  }

  return row;
}

export function revokeSessionByToken(
  rawToken: string,
  database: AppDatabase = db,
): void {
  if (!rawToken) {
    return;
  }

  const tokenHash = hashSessionToken(rawToken);
  database.delete(sessions).where(eq(sessions.id, tokenHash)).run();
}

export function getSessionCookieOptions(expiresAt?: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

export function setSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  response.cookies.set(
    SESSION_COOKIE_NAME,
    rawToken,
    getSessionCookieOptions(expiresAt),
  );
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    ...getSessionCookieOptions(new Date(0)),
    maxAge: 0,
  });
}

export function getSessionTokenFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const name = pair.slice(0, separatorIndex).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }

    const rawValue = pair.slice(separatorIndex + 1).trim();
    if (!rawValue) {
      continue;
    }

    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}

export function getCurrentUserFromRequest(
  request: Request,
  database: AppDatabase = db,
  now: Date = new Date(),
): AuthUser | null {
  const rawToken = getSessionTokenFromRequest(request);
  if (!rawToken) {
    return null;
  }

  const validated = validateSessionToken(rawToken, database, now);
  return validated?.user ?? null;
}

export async function getCurrentUser(
  database: AppDatabase = db,
): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    return null;
  }

  const validated = validateSessionToken(rawToken, database);
  return validated?.user ?? null;
}

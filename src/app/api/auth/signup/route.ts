import { randomUUID } from "node:crypto";
import { eq, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import {
  createSession,
  getSessionTokenFromRequest,
  revokeSessionByToken,
  setSessionCookie,
} from "@/lib/auth/session";
import { assertValidOrigin } from "@/lib/security/origin";
import { signupSchema } from "@/lib/validation/auth";

function isUniqueConstraintError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const maybeErr = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
    };

    if (maybeErr.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return true;
    }

    if (
      typeof maybeErr.message === "string" &&
      maybeErr.message.includes("UNIQUE constraint failed")
    ) {
      return true;
    }

    current = maybeErr.cause;
  }

  return false;
}

export async function POST(request: Request) {
  const originError = assertValidOrigin(request);
  if (originError) {
    return originError;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    const firstIssue = parsed.error.issues[0]?.message ?? "Invalid signup input.";
    return NextResponse.json(
      { error: firstIssue, fieldErrors: flattened.fieldErrors },
      { status: 400 },
    );
  }

  const { username, email, password } = parsed.data;

  const existing = db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
    })
    .from(users)
    .where(
      or(
        eq(users.email, email),
        sql`lower(${users.username}) = ${username.toLowerCase()}`,
      ),
    )
    .get();

  if (existing) {
    if (existing.email === email) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "This username is already taken." },
      { status: 409 },
    );
  }

  const passwordHash = await hashPassword(password);
  const userId = randomUUID();
  const now = new Date();

  try {
    db.insert(users)
      .values({
        id: userId,
        username,
        email,
        passwordHash,
        createdAt: now,
      })
      .run();
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json(
        { error: "Email or username is already in use." },
        { status: 409 },
      );
    }
    throw error;
  }

  const existingToken = getSessionTokenFromRequest(request);
  if (existingToken) {
    revokeSessionByToken(existingToken, db);
  }

  const { token, session } = createSession(userId, db, now);

  const response = NextResponse.json(
    {
      user: {
        id: userId,
        username,
        email,
        createdAt: now.toISOString(),
      },
    },
    { status: 201 },
  );

  setSessionCookie(response, token, session.expiresAt);
  return response;
}

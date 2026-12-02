import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { verifyDummyPassword, verifyPassword } from "@/lib/auth/password";
import {
  createSession,
  getSessionTokenFromRequest,
  revokeSessionByToken,
  setSessionCookie,
} from "@/lib/auth/session";
import { assertValidOrigin } from "@/lib/security/origin";
import { loginSchema } from "@/lib/validation/auth";

const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password.";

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

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    const firstIssue = parsed.error.issues[0]?.message ?? "Invalid login input.";
    return NextResponse.json(
      { error: firstIssue, fieldErrors: flattened.fieldErrors },
      { status: 400 },
    );
  }

  const { email, password } = parsed.data;

  const user = db
    .select({
      id: users.id,
      username: users.username,
      email: users.email,
      passwordHash: users.passwordHash,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.email, email))
    .get();

  if (!user) {
    await verifyDummyPassword(password);
    return NextResponse.json(
      { error: INVALID_CREDENTIALS_MESSAGE },
      { status: 401 },
    );
  }

  const isPasswordValid = await verifyPassword(password, user.passwordHash);
  if (!isPasswordValid) {
    return NextResponse.json(
      { error: INVALID_CREDENTIALS_MESSAGE },
      { status: 401 },
    );
  }

  const existingToken = getSessionTokenFromRequest(request);
  if (existingToken) {
    revokeSessionByToken(existingToken, db);
  }

  const { token, session } = createSession(user.id, db);

  const response = NextResponse.json(
    {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        createdAt: user.createdAt.toISOString(),
      },
    },
    { status: 200 },
  );

  setSessionCookie(response, token, session.expiresAt);
  return response;
}

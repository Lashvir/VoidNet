import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  clearSessionCookie,
  getSessionTokenFromRequest,
  revokeSessionByToken,
} from "@/lib/auth/session";
import { assertValidOrigin } from "@/lib/security/origin";

export async function POST(request: Request) {
  const originError = assertValidOrigin(request);
  if (originError) {
    return originError;
  }

  const rawToken = getSessionTokenFromRequest(request);
  if (rawToken) {
    revokeSessionByToken(rawToken, db);
  }

  const response = NextResponse.json({ ok: true }, { status: 200 });
  clearSessionCookie(response);
  return response;
}

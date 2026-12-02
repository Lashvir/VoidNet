import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  clearSessionCookie,
  getSessionTokenFromRequest,
  validateSessionToken,
} from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function GET(request: Request) {
  const rawToken = getSessionTokenFromRequest(request);
  if (!rawToken) {
    return NextResponse.json(
      { user: null, error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const validated = validateSessionToken(rawToken, db);
  if (!validated) {
    const response = NextResponse.json(
      { user: null, error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
    clearSessionCookie(response);
    return response;
  }

  return NextResponse.json(
    {
      user: {
        id: validated.user.id,
        username: validated.user.username,
        email: validated.user.email,
        createdAt: validated.user.createdAt.toISOString(),
      },
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

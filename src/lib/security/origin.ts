import { NextResponse } from "next/server";

export function isValidOrigin(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  const hostHeader = request.headers.get("host");

  if (!originHeader || !hostHeader) {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }

  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
    return false;
  }

  return originUrl.host.toLowerCase() === hostHeader.trim().toLowerCase();
}

export function assertValidOrigin(request: Request): NextResponse | null {
  if (!isValidOrigin(request)) {
    return NextResponse.json(
      { error: "Forbidden: invalid request origin" },
      { status: 403 },
    );
  }

  return null;
}

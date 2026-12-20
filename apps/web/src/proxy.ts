import { NextResponse, type NextRequest } from "next/server";

const ACCESS = "duka_at";
const REFRESH = "duka_rt";
const USER = "duka_user";
const API_URL = process.env.API_URL ?? "http://localhost:4000";

/**
 * Keeps the short-lived access token fresh. When it has expired but a refresh
 * token is present, swap the refresh token for a new pair before the page
 * renders, so pages never see an expired session. Without either, go to /login.
 */
export async function proxy(request: NextRequest) {
  const access = request.cookies.get(ACCESS)?.value;
  const refresh = request.cookies.get(REFRESH)?.value;
  if (access) return NextResponse.next();
  if (!refresh) return NextResponse.redirect(new URL("/login", request.url));

  const res = await fetch(`${API_URL}/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: refresh }),
    cache: "no-store",
  }).catch(() => null);

  if (!res?.ok) {
    const out = NextResponse.redirect(new URL("/login", request.url));
    for (const name of [ACCESS, REFRESH, USER]) out.cookies.delete(name);
    return out;
  }

  const s = (await res.json()) as { accessToken: string; refreshToken: string; expiresIn: number; user: unknown };
  const userValue = Buffer.from(JSON.stringify(s.user)).toString("base64url");

  // Forward the new cookies to this render as well as to the browser.
  request.cookies.set(ACCESS, s.accessToken);
  request.cookies.set(REFRESH, s.refreshToken);
  request.cookies.set(USER, userValue);
  const out = NextResponse.next({ request: { headers: request.headers } });
  const base = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };
  out.cookies.set(ACCESS, s.accessToken, { ...base, maxAge: s.expiresIn });
  out.cookies.set(REFRESH, s.refreshToken, { ...base, maxAge: 30 * 86_400 });
  out.cookies.set(USER, userValue, { ...base, maxAge: 30 * 86_400 });
  return out;
}

export const config = {
  matcher: ["/((?!login|_next/static|_next/image|favicon.ico).*)"],
};

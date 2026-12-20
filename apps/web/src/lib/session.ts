import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const ACCESS_COOKIE = "duka_at";
export const REFRESH_COOKIE = "duka_rt";
export const USER_COOKIE = "duka_user";

export const API_URL = process.env.API_URL ?? "http://localhost:4000";

export type Role = "owner" | "manager" | "cashier";
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  businessId: string;
}

export interface ApiSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: SessionUser;
}

const secure = process.env.NODE_ENV === "production";

/**
 * Tokens live only in httpOnly cookies, so page scripts (and any injected
 * script) can never read them. SameSite=Lax keeps them off cross-site posts.
 */
export function sessionCookies(s: ApiSession) {
  const base = { httpOnly: true, secure, sameSite: "lax" as const, path: "/" };
  return [
    { name: ACCESS_COOKIE, value: s.accessToken, options: { ...base, maxAge: s.expiresIn } },
    { name: REFRESH_COOKIE, value: s.refreshToken, options: { ...base, maxAge: 30 * 86_400 } },
    {
      name: USER_COOKIE,
      value: Buffer.from(JSON.stringify(s.user)).toString("base64url"),
      options: { ...base, maxAge: 30 * 86_400 },
    },
  ];
}

export async function saveSession(s: ApiSession) {
  const jar = await cookies();
  for (const c of sessionCookies(s)) jar.set(c.name, c.value, c.options);
}

export async function clearSession() {
  const jar = await cookies();
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, USER_COOKIE]) jar.delete(name);
}

/** The signed-in user, or a redirect to /login. Display only: the API enforces every permission. */
export async function requireUser(): Promise<SessionUser> {
  const jar = await cookies();
  const raw = jar.get(USER_COOKIE)?.value;
  if (!raw || !jar.get(ACCESS_COOKIE)) redirect("/login");
  try {
    return JSON.parse(Buffer.from(raw, "base64url").toString()) as SessionUser;
  } catch {
    redirect("/login");
  }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the Duka OS API as the signed-in user. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (res.status === 401) redirect("/login");
  const body = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const message = body as { message?: string; issues?: { path: string; message: string }[] } | undefined;
    const detail = message?.issues?.map((i) => `${i.path}: ${i.message}`).join(", ");
    throw new ApiError(res.status, detail || message?.message || `Request failed (${res.status})`);
  }
  return body as T;
}

export function shillings(cents: number): string {
  return `KSh ${(cents / 100).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

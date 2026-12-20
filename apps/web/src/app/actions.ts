"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { API_URL, ApiError, REFRESH_COOKIE, api, clearSession, saveSession, type ApiSession } from "@/lib/session";

// Every action calls the API with the user's own token. The API checks the
// role and the business on each request, so an action posted directly by a
// script can do no more than that user could do in the UI.

export interface FormState {
  error?: string;
  ok?: string;
}

async function authRequest(path: string, body: unknown): Promise<ApiSession | string> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const issues = (data.issues as { path: string; message: string }[] | undefined)?.map((i) => `${i.path}: ${i.message}`);
    return issues?.join(", ") || data.message || "Something went wrong";
  }
  return data as ApiSession;
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const result = await authRequest("/v1/auth/login", { email: form.get("email"), password: form.get("password") });
  if (typeof result === "string") return { error: result };
  await saveSession(result);
  redirect(result.user.role === "cashier" ? "/pos" : "/");
}

export async function register(_: FormState, form: FormData): Promise<FormState> {
  const result = await authRequest("/v1/auth/register", {
    businessName: form.get("businessName"),
    name: form.get("name"),
    email: form.get("email"),
    password: form.get("password"),
  });
  if (typeof result === "string") return { error: result };
  await saveSession(result);
  redirect("/products");
}

export async function logout() {
  const refreshToken = (await cookies()).get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    await fetch(`${API_URL}/v1/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  await clearSession();
  redirect("/login");
}

const toCents = (v: FormDataEntryValue | null) => Math.round(Number(v) * 100);

async function attempt(fn: () => Promise<unknown>, ok: string, path: string): Promise<FormState> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    throw err;
  }
  revalidatePath(path);
  return { ok };
}

export async function createProduct(_: FormState, form: FormData): Promise<FormState> {
  return attempt(
    () =>
      api("/v1/products", {
        method: "POST",
        body: {
          sku: form.get("sku"),
          name: form.get("name"),
          priceCents: toCents(form.get("price")),
          stock: Number(form.get("stock") || 0),
          lowStockAt: Number(form.get("lowStockAt") || 5),
        },
      }),
    "Product added",
    "/products",
  );
}

export async function adjustStock(_: FormState, form: FormData): Promise<FormState> {
  return attempt(
    () =>
      api(`/v1/products/${encodeURIComponent(String(form.get("id")))}/stock-adjustments`, {
        method: "POST",
        body: { delta: Number(form.get("delta")), reason: form.get("reason") },
      }),
    "Stock updated",
    "/products",
  );
}

export async function addStaff(_: FormState, form: FormData): Promise<FormState> {
  return attempt(
    () =>
      api("/v1/users", {
        method: "POST",
        body: { name: form.get("name"), email: form.get("email"), password: form.get("password"), role: form.get("role") },
      }),
    "Staff member added",
    "/staff",
  );
}

export interface SaleResult {
  id?: string;
  status?: string;
  totalCents?: number;
  error?: string;
}

export async function checkout(input: {
  items: { productId: string; quantity: number }[];
  paymentMethod: "cash" | "mpesa";
  customerPhone?: string;
}): Promise<SaleResult> {
  try {
    const sale = await api<{ id: string; status: string; totalCents: number }>("/v1/sales", { method: "POST", body: input });
    revalidatePath("/pos");
    return { id: sale.id, status: sale.status, totalCents: sale.totalCents };
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    throw err;
  }
}

export async function saleStatus(id: string): Promise<SaleResult> {
  const sale = await api<{ id: string; status: string; totalCents: number }>(`/v1/sales/${encodeURIComponent(id)}`);
  return { id: sale.id, status: sale.status, totalCents: sale.totalCents };
}

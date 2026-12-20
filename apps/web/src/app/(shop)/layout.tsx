import Link from "next/link";
import { requireUser } from "@/lib/session";
import { logout } from "../actions";

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const manager = user.role !== "cashier";
  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand">Duka OS</div>
        {manager && <Link href="/">Today</Link>}
        <Link href="/pos">Till</Link>
        <Link href="/sales">Sales</Link>
        {manager && <Link href="/products">Products</Link>}
        {manager && <Link href="/staff">Staff</Link>}
        <div className="who">
          {user.name} · {user.role}
          <form action={logout}>
            <button type="submit" className="ghost" style={{ color: "inherit", marginTop: 8, width: "100%" }}>
              Sign out
            </button>
          </form>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}

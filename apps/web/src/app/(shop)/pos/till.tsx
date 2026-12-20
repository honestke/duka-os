"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { checkout, saleStatus, type SaleResult } from "../../actions";

export interface TillProduct {
  id: string;
  sku: string;
  name: string;
  priceCents: number;
  stock: number;
}

const kes = (cents: number) =>
  `KSh ${(cents / 100).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function Till({ products }: { products: TillProduct[] }) {
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<"cash" | "mpesa">("cash");
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<SaleResult | null>(null);
  const [pending, startTransition] = useTransition();

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) : products;
  }, [products, search]);
  const lines = Object.entries(cart)
    .map(([id, qty]) => ({ product: byId.get(id)!, qty }))
    .filter((l) => l.product);
  const total = lines.reduce((sum, l) => sum + l.product.priceCents * l.qty, 0);

  const add = (p: TillProduct) => setCart((c) => ({ ...c, [p.id]: Math.min((c[p.id] ?? 0) + 1, p.stock) }));
  const remove = (id: string) =>
    setCart((c) => {
      const next = { ...c };
      if ((next[id] ?? 0) > 1) next[id]! -= 1;
      else delete next[id];
      return next;
    });

  // While an M-Pesa payment is waiting, check every 3 seconds for up to 2 minutes.
  useEffect(() => {
    if (result?.status !== "pending_payment" || !result.id) return;
    const id = result.id;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const next = await saleStatus(id);
      if (next.status !== "pending_payment" || tries >= 40) {
        clearInterval(timer);
        setResult(next.status === "pending_payment" ? { ...next, error: "No answer from M-Pesa yet. Check Sales later." } : next);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [result?.id, result?.status]);

  const submit = () =>
    startTransition(async () => {
      setResult(null);
      const r = await checkout({
        items: lines.map((l) => ({ productId: l.product.id, quantity: l.qty })),
        paymentMethod: method,
        customerPhone: method === "mpesa" ? phone : undefined,
      });
      setResult(r);
      if (!r.error) setCart({});
    });

  return (
    <div className="pos">
      <section>
        <input
          placeholder="Search by name or SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: "100%", marginBottom: 12 }}
          aria-label="Search products"
        />
        <div className="products">
          {shown.map((p) => (
            <button type="button" key={p.id} className="product" onClick={() => add(p)} disabled={p.stock === 0}>
              <strong>{p.name}</strong>
              <span>{kes(p.priceCents)}</span>
              <span className="muted">{p.stock} in stock</span>
            </button>
          ))}
          {!shown.length && <p className="muted">No products. Add some under Products.</p>}
        </div>
      </section>

      <aside className="card">
        <h2>Sale</h2>
        {lines.map((l) => (
          <div className="cart-line" key={l.product.id}>
            <span>
              {l.qty} × {l.product.name}
            </span>
            <span>
              {kes(l.product.priceCents * l.qty)}{" "}
              <button
                type="button"
                className="ghost"
                onClick={() => remove(l.product.id)}
                aria-label={`Remove one ${l.product.name}`}
              >
                −
              </button>
            </span>
          </div>
        ))}
        {!lines.length && <p className="muted">Tap a product to add it.</p>}
        <div className="total">
          <span>Total</span>
          <span>{kes(total)}</span>
        </div>

        <div className="row" style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <button className={method === "cash" ? "" : "ghost"} onClick={() => setMethod("cash")} type="button">
            Cash
          </button>
          <button className={method === "mpesa" ? "" : "ghost"} onClick={() => setMethod("mpesa")} type="button">
            M-Pesa
          </button>
        </div>
        {method === "mpesa" && (
          <label style={{ marginBottom: 10 }}>
            Customer phone
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0712 345 678" inputMode="tel" />
          </label>
        )}
        <button type="button" style={{ width: "100%" }} disabled={!lines.length || pending} onClick={submit}>
          {pending ? "Recording…" : method === "mpesa" ? "Send M-Pesa request" : "Take cash"}
        </button>

        {result?.error && <p className="notice error">{result.error}</p>}
        {result?.status === "paid" && <p className="notice ok">Paid · {kes(result.totalCents ?? 0)}</p>}
        {result?.status === "pending_payment" && !result.error && (
          <p className="notice">Waiting for the customer to enter their M-Pesa PIN…</p>
        )}
        {result?.status === "failed" && <p className="notice error">Payment failed or was cancelled. Stock was returned.</p>}
      </aside>
    </div>
  );
}

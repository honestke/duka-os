import { redirect } from "next/navigation";
import { api, requireUser, shillings } from "@/lib/session";

interface Daily {
  date: string;
  count: number;
  totalCents: number;
  byMethod: { method: string; count: number; totalCents: number }[];
  topProducts: { productId: string; name: string; quantity: number; revenueCents: number }[];
  lowStock: { id: string; name: string; sku: string; stock: number; lowStockAt: number }[];
}

export default async function TodayPage() {
  const user = await requireUser();
  if (user.role === "cashier") redirect("/pos");
  const d = await api<Daily>("/v1/reports/daily");
  const method = (m: string) => d.byMethod.find((r) => r.method === m);

  return (
    <>
      <h1>Today · {d.date}</h1>
      <div className="grid">
        <div className="card">
          <div className="muted">Takings</div>
          <div className="stat">{shillings(d.totalCents)}</div>
          <div className="muted">{d.count} sales</div>
        </div>
        <div className="card">
          <div className="muted">Cash</div>
          <div className="stat">{shillings(method("cash")?.totalCents ?? 0)}</div>
        </div>
        <div className="card">
          <div className="muted">M-Pesa</div>
          <div className="stat">{shillings(method("mpesa")?.totalCents ?? 0)}</div>
        </div>
      </div>

      <div className="grid" style={{ marginTop: 20 }}>
        <section>
          <h2>Best sellers</h2>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">Qty</th>
                <th className="num">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {d.topProducts.map((p) => (
                <tr key={p.productId}>
                  <td>{p.name}</td>
                  <td className="num">{p.quantity}</td>
                  <td className="num">{shillings(p.revenueCents)}</td>
                </tr>
              ))}
              {!d.topProducts.length && (
                <tr>
                  <td colSpan={3} className="muted">
                    No sales yet today
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
        <section>
          <h2>Running low</h2>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">In stock</th>
              </tr>
            </thead>
            <tbody>
              {d.lowStock.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.name} <span className="muted">{p.sku}</span>
                  </td>
                  <td className="num">
                    <span className="badge low">{p.stock}</span>
                  </td>
                </tr>
              ))}
              {!d.lowStock.length && (
                <tr>
                  <td colSpan={2} className="muted">
                    Everything is well stocked
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}

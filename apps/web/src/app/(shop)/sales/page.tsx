import { api, shillings } from "@/lib/session";

interface Sale {
  id: string;
  totalCents: number;
  paymentMethod: string;
  status: string;
  customerPhone: string | null;
  createdAt: string;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });

export default async function SalesPage() {
  const sales = await api<Sale[]>("/v1/sales");
  return (
    <>
      <h1>Today&apos;s sales</h1>
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Sale</th>
            <th>Method</th>
            <th>Status</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {sales.map((s) => (
            <tr key={s.id}>
              <td>{time(s.createdAt)}</td>
              <td className="muted">{s.id.slice(0, 8)}</td>
              <td>{s.paymentMethod === "mpesa" ? "M-Pesa" : "Cash"}</td>
              <td>
                <span className={`badge ${s.status}`}>{s.status.replace("_", " ")}</span>
              </td>
              <td className="num">{shillings(s.totalCents)}</td>
            </tr>
          ))}
          {!sales.length && (
            <tr>
              <td colSpan={5} className="muted">
                No sales yet today.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

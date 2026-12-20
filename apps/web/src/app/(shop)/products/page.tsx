import { api, shillings } from "@/lib/session";
import { NewProductForm, StockForm } from "../forms";

interface Product {
  id: string;
  sku: string;
  name: string;
  priceCents: number;
  stock: number;
  lowStockAt: number;
}

export default async function ProductsPage() {
  const products = await api<Product[]>("/v1/products");
  return (
    <>
      <h1>Products</h1>
      <NewProductForm />
      <table style={{ marginTop: 20 }}>
        <thead>
          <tr>
            <th>SKU</th>
            <th>Name</th>
            <th className="num">Price</th>
            <th className="num">Stock</th>
            <th>Adjust stock</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id}>
              <td>{p.sku}</td>
              <td>{p.name}</td>
              <td className="num">{shillings(p.priceCents)}</td>
              <td className="num">
                <span className={p.stock <= p.lowStockAt ? "badge low" : "badge"}>{p.stock}</span>
              </td>
              <td>
                <StockForm id={p.id} />
              </td>
            </tr>
          ))}
          {!products.length && (
            <tr>
              <td colSpan={5} className="muted">
                No products yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

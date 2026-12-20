import { api } from "@/lib/session";
import { Till, type TillProduct } from "./till";

export default async function PosPage() {
  const products = await api<TillProduct[]>("/v1/products");
  return (
    <>
      <h1>Till</h1>
      <Till products={products} />
    </>
  );
}

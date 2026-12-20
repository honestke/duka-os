"use client";

import { useActionState } from "react";
import { addStaff, adjustStock, createProduct, type FormState } from "../actions";

function Status({ state }: { state: FormState }) {
  if (state.error) return <p className="notice error">{state.error}</p>;
  if (state.ok) return <p className="notice ok">{state.ok}</p>;
  return null;
}

export function NewProductForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(createProduct, {});
  return (
    <form className="card stack" action={action}>
      <h2>Add a product</h2>
      <div className="grid">
        <label>
          SKU
          <input name="sku" required maxLength={40} pattern="[\w.\-]+" />
        </label>
        <label>
          Name
          <input name="name" required maxLength={120} />
        </label>
        <label>
          Price (KSh)
          <input name="price" type="number" step="0.01" min="0.01" required />
        </label>
        <label>
          Opening stock
          <input name="stock" type="number" min="0" defaultValue={0} />
        </label>
        <label>
          Warn when at or below
          <input name="lowStockAt" type="number" min="0" defaultValue={5} />
        </label>
      </div>
      <Status state={state} />
      <button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Add product"}
      </button>
    </form>
  );
}

export function StockForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(adjustStock, {});
  return (
    <form className="row" action={action}>
      <input type="hidden" name="id" value={id} />
      <input name="delta" type="number" required style={{ width: 80 }} aria-label="Change in stock" placeholder="+/-" />
      <select name="reason" aria-label="Reason">
        <option value="delivery">Delivery</option>
        <option value="count_correction">Count correction</option>
        <option value="damaged">Damaged</option>
        <option value="returned">Returned</option>
        <option value="other">Other</option>
      </select>
      <button type="submit" disabled={pending}>
        Apply
      </button>
      {state.error && <span className="notice error">{state.error}</span>}
    </form>
  );
}

export function StaffForm({ canAddManagers }: { canAddManagers: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addStaff, {});
  return (
    <form className="card stack" action={action}>
      <h2>Add staff</h2>
      <div className="grid">
        <label>
          Name
          <input name="name" required minLength={2} />
        </label>
        <label>
          E-mail
          <input name="email" type="email" required />
        </label>
        <label>
          Temporary password
          <input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <label>
          Role
          <select name="role">
            <option value="cashier">Cashier</option>
            {canAddManagers && <option value="manager">Manager</option>}
          </select>
        </label>
      </div>
      <Status state={state} />
      <button type="submit" disabled={pending}>
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

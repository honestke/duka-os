import { AuthForms } from "./forms";

export default function LoginPage() {
  return (
    <main className="auth">
      <div style={{ width: "100%" }}>
        <h1 style={{ textAlign: "center" }}>Duka OS</h1>
        <p className="muted" style={{ textAlign: "center", marginTop: -12, marginBottom: 24 }}>
          Sales, stock and M-Pesa for your shop
        </p>
        <AuthForms />
      </div>
    </main>
  );
}

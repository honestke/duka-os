"use client";

import { useActionState } from "react";
import { login, register, type FormState } from "../actions";

export function AuthForms() {
  const [loginState, loginAction, loggingIn] = useActionState<FormState, FormData>(login, {});
  const [registerState, registerAction, registering] = useActionState<FormState, FormData>(register, {});

  return (
    <div className="panels">
      <form className="card stack" action={loginAction}>
        <h2>Sign in</h2>
        <label>
          E-mail
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {loginState.error && <p className="notice error">{loginState.error}</p>}
        <button type="submit" disabled={loggingIn}>
          {loggingIn ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <form className="card stack" action={registerAction}>
        <h2>New shop</h2>
        <label>
          Shop name
          <input name="businessName" required minLength={2} maxLength={120} />
        </label>
        <label>
          Your name
          <input name="name" required minLength={2} maxLength={80} />
        </label>
        <label>
          E-mail
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password (10+ characters, letters and numbers)
          <input name="password" type="password" autoComplete="new-password" required minLength={10} />
        </label>
        {registerState.error && <p className="notice error">{registerState.error}</p>}
        <button type="submit" disabled={registering}>
          {registering ? "Creating…" : "Create shop"}
        </button>
      </form>
    </div>
  );
}

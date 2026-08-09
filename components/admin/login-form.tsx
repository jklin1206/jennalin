"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type State = "idle" | "submitting" | "error";

export function LoginForm() {
  const router = useRouter();
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setState("submitting");
    setError("");

    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: String(form.get("email") ?? ""),
          password: String(form.get("password") ?? ""),
        }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error ?? "Sign-in failed. Try again.");
        setState("error");
        return;
      }

      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection.");
      setState("error");
    }
  }

  const busy = state === "submitting";

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <label className="field">
        <span className="field-label">Email</span>
        <input
          className="field-input"
          type="email"
          name="email"
          autoComplete="username"
          required
          disabled={busy}
          autoFocus
        />
      </label>

      <label className="field">
        <span className="field-label">Password</span>
        <input
          className="field-input"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          disabled={busy}
        />
      </label>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <button type="submit" className="control control--solid" disabled={busy}>
        <span className="control-label">
          {busy ? "Signing in" : "Sign in"}
        </span>
      </button>
    </form>
  );
}

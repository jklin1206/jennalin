"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    // aria-disabled keeps the button focusable, so the guard lives here.
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/session", { method: "DELETE" });
      if (!response.ok) throw new Error(String(response.status));
      router.replace("/");
      router.refresh();
    } catch {
      // Without this the button stays disabled for good and the only way out
      // of the admin area is to reload the page.
      setError("Could not sign out. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="form">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="control control--text"
        onClick={signOut}
        aria-disabled={busy || undefined}
      >
        <span className="control-label">
          {busy ? "Signing out" : "Sign out"}
        </span>
      </button>
    </div>
  );
}

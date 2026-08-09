"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    await fetch("/api/session", { method: "DELETE" });
    router.replace("/");
    router.refresh();
  }

  return (
    <button
      type="button"
      className="control control--text"
      onClick={signOut}
      disabled={busy}
    >
      {busy ? "Signing out" : "Sign out"}
    </button>
  );
}

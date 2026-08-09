import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { LoginForm } from "@/components/admin/login-form";
import { currentOwner } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function LoginPage() {
  if (await currentOwner()) redirect("/admin");

  return (
    <main className="page page--centered">
      <section className="panel">
        <h1 className="panel-title">Sign in</h1>
        <p className="panel-note">
          This area is for the portfolio owner. Everything else on the site is
          public.
        </p>
        <LoginForm />
        <Link className="panel-back" href="/">
          Back to the portfolio
        </Link>
      </section>
    </main>
  );
}

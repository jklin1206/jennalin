import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { currentOwner } from "@/lib/auth";
import { SignOutButton } from "@/components/admin/sign-out-button";

export const metadata: Metadata = {
  title: "Portfolio admin",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  // Checked here as well as in proxy.ts: route protection alone is not enough.
  const owner = await currentOwner();
  if (!owner) redirect("/admin/login");

  return (
    <main className="page page--centered">
      <section className="panel">
        <h1 className="panel-title">Portfolio</h1>
        <p className="panel-note">Signed in as {owner}.</p>

        <div className="panel-block">
          <p className="panel-block-title">Replace the portfolio</p>
          <p className="panel-note">
            Upload arrives in the next phase. It will accept a PDF, convert it
            to page images, and publish without a redeploy.
          </p>
        </div>

        <SignOutButton />
        <Link className="panel-back" href="/">
          Back to the portfolio
        </Link>
      </section>
    </main>
  );
}

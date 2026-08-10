import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { currentOwner } from "@/lib/auth";
import { SignOutButton } from "@/components/admin/sign-out-button";
import { UploadPanelLoader } from "@/components/admin/upload-panel";
import { isBlobConfigured, readPortfolioPointer } from "@/lib/portfolio";

export const metadata: Metadata = {
  title: "Portfolio admin",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  // Checked here as well as in proxy.ts: route protection alone is not enough.
  const owner = await currentOwner();
  if (!owner) redirect("/admin/login");

  const blobConfigured = isBlobConfigured();
  const pointer = blobConfigured ? await readPortfolioPointer() : null;

  return (
    <main className="page page--centered">
      <section className="panel">
        <h1 className="panel-title">Portfolio</h1>
        <p className="panel-note">Signed in as {owner}.</p>

        {blobConfigured ? (
          <UploadPanelLoader initialPointer={pointer} />
        ) : (
          <div className="panel-block">
            <p className="panel-block-title">Replace the portfolio</p>
            <p className="panel-note">
              Publishing needs a Vercel Blob store. Set BLOB_READ_WRITE_TOKEN
              and reload.
            </p>
          </div>
        )}

        <SignOutButton />
        <Link className="panel-back" href="/">
          Back to the portfolio
        </Link>
      </section>
    </main>
  );
}

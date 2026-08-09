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

const PUBLISHED_ON = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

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

        <div className="panel-block">
          <p className="panel-block-title">Currently live</p>
          {pointer ? (
            <>
              <dl className="meta">
                <dt className="meta-label">File</dt>
                <dd className="meta-value">{pointer.sourceName}</dd>
                <dt className="meta-label">Published</dt>
                <dd className="meta-value">
                  <time dateTime={pointer.publishedAt}>
                    {PUBLISHED_ON.format(new Date(pointer.publishedAt))}
                  </time>
                </dd>
                <dt className="meta-label">Pages</dt>
                <dd className="meta-value">{pointer.leafCount}</dd>
              </dl>
              <div className="panel-actions">
                <Link className="control control--text" href="/">
                  <span className="control-label">View</span>
                </Link>
                {/* No `download`: the blob is cross-origin, where browsers
                    ignore the attribute and open the file anyway. */}
                <a className="control control--text" href={pointer.pdfUrl}>
                  <span className="control-label">PDF</span>
                </a>
              </div>
            </>
          ) : (
            <p className="panel-note">
              {blobConfigured
                ? "Nothing has been published yet. The site is showing whatever is in the repository's public folder."
                : "Storage is not configured for this deployment, so the site is showing the pre-rendered book from the public folder."}
            </p>
          )}
        </div>

        {blobConfigured ? (
          <UploadPanelLoader />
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

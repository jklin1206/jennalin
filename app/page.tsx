import { SiteHeader } from "@/components/site-header";
import { PortfolioViewerLoader } from "@/components/portfolio-viewer";
import { getPortfolioSources } from "@/lib/portfolio";

const OWNER = "Jenna Lin";
const EMAIL = "linjenna12@gmail.com";
const PHONE = "16308532375";

/**
 * Rendered per request, so the pointer is always the live one.
 *
 * Publishing has to take effect without a redeploy (spec section 2), and a
 * cached shell only does that if on-demand revalidation is guaranteed to reach
 * it. That guarantee belongs to the host, not to this code: `next start` never
 * regenerated the page here, by path or by time, so any interval would have
 * been a promise this page could not keep on its own.
 *
 * The cost is one pointer read per render. It is a small JSON object next to a
 * book of images, and correctness about what is live is worth more than serving
 * the shell from cache.
 */
export const dynamic = "force-dynamic";

export default async function HomePage() {
  // Server side, so the viewer only ever receives plain strings and no Blob
  // credential can reach the browser.
  const { manifestUrl, pdfUrl } = await getPortfolioSources();

  return (
    <div className="page page--book">
      <SiteHeader name={OWNER} />
      <PortfolioViewerLoader
        manifestUrl={manifestUrl}
        pdfUrl={pdfUrl}
        owner={OWNER}
        email={EMAIL}
        phone={PHONE}
      />
    </div>
  );
}

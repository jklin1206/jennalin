import { SiteHeader } from "@/components/site-header";
import { PortfolioViewerLoader } from "@/components/portfolio-viewer";

/**
 * Phase 2 reads the published book from `/public`. Phase 4 swaps these for the
 * resolved Vercel Blob URLs; the viewer only ever receives plain strings, so
 * that change does not reach client code.
 */
const MANIFEST_URL = "/leaves/manifest.json";
const PDF_URL = "/portfolio.pdf";
const OWNER = "Jenna Lin";

export default function HomePage() {
  return (
    <div className="page page--book">
      <SiteHeader name={OWNER} />
      <PortfolioViewerLoader
        manifestUrl={MANIFEST_URL}
        pdfUrl={PDF_URL}
        owner={OWNER}
      />
    </div>
  );
}

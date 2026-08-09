import { PortfolioViewerLoader } from "@/components/portfolio-viewer";

/**
 * Phase 1 proof of concept.
 *
 * Reads the PDF from a local path for now. Phase 4 replaces this with the
 * resolved Vercel Blob URL; the viewer only ever receives a plain string, so
 * that swap does not touch client code.
 */
const POC_PDF_URL = "/portfolio.pdf";

export default function HomePage() {
  return (
    <main className="page">
      <header className="site-header">
        <h1>Jenna Lin</h1>
        <p>Portfolio</p>
      </header>

      <PortfolioViewerLoader
        pdfUrl={POC_PDF_URL}
        documentTitle="Jenna Lin — Architecture Portfolio"
        showPerfOverlay={process.env.NODE_ENV === "development"}
      />
    </main>
  );
}

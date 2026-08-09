"use client";

import dynamic from "next/dynamic";
import type { PortfolioViewerProps } from "./portfolio-viewer";

/**
 * Client-only entry point for the viewer.
 *
 * PDF.js and page-flip both assume a browser, so the viewer is dynamically
 * imported with server rendering disabled (spec section 6). This wrapper keeps
 * the home page a Server Component.
 */
const PortfolioViewer = dynamic(
  () => import("./portfolio-viewer").then((m) => m.PortfolioViewer),
  {
    ssr: false,
    // Reserves the book's box so nothing shifts when the viewer arrives.
    loading: () => (
      <section className="viewer" data-status="loading">
        <div className="viewer-stage">
          <div className="flip-frame flip-frame--reserved" />
          <p className="viewer-loading" role="status" aria-live="polite">
            Opening
          </p>
        </div>
      </section>
    ),
  },
);

export function PortfolioViewerLoader(props: PortfolioViewerProps) {
  return <PortfolioViewer {...props} />;
}

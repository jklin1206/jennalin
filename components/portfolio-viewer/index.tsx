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
    loading: () => (
      <div className="viewer-placeholder" role="status" aria-live="polite">
        Opening portfolio…
      </div>
    ),
  },
);

export function PortfolioViewerLoader(props: PortfolioViewerProps) {
  return <PortfolioViewer {...props} />;
}

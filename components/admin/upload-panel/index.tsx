"use client";

import dynamic from "next/dynamic";
import type { UploadPanelProps } from "./upload-panel";

/**
 * Client-only entry point for the upload panel.
 *
 * The panel reaches PDF.js and the Blob SDK, so it is dynamically imported
 * with server rendering disabled, the same way the viewer is. Without this the
 * server build carries a copy of the PDF renderer it can never run, and the
 * admin route's function grows by half a megabyte for nothing.
 *
 * The heavy modules are behind a second boundary inside the panel: they are
 * only fetched once Publish is pressed.
 */
const UploadPanel = dynamic(
  () => import("./upload-panel").then((m) => m.UploadPanel),
  {
    ssr: false,
    // Holds the block's shape so the panel does not jump when it arrives.
    loading: () => (
      <div className="panel-block">
        <p className="panel-block-title">Currently live</p>
        <p className="panel-note">Loading</p>
      </div>
    ),
  },
);

export function UploadPanelLoader({ initialPointer }: UploadPanelProps) {
  return <UploadPanel initialPointer={initialPointer} />;
}

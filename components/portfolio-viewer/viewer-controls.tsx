"use client";

interface ViewerControlsProps {
  current: number;
  total: number;
  atStart: boolean;
  atEnd: boolean;
  busy: boolean;
  pdfUrl: string;
  onPrev: () => void;
  onNext: () => void;
}

/** Drawn rather than typed, so the arrows share one stroke weight. */
function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="square"
      aria-hidden="true"
      focusable="false"
      style={{
        transform: direction === "left" ? "scaleX(-1)" : undefined,
      }}
    >
      <path d="M9.5 4.5 17 12l-7.5 7.5" />
    </svg>
  );
}

function DownloadMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="square"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3.5v12" />
      <path d="m7 11 5 5 5-5" />
      <path d="M4.5 20.5h15" />
    </svg>
  );
}

export function ViewerControls({
  current,
  total,
  atStart,
  atEnd,
  busy,
  pdfUrl,
  onPrev,
  onNext,
}: ViewerControlsProps) {
  return (
    <div className="viewer-controls">
      <button
        type="button"
        className="control control--icon"
        onClick={onPrev}
        disabled={busy || atStart}
        aria-label="Previous page"
      >
        <Chevron direction="left" />
      </button>

      <p className="counter">
        <span className="counter-current">{total > 0 ? current : "·"}</span>
        <span className="counter-sep" aria-hidden="true">
          /
        </span>
        <span className="counter-total">{total > 0 ? total : "·"}</span>
        <span className="sr-only" aria-live="polite">
          {total > 0 ? `Page ${current} of ${total}` : ""}
        </span>
      </p>

      <button
        type="button"
        className="control control--icon"
        onClick={onNext}
        disabled={busy || atEnd}
        aria-label="Next page"
      >
        <Chevron direction="right" />
      </button>

      <a className="control control--text" href={pdfUrl} download>
        <DownloadMark />
        <span>PDF</span>
      </a>
    </div>
  );
}

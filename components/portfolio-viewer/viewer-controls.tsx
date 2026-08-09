"use client";

interface ViewerControlsProps {
  /** Where the reader is, already phrased: "1", "2–3", "End". */
  position: string;
  /** The same position, spoken. */
  announcement: string;
  /** Shown after the position, or null where a count would be meaningless. */
  total: number | null;
  /** False until the book is open, which shows a placeholder instead. */
  ready: boolean;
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

/**
 * Turn controls that keep their focus.
 *
 * These are marked `aria-disabled` rather than `disabled`. A page turn takes
 * most of a second, and disabling the button the reader just pressed blurs it,
 * dropping focus to the document body: every keyboard turn would then mean
 * tabbing back from the top of the page. `aria-disabled` says the same thing to
 * assistive technology while leaving the button focusable.
 */
function TurnButton({
  label,
  inert,
  onActivate,
  children,
}: {
  label: string;
  inert: boolean;
  onActivate: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="control control--icon"
      onClick={() => {
        if (inert) return;
        onActivate();
      }}
      aria-disabled={inert || undefined}
      aria-label={label}
    >
      {children}
    </button>
  );
}

export function ViewerControls({
  position,
  announcement,
  total,
  ready,
  atStart,
  atEnd,
  busy,
  pdfUrl,
  onPrev,
  onNext,
}: ViewerControlsProps) {
  return (
    <div className="viewer-controls">
      <TurnButton
        label="Previous page"
        inert={busy || atStart}
        onActivate={onPrev}
      >
        <Chevron direction="left" />
      </TurnButton>

      <p className="counter">
        <span className="counter-current">{ready ? position : "·"}</span>
        {(!ready || total !== null) && (
          <>
            <span className="counter-sep" aria-hidden="true">
              /
            </span>
            <span className="counter-total">{ready ? total : "·"}</span>
          </>
        )}
        <span className="sr-only" aria-live="polite">
          {announcement}
        </span>
      </p>

      <TurnButton label="Next page" inert={busy || atEnd} onActivate={onNext}>
        <Chevron direction="right" />
      </TurnButton>

      <a className="control control--text" href={pdfUrl} download>
        <DownloadMark />
        <span className="control-label">PDF</span>
      </a>
    </div>
  );
}

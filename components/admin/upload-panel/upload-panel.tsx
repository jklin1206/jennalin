"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  describeFileProblem,
  formatMegabytes,
  MAX_PDF_BYTES,
} from "@/lib/blob/source-file";
import type {
  PublishOutcome,
  PublishProgress,
} from "@/lib/blob/publish-client";
import type { PortfolioPointer } from "@/lib/blob/publication";

/**
 * Replace the live portfolio.
 *
 * The work happens here rather than on a server: the owner's browser converts
 * the PDF into leaf images and uploads them straight to Blob storage, because
 * an 85 MB file cannot pass through a Vercel Function. That code is reached
 * through one dynamic import below, so PDF.js and the Blob SDK are downloaded
 * when Publish is pressed and never by anyone reading the portfolio.
 */

/** What the progress line says, and how full the bar is. */
function describeProgress(progress: PublishProgress): {
  label: string;
  ratio: number | null;
} {
  switch (progress.phase) {
    case "starting":
      return { label: "Preparing", ratio: null };
    case "reading":
      return { label: "Reading the PDF", ratio: null };
    case "converting":
      return {
        label: `Converting page ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`,
        ratio: progress.total > 0 ? progress.done / progress.total : null,
      };
    case "uploading":
      return {
        label: `Uploading ${Math.min(Math.floor(progress.done) + 1, progress.total)} of ${progress.total}`,
        ratio: progress.total > 0 ? progress.done / progress.total : null,
      };
    case "publishing":
      return { label: "Publishing", ratio: null };
  }
}

/** Ties the visible label to the input that is out of sight. */
const FILE_INPUT_ID = "portfolio-pdf";

/** What the PDF turned out to contain, once it has been read. */
interface Detected {
  sourcePages: number;
  bookPages: number;
}

const PUBLISHED_ON = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

export interface UploadPanelProps {
  /** What was live when the page was rendered. */
  initialPointer: PortfolioPointer | null;
}

export function UploadPanel({ initialPointer }: UploadPanelProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [detected, setDetected] = useState<Detected | null>(null);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<PublishOutcome | null>(null);
  const [dragging, setDragging] = useState(false);
  /*
   * What is live, held here rather than read back from the server.
   *
   * Promotion returns the pointer it just wrote, and that is the truth sooner
   * than any read of it: Blob takes a few seconds to serve a write back, so a
   * refresh fired the instant a publish finishes reports the book it replaced.
   * Showing the previous file under "Currently live" directly after being told
   * the new one is live reads as a publish that did not happen.
   */
  const [live, setLive] = useState<PortfolioPointer | null>(initialPointer);

  const busy = progress !== null;

  /*
   * Converting and uploading a book takes minutes, and closing the tab throws
   * all of it away with nothing published. The browser decides the wording.
   */
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  /** Both ways in, the dialog and the drop, land here. */
  const acceptFile = useCallback((picked: File | null) => {
    setError("");
    setOutcome(null);
    if (!picked) {
      setFile(null);
      setProblem("");
      return;
    }
    const found = describeFileProblem(picked);
    setProblem(found ?? "");
    setFile(found ? null : picked);
  }, []);

  const onPick = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      acceptFile(event.currentTarget.files?.[0] ?? null);
    },
    [acceptFile],
  );

  async function publish() {
    // aria-disabled keeps the button focusable, so the guard lives here.
    if (busy) return;
    /*
     * Say why nothing happened. The button is dimmed rather than truly
     * disabled, so it accepts the press and would otherwise sit there silently,
     * which reads as broken rather than as "not yet". Focus goes to the picker,
     * which is the thing that needs attention.
     */
    if (!file) {
      // A rejected file already explains itself; saying it twice is noise.
      if (!problem) setError("Choose a PDF first.");
      inputRef.current?.focus();
      return;
    }
    setError("");
    setOutcome(null);
    setDetected(null);
    setProgress({ phase: "starting", done: 0, total: 0, sourcePageCount: 0 });

    try {
      // The only place the conversion and upload code is referenced, so it
      // becomes a chunk of its own that the public page never asks for.
      const { publishPortfolio } = await import("@/lib/blob/publish-client");
      const result = await publishPortfolio(file, {
        onProgress: (next) => {
          setProgress(next);
          // Only the conversion knows how the document divides into leaves, and
          // it reports that once it has read the pages. Held from then on so
          // the count does not vanish when uploading starts counting files.
          if (next.phase === "converting" && next.sourcePageCount > 0) {
            setDetected(
              (current) =>
                current ?? {
                  sourcePages: next.sourcePageCount,
                  bookPages: next.total,
                },
            );
          }
        },
      });

      setOutcome(result);
      setLive(result.pointer);
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      // Redraws the panel above with what is now live.
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The portfolio could not be published. Try again.",
      );
    } finally {
      setProgress(null);
    }
  }

  const shown = progress ? describeProgress(progress) : null;

  return (
    <>
      <div className="panel-block">
        <p className="panel-block-title">Currently live</p>
        {live ? (
          <>
            <dl className="meta">
              <dt className="meta-label">File</dt>
              <dd className="meta-value">{live.sourceName}</dd>
              <dt className="meta-label">Published</dt>
              <dd className="meta-value">
                <time dateTime={live.publishedAt}>
                  {PUBLISHED_ON.format(new Date(live.publishedAt))}
                </time>
              </dd>
              <dt className="meta-label">Pages</dt>
              <dd className="meta-value">{live.leafCount}</dd>
            </dl>
            <div className="panel-actions">
              <Link className="control control--text" href="/">
                <span className="control-label">View</span>
              </Link>
              {/* No `download`: the blob is cross-origin, where browsers
                  ignore the attribute and open the file anyway. */}
              <a className="control control--text" href={live.pdfUrl}>
                <span className="control-label">PDF</span>
              </a>
            </div>
          </>
        ) : (
          <p className="panel-note">
            Nothing has been published yet. The site is showing whatever is in
            the repository&rsquo;s public folder.
          </p>
        )}
      </div>

      <div className="panel-block">
        <p className="panel-block-title">Replace the portfolio</p>
        <p className="panel-note">
          A PDF up to {formatMegabytes(MAX_PDF_BYTES)}. Your browser converts it
          to page images before publishing, which takes a few minutes for a
          large document. The portfolio on the site does not change until that
          finishes.
        </p>

        <div className="form">
          {/*
            Dropping comes first, and the dialog second.

            The dialog is the browser's to open, and it is not always willing:
            an extension holding Chrome's debugger over the tab has file chooser
            events routed to it instead of to the operating system, and the
            picker simply never appears. Nothing on this page can overrule that,
            so the drop target is the one that is made obvious and the dialog is
            offered underneath it.

            The input is still real, and still the click target: it is laid over
            the button at zero opacity rather than clicked through JavaScript,
            so it keeps its label, its focus and its place in the tab order.
          */}
          <div className="field">
            <span className="field-label" id={`${FILE_INPUT_ID}-label`}>
              Portfolio PDF
            </span>
            <div
              className="file-drop"
              data-dragging={dragging || undefined}
              onDragOver={(event) => {
                if (busy) return;
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (busy) return;
                acceptFile(event.dataTransfer.files?.[0] ?? null);
              }}
            >
              <p className="file-drop-headline">
                {file
                  ? `${file.name} \u00b7 ${formatMegabytes(file.size)}`
                  : "Drag your portfolio PDF here"}
              </p>
              <p className="file-drop-alternative">or</p>
              <span className="file-trigger">
                <span className="control control--text" aria-hidden="true">
                  <span className="control-label">
                    {file ? "Choose a different file" : "Choose file"}
                  </span>
                </span>
                <input
                  ref={inputRef}
                  id={FILE_INPUT_ID}
                  className="file-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={onPick}
                  disabled={busy}
                  aria-labelledby={`${FILE_INPUT_ID}-label`}
                />
              </span>
              <p className="file-drop-note">
                If nothing opens when you choose a file, a browser extension is
                blocking it. Dragging the PDF here works regardless.
              </p>
            </div>
          </div>

          {problem && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}

          {shown && (
            <div className="progress-group">
              <div
                className="progress"
                role="progressbar"
                aria-label="Publishing progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  shown.ratio === null
                    ? undefined
                    : Math.round(shown.ratio * 100)
                }
              >
                <span
                  className="progress-fill"
                  style={
                    { "--progress": shown.ratio ?? 0 } as React.CSSProperties
                  }
                />
              </div>
              <p className="progress-note" role="status" aria-live="polite">
                {shown.label}
              </p>
              {detected && (
                <p className="progress-detail">
                  {detected.sourcePages} PDF{" "}
                  {detected.sourcePages === 1 ? "page" : "pages"} became{" "}
                  {detected.bookPages} book pages
                </p>
              )}
            </div>
          )}

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          {outcome && (
            <div className="form" role="status">
              <p className="form-success">
                Published. {outcome.pointer.leafCount} pages are live.
              </p>
              {outcome.cleanupIncomplete && (
                <p className="panel-note">
                  The previous files could not all be removed. Publishing again
                  will retry.
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            className="control control--solid"
            onClick={publish}
            aria-disabled={busy || !file || undefined}
          >
            <span className="control-label">
              {busy ? "Publishing" : "Publish portfolio"}
            </span>
          </button>
        </div>
      </div>
    </>
  );
}

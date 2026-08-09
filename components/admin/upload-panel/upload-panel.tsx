"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

export function UploadPanel() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [detected, setDetected] = useState<Detected | null>(null);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<PublishOutcome | null>(null);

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

  const onPick = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.currentTarget.files?.[0] ?? null;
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
    <div className="panel-block">
      <p className="panel-block-title">Replace the portfolio</p>
      <p className="panel-note">
        A PDF up to {formatMegabytes(MAX_PDF_BYTES)}. Your browser converts
        it to page images before publishing, which takes a few minutes for a
        large document. The portfolio on the site does not change until that
        finishes.
      </p>

      <div className="form">
        {/*
          The visible control is ours, not the browser's.

          A bare file input paints its own button through
          `::file-selector-button`, whose hit area and behaviour belong to the
          browser rather than to this page, and which cannot be relied on to
          open the dialog everywhere. The real input stays exactly as it was,
          keeping its semantics and its place in the tab order; it is only moved
          out of sight, and the button beside it does nothing but forward the
          click. The wrapper shows focus so the hidden input still looks focused
          when it is.
        */}
        <div className="field">
          <label className="field-label" htmlFor={FILE_INPUT_ID}>
            Portfolio PDF
          </label>
          <div className="file-picker">
            <button
              type="button"
              className="control control--text"
              onClick={() => inputRef.current?.click()}
              // Reached by clicking only; the input itself carries the label,
              // the keyboard focus and the accessible role.
              tabIndex={-1}
              aria-hidden="true"
            >
              <span className="control-label">Choose file</span>
            </button>
            <span className="file-picker-name">
              {file
                ? `${file.name} · ${formatMegabytes(file.size)}`
                : "No file chosen"}
            </span>
          </div>
          <input
            ref={inputRef}
            id={FILE_INPUT_ID}
            className="sr-only"
            type="file"
            accept="application/pdf,.pdf"
            onChange={onPick}
            disabled={busy}
          />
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
                shown.ratio === null ? undefined : Math.round(shown.ratio * 100)
              }
            >
              <span
                className="progress-fill"
                style={{ "--progress": shown.ratio ?? 0 } as React.CSSProperties}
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
  );
}

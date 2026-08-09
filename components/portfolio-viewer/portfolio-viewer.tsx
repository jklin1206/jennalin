"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  leafLabel,
  leafWindow,
  loadLeafManifest,
  ManifestError,
  type LeafManifest,
} from "@/lib/leaves/manifest";
import { FlipAdapter, type ViewMode } from "./flip-book-adapter";
import { ViewerControls } from "./viewer-controls";

type Status = "loading" | "ready" | "empty" | "error";

export interface PortfolioViewerProps {
  /** URL of the generated leaf manifest. */
  manifestUrl: string;
  /** Original PDF, offered as a download. */
  pdfUrl: string;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Subscribes to the media query rather than mirroring it into state. */
function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(REDUCED_MOTION);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

export function PortfolioViewer({ manifestUrl, pdfUrl }: PortfolioViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<FlipAdapter | null>(null);

  const [manifest, setManifest] = useState<LeafManifest | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<ViewMode>("spread");
  const [isFlipping, setIsFlipping] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  /**
   * Size the book from the available height.
   *
   * page-flip derives its height from whatever width it is handed, so left to
   * itself it grows past the viewport and its hit area swallows the controls.
   * For a book `cols` leaves wide, height = (width / cols) x leaf ratio, so
   * capping width caps height.
   */
  const fitFrame = useCallback(
    (viewMode: ViewMode, leafAspectRatio: number): boolean => {
      const stage = stageRef.current;
      const frame = frameRef.current;
      if (!stage || !frame) return false;

      const cols = viewMode === "single-page" ? 1 : 2;

      // Collapse the frame before measuring. The stage is a grid item, so a
      // frame that is currently too wide would otherwise stretch its own
      // container and the measurement could never shrink.
      const previous = frame.style.width;
      frame.style.width = "0px";
      const availableWidth = stage.clientWidth;
      const availableHeight = stage.clientHeight;
      frame.style.width = previous;

      const width = Math.floor(
        Math.min(availableWidth, availableHeight * cols * leafAspectRatio),
      );
      if (width <= 0) return false;

      const next = `${width}px`;
      if (previous === next) return false;
      frame.style.width = next;
      return true;
    },
    [],
  );

  /** Load images for the leaves near the current position, drop the rest. */
  const syncWindow = useCallback(
    (current: number, loaded: LeafManifest) => {
      const adapter = adapterRef.current;
      if (!adapter) return;
      const wanted = leafWindow(loaded.leaves, current);
      const keep = new Set(wanted.map((leaf) => leaf.index));
      for (const leaf of loaded.leaves) {
        if (keep.has(leaf.index)) adapter.showLeaf(leaf.index, leaf);
        else adapter.hideLeaf(leaf.index);
      }
    },
    [],
  );

  // Fetch the manifest.
  useEffect(() => {
    const abort = new AbortController();
    let cancelled = false;

    loadLeafManifest(manifestUrl, abort.signal)
      .then((loaded) => {
        if (cancelled) return;
        setManifest(loaded);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ManifestError && error.kind === "missing") {
          setStatus("empty");
          return;
        }
        setErrorMessage(
          error instanceof ManifestError
            ? error.message
            : "The portfolio could not be loaded.",
        );
        setStatus("error");
      });

    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [manifestUrl]);

  // Stand up the flip engine once the manifest is in hand.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !manifest) return;

    let cancelled = false;
    const leafAspectRatio = manifest.leafWidthPt / manifest.leafHeightPt;
    fitFrame("spread", leafAspectRatio);

    (async () => {
      const adapter = await FlipAdapter.create(frame, {
        leaves: manifest.leaves,
        leafAspectRatio,
        reducedMotion,
        onFlip: (next) => {
          setIndex(next);
          syncWindow(next, manifest);
        },
        onOrientationChange: setMode,
        onFlipStateChange: setIsFlipping,
        onReady: () => {
          if (!cancelled) setStatus("ready");
        },
      });

      if (cancelled) {
        adapter.destroy();
        return;
      }
      adapterRef.current = adapter;
      syncWindow(0, manifest);
    })();

    return () => {
      cancelled = true;
      adapterRef.current?.destroy();
      adapterRef.current = null;
    };
  }, [manifest, reducedMotion, fitFrame, syncWindow]);

  // Keep the book inside the viewport as the mode or window changes.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !manifest) return;
    const leafAspectRatio = manifest.leafWidthPt / manifest.leafHeightPt;
    const refit = () => {
      if (fitFrame(mode, leafAspectRatio)) {
        window.dispatchEvent(new Event("resize"));
      }
    };
    refit();
    const observer = new ResizeObserver(refit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [manifest, mode, fitFrame]);

  const goNext = useCallback(() => adapterRef.current?.next(), []);
  const goPrev = useCallback(() => adapterRef.current?.prev(), []);

  useEffect(() => {
    if (status !== "ready") return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [status, goNext, goPrev]);

  const label = manifest
    ? leafLabel(manifest, index)
    : { current: 0, total: 0 };
  const atStart = index === 0;
  const atEnd = manifest ? index >= manifest.contentLeafCount - 1 : false;

  /*
   * A closed book occupies only half the two-leaf frame, so the cover would
   * otherwise sit right of centre with a dead half beside it. Nudging the frame
   * by a quarter of its width centres whichever single leaf is showing.
   */
  const lastIndex = manifest ? manifest.leaves.length - 1 : 0;
  const align =
    mode !== "spread"
      ? "none"
      : index === 0
        ? "front"
        : index >= lastIndex
          ? "back"
          : "none";

  if (status === "empty") {
    return (
      <section className="viewer viewer--notice">
        <p className="notice-title">Nothing published yet</p>
        <p className="notice-body">
          The portfolio will appear here once it has been uploaded.
        </p>
      </section>
    );
  }

  if (status === "error") {
    return (
      <section className="viewer viewer--notice" role="alert">
        <p className="notice-title">{errorMessage}</p>
        <a className="control control--text" href={pdfUrl} download>
          Download the PDF instead
        </a>
      </section>
    );
  }

  return (
    <section className="viewer" data-status={status} data-mode={mode}>
      <div ref={stageRef} className="viewer-stage">
        <div
          ref={frameRef}
          className="flip-frame"
          data-align={align}
          role="region"
          aria-label="Architecture portfolio, page by page"
        />
        {status === "loading" && (
          <p className="viewer-loading" role="status">
            Opening
          </p>
        )}
      </div>

      <ViewerControls
        current={label.current}
        total={label.total}
        atStart={atStart}
        atEnd={atEnd}
        busy={isFlipping || status !== "ready"}
        pdfUrl={pdfUrl}
        onPrev={goPrev}
        onNext={goNext}
      />
    </section>
  );
}

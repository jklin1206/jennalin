"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildVirtualPages,
  leafLabel,
  windowAround,
  type VirtualPageMap,
} from "@/lib/pdf/virtual-pages";
import {
  loadPortfolioDocument,
  readSourcePageSizes,
  PdfLoadError,
  SpreadRenderer,
  type LoadedPortfolio,
} from "@/lib/pdf/render-page";
import { FlipAdapter, type ViewMode } from "./flip-book-adapter";

type Status =
  | "loading-document"
  | "preparing-first-pages"
  | "ready"
  | "error";

export interface PortfolioViewerProps {
  pdfUrl: string;
  /** Shown in the download control and as the accessible document name. */
  documentTitle: string;
  /** Renders the render-timing overlay used to settle the rendering decision. */
  showPerfOverlay?: boolean;
}

interface PerfSample {
  leafIndex: number;
  ms: number;
}

export function PortfolioViewer({
  pdfUrl,
  documentTitle,
  showPerfOverlay = false,
}: PortfolioViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<FlipAdapter | null>(null);
  const rendererRef = useRef<SpreadRenderer | null>(null);
  const docRef = useRef<LoadedPortfolio | null>(null);
  const mapRef = useRef<VirtualPageMap | null>(null);
  const renderedRef = useRef<Map<number, number>>(new Map());

  const [status, setStatus] = useState<Status>("loading-document");
  /**
   * The page map lives in state as well as a ref. The ref is what the render
   * loop reads; the state is what the flip-engine effect depends on, so the
   * adapter is built only once the map genuinely exists.
   */
  const [map, setMap] = useState<VirtualPageMap | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [mode, setMode] = useState<ViewMode>("cover");
  const [isFlipping, setIsFlipping] = useState(false);
  const [label, setLabel] = useState({ current: 1, total: 0 });
  const [perf, setPerf] = useState<PerfSample[]>([]);

  const prefersReducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /**
   * Size the flip frame so the book fits the available height.
   *
   * page-flip derives its height from the width it is given, so left alone it
   * happily grows taller than the viewport and its hit area then covers the
   * controls. Width is the only lever needed: for a book `cols` leaves wide,
   * height = (width / cols) * (leafHeight / leafWidth), so capping width caps
   * height. Returns true when the frame actually changed size.
   */
  const fitFrame = useCallback(
    (viewMode: ViewMode, leafAspectRatio: number): boolean => {
      const stage = stageRef.current;
      const frame = containerRef.current;
      if (!stage || !frame) return false;

      const cols = viewMode === "single-page" ? 1 : 2;
      const availableWidth = stage.clientWidth * 0.92;
      const availableHeight = stage.clientHeight;
      const widthLimitedByHeight = availableHeight * cols * leafAspectRatio;
      const width = Math.floor(Math.min(availableWidth, widthLimitedByHeight));
      if (width <= 0) return false;

      const previous = frame.style.width;
      const next = `${width}px`;
      if (previous === next) return false;
      frame.style.width = next;
      return true;
    },
    [],
  );

  /** Render every leaf in the active window, skipping ones already drawn. */
  const renderWindow = useCallback(async (index: number) => {
    const adapter = adapterRef.current;
    const renderer = rendererRef.current;
    const map = mapRef.current;
    if (!adapter || !renderer || !map) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const leafWidthPx = Math.round(adapter.leafWidthPx() * dpr);
    if (leafWidthPx <= 0) return;

    renderer.invalidateForWidthChange(leafWidthPx);

    const wanted = windowAround(map.pages, index);
    const wantedIndices = new Set(wanted.map((leaf) => leaf.index));

    // Free leaves that fell outside the window so memory stays bounded.
    for (const drawnIndex of [...renderedRef.current.keys()]) {
      if (!wantedIndices.has(drawnIndex)) {
        adapter.clearLeaf(drawnIndex);
        renderedRef.current.delete(drawnIndex);
      }
    }

    renderer.cancelExcept(
      wanted.flatMap((leaf) => (leaf.sourcePage ? [leaf.sourcePage] : [])),
    );

    for (const leaf of wanted) {
      if (renderedRef.current.get(leaf.index) === leafWidthPx) continue;
      if (leaf.sourcePage === null) {
        renderedRef.current.set(leaf.index, leafWidthPx);
        continue;
      }

      const startedAt = performance.now();
      const canvas = await renderer.renderLeaf(leaf, leafWidthPx);
      if (!canvas) continue;

      const elapsed = performance.now() - startedAt;
      adapter.mountLeaf(leaf.index, canvas);
      renderedRef.current.set(leaf.index, leafWidthPx);
      setPerf((prev) =>
        [...prev, { leafIndex: leaf.index, ms: elapsed }].slice(-40),
      );
    }
  }, []);

  // Load the document and build the virtual-page map.
  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    // Captured so cleanup touches the same Map this effect ran against.
    const rendered = renderedRef.current;

    (async () => {
      try {
        setStatus("loading-document");
        const loaded = await loadPortfolioDocument(pdfUrl, abort.signal);
        if (cancelled) return;
        docRef.current = loaded;

        setStatus("preparing-first-pages");
        const sizes = await readSourcePageSizes(loaded.doc);
        if (cancelled) return;

        const built = buildVirtualPages(sizes);
        mapRef.current = built;
        rendererRef.current = new SpreadRenderer(loaded.doc);
        setLabel(leafLabel(built, 0));
        setMap(built);
      } catch (error) {
        if (cancelled) return;
        setErrorMessage(
          error instanceof PdfLoadError
            ? error.message
            : "The portfolio could not be opened.",
        );
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
      rendererRef.current?.dispose();
      rendererRef.current = null;
      void docRef.current?.destroy().catch(() => {});
      docRef.current = null;
      mapRef.current = null;
      setMap(null);
      rendered.clear();
    };
  }, [pdfUrl]);

  // Stand up the flip engine once the map exists.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !map) return;

    let cancelled = false;
    const rendered = renderedRef.current;
    const leafAspectRatio = map.leafWidthPt / map.leafHeightPt;

    // Give page-flip a frame that already fits before it measures anything.
    fitFrame("spread", leafAspectRatio);

    (async () => {
      const adapter = await FlipAdapter.create(container, {
        leafCount: map.pages.length,
        leafAspectRatio,
        reducedMotion: prefersReducedMotion,
        onFlip: (index) => {
          setCurrentIndex(index);
          setLabel(leafLabel(map, index));
          void renderWindow(index);
        },
        onOrientationChange: setMode,
        onFlipStateChange: setIsFlipping,
        onReady: () => {
          if (cancelled) return;
          setStatus("ready");
        },
      });

      if (cancelled) {
        adapter.destroy();
        return;
      }

      adapterRef.current = adapter;
      await renderWindow(0);
    })();

    return () => {
      cancelled = true;
      adapterRef.current?.destroy();
      adapterRef.current = null;
      rendered.clear();
    };
  }, [map, prefersReducedMotion, renderWindow, fitFrame]);

  /**
   * Keep the book inside the viewport as the mode or the window changes.
   *
   * page-flip re-measures its parent on window resize, so after resizing the
   * frame ourselves we tell it to look again.
   */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !map) return;

    const leafAspectRatio = map.leafWidthPt / map.leafHeightPt;
    const refit = () => {
      if (fitFrame(mode, leafAspectRatio)) {
        window.dispatchEvent(new Event("resize"));
      }
    };

    refit();
    const observer = new ResizeObserver(refit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [map, mode, fitFrame]);

  // Re-render leaves at the new resolution after a meaningful resize.
  useEffect(() => {
    if (status !== "ready") return;
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        renderedRef.current.clear();
        void renderWindow(adapterRef.current?.currentIndex() ?? currentIndex);
      }, 250);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [status, currentIndex, renderWindow]);

  const goNext = useCallback(() => adapterRef.current?.next(), []);
  const goPrev = useCallback(() => adapterRef.current?.prev(), []);

  // Arrow-key navigation, suppressed while focus sits in a form field.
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

  const slowest = perf.reduce((max, s) => Math.max(max, s.ms), 0);
  const average = perf.length
    ? perf.reduce((sum, s) => sum + s.ms, 0) / perf.length
    : 0;

  if (status === "error") {
    return (
      <div className="viewer-message" role="alert">
        <p>{errorMessage}</p>
        <a className="viewer-button" href={pdfUrl} download>
          Download PDF
        </a>
      </div>
    );
  }

  return (
    <div className="viewer">
      <div ref={stageRef} className="viewer-stage">
        <div
          ref={containerRef}
          className="flip-frame"
          aria-label="Architecture portfolio viewer"
          role="region"
        />
      </div>

      {status !== "ready" && (
        <p className="viewer-message" role="status">
          {status === "loading-document"
            ? "Opening portfolio…"
            : "Preparing pages…"}
        </p>
      )}

      <div className="viewer-controls">
        <button
          type="button"
          onClick={goPrev}
          disabled={isFlipping || currentIndex === 0}
          aria-label="Previous page"
        >
          ←
        </button>

        <p aria-live="polite" className="viewer-counter">
          {label.total > 0 ? `${label.current} of ${label.total}` : "…"}
        </p>

        <button
          type="button"
          onClick={goNext}
          disabled={isFlipping}
          aria-label="Next page"
        >
          →
        </button>

        <a href={pdfUrl} download className="viewer-button">
          Download PDF
        </a>
      </div>

      {showPerfOverlay && perf.length > 0 && (
        <div className="viewer-perf">
          <strong>Render timing</strong> mode: {mode} · samples: {perf.length} ·
          avg: {average.toFixed(0)} ms · slowest: {slowest.toFixed(0)} ms ·
          last: {perf.at(-1)!.ms.toFixed(0)} ms (leaf {perf.at(-1)!.leafIndex})
          <span className="sr-only">{documentTitle}</span>
        </div>
      )}
    </div>
  );
}

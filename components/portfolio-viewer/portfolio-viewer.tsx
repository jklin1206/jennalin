"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  leafPosition,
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
  /** Whose portfolio this is; closes the book on the back cover. */
  owner: string;
  /** Shown with the name on the back cover, as mailto and tel links. */
  email: string;
  phone: string;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const LEAVES_PER_SPREAD = 2;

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

export function PortfolioViewer({
  manifestUrl,
  pdfUrl,
  owner,
  email,
  phone,
}: PortfolioViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<FlipAdapter | null>(null);

  const [manifest, setManifest] = useState<LeafManifest | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<ViewMode>("spread");
  const reducedMotion = usePrefersReducedMotion();

  /**
   * Decide how the book sits in the space, then size it to fill that space.
   *
   * A spread earns its place only when two leaves side by side still reach the
   * full height. Below that it is just a smaller book floating in empty space,
   * and one large page reads better: a portrait tablet gains about 75% in leaf
   * width by turning single pages.
   *
   * page-flip derives its height from whatever width it is handed, so for a
   * book `cols` leaves wide, height = (width / cols) x leaf ratio. Capping the
   * width is therefore how the height gets capped, which is what keeps the
   * book's hit area off the controls below it.
   */
  const fitFrame = useCallback(
    (
      leafAspectRatio: number,
      canSpread: boolean,
    ): { mode: ViewMode; resized: boolean } | null => {
      const stage = stageRef.current;
      const frame = frameRef.current;
      if (!stage || !frame) return null;

      // Collapse the frame before measuring. The stage is a grid item, so a
      // frame that is currently too wide would otherwise stretch its own
      // container and the measurement could never shrink.
      const previous = frame.style.width;
      frame.style.width = "0px";
      const availableWidth = stage.clientWidth;
      const availableHeight = stage.clientHeight;
      frame.style.width = previous;

      const spreadHeight = availableHeight * LEAVES_PER_SPREAD;
      const nextMode: ViewMode =
        canSpread && availableWidth >= spreadHeight * leafAspectRatio
          ? "spread"
          : "single-page";
      const cols = nextMode === "spread" ? LEAVES_PER_SPREAD : 1;

      const width = Math.floor(
        Math.min(availableWidth, availableHeight * cols * leafAspectRatio),
      );
      if (width <= 0) return null;

      const next = `${width}px`;
      const resized = previous !== next;
      if (resized) frame.style.width = next;
      return { mode: nextMode, resized };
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
    const canSpread = manifest.leaves.length > 1;
    const fit = fitFrame(leafAspectRatio, canSpread);
    const initialMode = fit?.mode ?? "spread";
    setMode(initialMode);

    (async () => {
      try {
        const adapter = await FlipAdapter.create(frame, {
          leaves: manifest.leaves,
          leafAspectRatio,
          reducedMotion,
          colophon: { name: owner, email, phone },
          mode: initialMode,
          onFlip: (next) => {
            setIndex(next);
            syncWindow(next, manifest);
          },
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
      } catch {
        // Without this the viewer sits on "Opening" forever. The reader gets
        // the notice and the download instead of a page that never arrives.
        if (cancelled) return;
        setErrorMessage("The book could not be opened.");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      adapterRef.current?.destroy();
      adapterRef.current = null;
    };
  }, [manifest, reducedMotion, owner, email, phone, fitFrame, syncWindow]);

  // Keep the book filling the viewport as the window changes.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !manifest) return;
    const leafAspectRatio = manifest.leafWidthPt / manifest.leafHeightPt;
    const canSpread = manifest.leaves.length > 1;

    const refit = () => {
      const fit = fitFrame(leafAspectRatio, canSpread);
      if (!fit) return;
      setMode(fit.mode);
      const adapter = adapterRef.current;
      if (!adapter) return;
      adapter.setMode(fit.mode);
      adapter.update();
    };

    refit();
    const observer = new ResizeObserver(refit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [manifest, fitFrame]);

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

  const position = manifest
    ? leafPosition(manifest, index, mode === "spread")
    : { text: "", total: null, announcement: "" };
  const atStart = index === 0;
  const atEnd = manifest ? index >= manifest.leaves.length - 1 : false;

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
          <span className="control-label">Download the PDF instead</span>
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
        position={position.text}
        announcement={position.announcement}
        total={position.total}
        ready={status === "ready"}
        atStart={atStart}
        atEnd={atEnd}
        busy={status !== "ready"}
        pdfUrl={pdfUrl}
        onPrev={goPrev}
        onNext={goNext}
      />
    </section>
  );
}

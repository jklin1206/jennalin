"use client";

/**
 * The only place that knows `page-flip` exists.
 *
 * Everything above this file speaks in leaf indices. If page-flip is ever
 * replaced with a CSS 3D implementation, this file is the single thing that
 * changes.
 *
 * The adapter builds and owns its leaf elements imperatively. React never
 * renders them, because page-flip reparents its pages into an internal wrapper
 * and React would then try to remove nodes from a parent that no longer holds
 * them.
 */

import type {
  FlipOrientation,
  PageFlip as PageFlipType,
  PageFlipSettings,
} from "page-flip";
import type { LeafManifestEntry } from "@/lib/leaves/manifest";

export type ViewMode = "single-page" | "spread";

export interface FlipAdapterOptions {
  leaves: LeafManifestEntry[];
  leafAspectRatio: number;
  reducedMotion: boolean;
  onFlip: (index: number) => void;
  onOrientationChange: (mode: ViewMode) => void;
  onFlipStateChange: (isFlipping: boolean) => void;
  onReady: () => void;
}

const BASE_LEAF_WIDTH = 612;

export class FlipAdapter {
  private flip: PageFlipType | null = null;
  private readonly leafEls: HTMLDivElement[] = [];
  private destroyed = false;

  private constructor(
    private readonly container: HTMLElement,
    private readonly options: FlipAdapterOptions,
  ) {}

  static async create(
    container: HTMLElement,
    options: FlipAdapterOptions,
  ): Promise<FlipAdapter> {
    const adapter = new FlipAdapter(container, options);
    await adapter.init();
    return adapter;
  }

  private async init(): Promise<void> {
    const { PageFlip } = await import("page-flip");
    if (this.destroyed) return;

    const stage = document.createElement("div");
    stage.className = "flip-stage";

    this.options.leaves.forEach((entry, i) => {
      const leaf = document.createElement("div");
      leaf.className = "flip-leaf";
      leaf.dataset.leafIndex = String(i);
      // Leaf 0 opens on the right like a closed book; the run then alternates.
      // Knowing the side lets each page carry its own binding shadow, which
      // stays attached to the page while it turns.
      leaf.dataset.side = i % 2 === 0 ? "right" : "left";
      if (entry.isBackCover) leaf.dataset.backCover = "true";
      if (entry.placeholder) {
        leaf.style.backgroundImage = `url("${entry.placeholder}")`;
      }
      this.leafEls.push(leaf);
      stage.appendChild(leaf);
    });

    this.container.appendChild(stage);

    const height = Math.round(BASE_LEAF_WIDTH / this.options.leafAspectRatio);
    const settings: PageFlipSettings = {
      width: BASE_LEAF_WIDTH,
      height,
      size: "stretch",
      minWidth: 240,
      maxWidth: 1600,
      minHeight: Math.round(240 / this.options.leafAspectRatio),
      maxHeight: Math.round(1600 / this.options.leafAspectRatio),
      showCover: true,
      usePortrait: true,
      mobileScrollSupport: true,
      useMouseEvents: true,
      drawShadow: !this.options.reducedMotion,
      maxShadowOpacity: this.options.reducedMotion ? 0 : 0.5,
      flippingTime: this.options.reducedMotion ? 0 : 820,
      swipeDistance: 30,
    };

    const flip = new PageFlip(stage, settings);
    this.flip = flip;

    flip.on("flip", (e) => this.options.onFlip(e.data));
    flip.on("changeState", (e) =>
      this.options.onFlipStateChange(e.data === "flipping"),
    );
    flip.on("changeOrientation", (e) =>
      this.options.onOrientationChange(this.toMode(e.data)),
    );

    flip.loadFromHTML(this.leafEls);
    this.options.onOrientationChange(this.toMode(flip.getOrientation()));
    this.options.onReady();
  }

  private toMode(orientation: FlipOrientation): ViewMode {
    return orientation === "portrait" ? "single-page" : "spread";
  }

  /** Attach a leaf's full-resolution image. Idempotent. */
  showLeaf(index: number, entry: LeafManifestEntry): void {
    const leaf = this.leafEls[index];
    if (!leaf || !entry.file) return;
    if (leaf.querySelector("img")) return;

    const img = document.createElement("img");
    img.className = "flip-leaf-image";
    img.decoding = "async";
    img.alt = "";
    img.src = entry.file;
    img.addEventListener(
      "load",
      () => leaf.setAttribute("data-loaded", "true"),
      { once: true },
    );
    leaf.appendChild(img);
  }

  /** Drop a leaf's image, leaving its blurred stand-in behind. */
  hideLeaf(index: number): void {
    const leaf = this.leafEls[index];
    if (!leaf) return;
    leaf.querySelector("img")?.remove();
    leaf.removeAttribute("data-loaded");
  }

  next(): void {
    this.flip?.flipNext();
  }

  prev(): void {
    this.flip?.flipPrev();
  }

  goTo(index: number): void {
    this.flip?.turnToPage(index);
  }

  currentIndex(): number {
    return this.flip?.getCurrentPageIndex() ?? 0;
  }

  destroy(): void {
    this.destroyed = true;
    try {
      this.flip?.destroy();
    } catch {
      // page-flip throws if torn down before init settles, which happens under
      // React StrictMode's double mount. The DOM is discarded below regardless.
    }
    this.flip = null;
    this.leafEls.length = 0;
    this.container.replaceChildren();
  }
}

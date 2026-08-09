"use client";

/**
 * The only place that knows `page-flip` exists.
 *
 * Everything above this file speaks in leaf indices. If the proof of concept
 * shows page-flip cannot carry React 19 or lazy canvas updates, this file is
 * the single thing that gets replaced with a CSS 3D implementation.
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

export type ViewMode = "cover" | "single-page" | "spread";

export interface FlipAdapterOptions {
  leafCount: number;
  leafAspectRatio: number;
  reducedMotion: boolean;
  onFlip: (index: number) => void;
  onOrientationChange: (mode: Exclude<ViewMode, "cover">) => void;
  onFlipStateChange: (isFlipping: boolean) => void;
  onReady: () => void;
}

const BASE_LEAF_WIDTH = 612;

export class FlipAdapter {
  private flip: PageFlipType | null = null;
  private readonly leaves: HTMLDivElement[] = [];
  private destroyed = false;

  private constructor(
    private readonly container: HTMLElement,
    private readonly options: FlipAdapterOptions,
  ) {}

  /**
   * Build the adapter. Dynamic-imports page-flip so it never reaches the
   * server bundle.
   */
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
    for (let i = 0; i < this.options.leafCount; i += 1) {
      const leaf = document.createElement("div");
      leaf.className = "flip-leaf";
      leaf.dataset.leafIndex = String(i);
      leaf.setAttribute("role", "img");
      this.leaves.push(leaf);
      stage.appendChild(leaf);
    }
    this.container.appendChild(stage);

    const height = Math.round(BASE_LEAF_WIDTH / this.options.leafAspectRatio);
    const settings: PageFlipSettings = {
      width: BASE_LEAF_WIDTH,
      height,
      size: "stretch",
      minWidth: 260,
      maxWidth: 1400,
      minHeight: Math.round(260 / this.options.leafAspectRatio),
      maxHeight: Math.round(1400 / this.options.leafAspectRatio),
      // The cover, and the synthetic back cover, stand alone.
      showCover: true,
      // Lets page-flip collapse to one leaf on narrow viewports.
      usePortrait: true,
      // Vertical page scrolling must keep working on touch devices.
      mobileScrollSupport: true,
      useMouseEvents: true,
      // Reduced motion gets an effectively instant change with no curl shadow.
      drawShadow: !this.options.reducedMotion,
      maxShadowOpacity: this.options.reducedMotion ? 0 : 0.35,
      flippingTime: this.options.reducedMotion ? 0 : 750,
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

    flip.loadFromHTML(this.leaves);
    this.options.onOrientationChange(this.toMode(flip.getOrientation()));
    this.options.onReady();
  }

  private toMode(orientation: FlipOrientation): Exclude<ViewMode, "cover"> {
    return orientation === "portrait" ? "single-page" : "spread";
  }

  /** The element a rendered leaf canvas should be mounted into. */
  leafElement(index: number): HTMLDivElement | null {
    return this.leaves[index] ?? null;
  }

  /** Replace a leaf's contents with a freshly rendered canvas. */
  mountLeaf(index: number, canvas: HTMLCanvasElement): void {
    const leaf = this.leaves[index];
    if (!leaf) return;
    canvas.className = "flip-leaf-canvas";
    leaf.replaceChildren(canvas);
  }

  /** Release a leaf's bitmap while keeping its slot in the book. */
  clearLeaf(index: number): void {
    this.leaves[index]?.replaceChildren();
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

  /** CSS-pixel width of a single leaf as currently laid out. */
  leafWidthPx(): number {
    const bounds = this.flip?.getBoundsRect();
    return bounds?.pageWidth ?? BASE_LEAF_WIDTH;
  }

  destroy(): void {
    this.destroyed = true;
    try {
      this.flip?.destroy();
    } catch {
      // page-flip throws if it is torn down before init settles, which happens
      // under React StrictMode's double mount. The DOM is discarded below
      // either way.
    }
    this.flip = null;
    this.leaves.length = 0;
    this.container.replaceChildren();
  }
}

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

import type { PageFlip as PageFlipType, PageFlipSettings } from "page-flip";
import type { LeafManifestEntry } from "@/lib/leaves/manifest";

export type ViewMode = "single-page" | "spread";
type TurnDirection = "next" | "prev";

export interface FlipAdapterOptions {
  leaves: LeafManifestEntry[];
  leafAspectRatio: number;
  reducedMotion: boolean;
  /** Set on the closing leaf, so the book ends on something rather than nothing. */
  colophon: { name: string; email: string; phone: string };
  /** Whether the space suits two leaves side by side. */
  mode: ViewMode;
  onFlip: (index: number) => void;
  onReady: () => void;
}

const BASE_LEAF_WIDTH = 612;

/**
 * page-flip rejects a flipping time of zero outright, so honouring reduced
 * motion by asking for no animation throws during construction and the book
 * never appears. One millisecond is the shortest it accepts and lands on the
 * next frame, which is what "no animation" means in practice.
 */
const INSTANT_FLIP_MS = 1;
const FLIP_MS = 820;
/** Used while turns are stacked up, so the book keeps pace with the reader. */
const RIFFLE_FLIP_MS = 260;
/** Slack so a queued turn is never released a frame before page-flip is ready. */
const FRAME_MS = 48;
/** Far enough to feel responsive, bounded so a stuck key cannot run away. */
const MAX_QUEUED_TURNS = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The closing page's contact lines, set the way they would be printed.
 *
 * A phone number is stored as digits so it can be dialled, but a run of eleven
 * of them is not something anyone reads. North American numbers are grouped;
 * anything else is left as given rather than guessed at.
 */
function contactLines(colophon: {
  email: string;
  phone: string;
}): { text: string; href: string }[] {
  const digits = colophon.phone.replace(/\D/g, "");
  const grouped =
    digits.length === 11 && digits.startsWith("1")
      ? `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
      : colophon.phone;

  return [
    { text: colophon.email, href: `mailto:${colophon.email}` },
    { text: grouped, href: `tel:+${digits}` },
  ];
}

/**
 * page-flip picks its own orientation from `blockWidth < minWidth * 2`, a rule
 * that knows nothing about how tall the space is: on a portrait tablet it keeps
 * a two-page spread that wastes half the screen. The viewer decides the mode
 * from the actual geometry instead and moves this threshold out of the way, so
 * page-flip's own rule can only ever agree.
 */
const FORCE_SPREAD_MIN_WIDTH = 1;
const FORCE_SINGLE_MIN_WIDTH = 1_000_000;

export class FlipAdapter {
  private flip: PageFlipType | null = null;
  private stage: HTMLDivElement | null = null;
  private readonly leafEls: HTMLDivElement[] = [];
  private destroyed = false;
  /** Turns still owed to the reader; negative means backwards. */
  private queued = 0;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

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
    this.stage = stage;

    this.options.leaves.forEach((entry, i) => {
      const leaf = document.createElement("div");
      leaf.className = "flip-leaf";
      leaf.dataset.leafIndex = String(i);
      // Leaf 0 opens on the right like a closed book; the run then alternates.
      // Knowing the side lets each page carry its own binding shadow, which
      // stays attached to the page while it turns.
      leaf.dataset.side = i % 2 === 0 ? "right" : "left";
      if (entry.isBackCover) {
        leaf.dataset.backCover = "true";
        // A blank board reads as a failed render. A colophon reads as the end,
        // and is where someone who has just finished the book looks for a way
        // to get in touch.
        const colophon = document.createElement("div");
        colophon.className = "flip-leaf-colophon";

        const name = document.createElement("span");
        name.className = "flip-leaf-colophon-name";
        name.textContent = this.options.colophon.name;
        colophon.appendChild(name);

        const contacts = document.createElement("div");
        contacts.className = "flip-leaf-colophon-contacts";
        for (const { text, href } of contactLines(this.options.colophon)) {
          const line = document.createElement("a");
          line.className = "flip-leaf-colophon-contact";
          line.href = href;
          line.textContent = text;
          contacts.appendChild(line);
        }
        colophon.appendChild(contacts);

        leaf.appendChild(colophon);
      }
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
      // Only a ceiling for absurd displays. The viewer sizes the book itself;
      // a low cap here would render it smaller than its own frame and knock it
      // off centre on a large screen.
      maxWidth: 4000,
      minHeight: Math.round(240 / this.options.leafAspectRatio),
      maxHeight: Math.round(4000 / this.options.leafAspectRatio),
      showCover: true,
      usePortrait: true,
      mobileScrollSupport: true,
      useMouseEvents: true,
      drawShadow: !this.options.reducedMotion,
      maxShadowOpacity: this.options.reducedMotion ? 0 : 0.5,
      flippingTime: this.options.reducedMotion ? INSTANT_FLIP_MS : FLIP_MS,
      swipeDistance: 30,
    };

    const flip = new PageFlip(stage, settings);
    this.flip = flip;
    this.setMode(this.options.mode);

    flip.on("flip", (e) => this.options.onFlip(e.data));
    flip.loadFromHTML(this.leafEls);
    this.relaxBlockFloor();
    this.options.onReady();
  }

  /**
   * Drop the minimum size page-flip stamps on its own container.
   *
   * Building its UI mirrors `minWidth` onto the container as a CSS floor, and
   * the book is then measured from that container's offset width. Since the
   * threshold above is a sentinel rather than a real size, leaving the floor in
   * place would measure the book at a million pixels wide. In stretch mode the
   * container is meant to follow the frame anyway.
   */
  private relaxBlockFloor(): void {
    if (!this.stage) return;
    this.stage.style.minWidth = "0px";
    this.stage.style.minHeight = "0px";
  }

  /**
   * Choose how many leaves face the reader.
   *
   * page-flip has no orientation setter, so this moves the threshold its own
   * rule tests against: it goes portrait when the container is narrower than
   * twice `minWidth`. Putting that bound above or below every reachable width
   * makes the decision the caller's. The settings object is read live on each
   * layout pass, so the next `update()` picks it up.
   */
  setMode(mode: ViewMode): void {
    const settings = this.flip?.getSettings();
    if (!settings) return;
    settings.minWidth =
      mode === "spread" ? FORCE_SPREAD_MIN_WIDTH : FORCE_SINGLE_MIN_WIDTH;
    this.relaxBlockFloor();
  }

  /** Re-measure against the container, which may change the orientation. */
  update(): void {
    this.flip?.update();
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
    this.turn("next");
  }

  prev(): void {
    this.turn("prev");
  }

  /**
   * Queue a turn rather than dropping it.
   *
   * page-flip ignores `flipNext` while a turn is running but reports itself
   * readable again long before that, so a reader clicking at a natural pace
   * loses better than half their clicks to a control that looks live. Requests
   * are counted instead, and the backlog is worked off in `drain`.
   */
  private turn(direction: TurnDirection): void {
    if (!this.flip || this.destroyed) return;
    const step = direction === "next" ? 1 : -1;
    // Turning the other way answers the newer intent, not the older one.
    if (Math.sign(this.queued) === -step) this.queued = 0;
    this.queued = clamp(this.queued + step, -MAX_QUEUED_TURNS, MAX_QUEUED_TURNS);
    if (this.settleTimer === null) this.drain();
  }

  /**
   * Work off queued turns, riffling through a backlog.
   *
   * Someone who clicked four times wants to be four spreads on, not to watch
   * four unhurried turns. A backlog therefore shortens the animation so the
   * book catches up, and the last turn lands at full length.
   */
  private drain(): void {
    const flip = this.flip;
    if (!flip || this.destroyed) return;

    const goingNext = this.queued > 0;
    const atBound = goingNext
      ? flip.getCurrentPageIndex() >= flip.getPageCount() - 1
      : flip.getCurrentPageIndex() <= 0;

    if (this.queued === 0 || atBound) {
      this.queued = 0;
      return;
    }

    const backlog = Math.abs(this.queued) > 1;
    const duration = this.options.reducedMotion
      ? INSTANT_FLIP_MS
      : backlog
        ? RIFFLE_FLIP_MS
        : FLIP_MS;
    // Read fresh for every turn, so writing it here takes effect immediately.
    flip.getSettings().flippingTime = duration;

    this.queued += goingNext ? -1 : 1;
    if (goingNext) flip.flipNext();
    else flip.flipPrev();

    // page-flip scales the animation down for a narrow page, so the wait has to
    // scale with it or a queued turn is released before the book is ready.
    const pageWidth = flip.getBoundsRect().pageWidth;
    const scale = Math.min(pageWidth, 1000) / 1000;
    this.settleTimer = setTimeout(
      () => {
        this.settleTimer = null;
        this.drain();
      },
      Math.round(duration * scale) + FRAME_MS,
    );
  }

  currentIndex(): number {
    return this.flip?.getCurrentPageIndex() ?? 0;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.settleTimer !== null) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    this.queued = 0;
    try {
      this.flip?.destroy();
    } catch {
      // page-flip throws if torn down before init settles, which happens under
      // React StrictMode's double mount. The DOM is discarded below regardless.
    }
    this.flip = null;
    this.stage = null;
    this.leafEls.length = 0;
    this.container.replaceChildren();
  }
}

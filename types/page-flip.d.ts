/**
 * Ambient types for `page-flip` (StPageFlip 2.0.7).
 *
 * The package ships no type definitions and has not been published since
 * 2022-05-12. These declarations cover only the surface the flip adapter uses
 * and were read off `dist/js/page-flip.module.js`. If the adapter is replaced
 * by the CSS 3D fallback, delete this file with it.
 */
declare module "page-flip" {
  export type FlipOrientation = "portrait" | "landscape";
  export type FlipState = "user_fold" | "fold_corner" | "flipping" | "read";
  export type FlipCorner = "top" | "bottom";
  export type SizeType = "fixed" | "stretch";

  export interface PageFlipSettings {
    /** Base leaf width in CSS pixels. Required. */
    width: number;
    /** Base leaf height in CSS pixels. Required. */
    height: number;
    size?: SizeType;
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
    /** Display the first and last leaf alone, like a physical cover. */
    showCover?: boolean;
    /** Permit single-page mode on narrow viewports. */
    usePortrait?: boolean;
    /** Do not swallow vertical touch scrolling. */
    mobileScrollSupport?: boolean;
    drawShadow?: boolean;
    maxShadowOpacity?: number;
    flippingTime?: number;
    startPage?: number;
    startZIndex?: number;
    autoSize?: boolean;
    swipeDistance?: number;
    useMouseEvents?: boolean;
    showPageCorners?: boolean;
    disableFlipByClick?: boolean;
    clickEventForward?: boolean;
  }

  export interface FlipEvent<T = unknown> {
    data: T;
    object: PageFlip;
  }

  export class PageFlip {
    constructor(element: HTMLElement, settings: PageFlipSettings);

    loadFromHTML(items: NodeListOf<Element> | HTMLElement[]): void;
    updateFromHtml(items: NodeListOf<Element> | HTMLElement[]): void;
    loadFromImages(images: string[]): void;
    updateFromImages(images: string[]): void;

    flipNext(corner?: FlipCorner): void;
    flipPrev(corner?: FlipCorner): void;
    turnToPage(page: number): void;
    turnToNextPage(): void;
    turnToPrevPage(): void;

    getCurrentPageIndex(): number;
    getPageCount(): number;
    getOrientation(): FlipOrientation;
    /**
     * The live settings object, re-read on every layout pass. Writing to it is
     * how the adapter steers the orientation rule; see `setMode` there.
     */
    getSettings(): Required<PageFlipSettings>;
    /** Re-measure against the container and re-show the current leaf. */
    update(): void;
    getBoundsRect(): {
      left: number;
      top: number;
      width: number;
      height: number;
      pageWidth: number;
    };

    on(event: "flip", cb: (e: FlipEvent<number>) => void): PageFlip;
    on(
      event: "changeOrientation",
      cb: (e: FlipEvent<FlipOrientation>) => void,
    ): PageFlip;
    on(event: "changeState", cb: (e: FlipEvent<FlipState>) => void): PageFlip;
    on(event: "init", cb: (e: FlipEvent) => void): PageFlip;
    on(event: "update", cb: (e: FlipEvent) => void): PageFlip;

    clear(): void;
    destroy(): void;
  }
}

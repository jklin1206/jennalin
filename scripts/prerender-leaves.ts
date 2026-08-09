/**
 * Pre-render the portfolio PDF into book leaves.
 *
 * Phase 1 measured PDF.js rasterising this document at up to two seconds per
 * leaf on a fast desktop, because roughly three quarters of the file is vector
 * line-work rather than imagery. Rendering once at publish time turns every
 * page turn into an image swap.
 *
 * Reuses the same `buildVirtualPages` mapping the viewer uses, so the split
 * cannot drift between the two.
 *
 * Usage:
 *   node scripts/prerender-leaves.ts [--pdf public/portfolio.pdf]
 *                                    [--out public/leaves]
 *                                    [--dpi 165] [--quality 82]
 */

import { execFile } from "node:child_process";
import { mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import {
  buildVirtualPages,
  type SourcePageSize,
  type VirtualPage,
} from "../lib/pdf/virtual-pages.ts";

const run = promisify(execFile);

interface Options {
  pdf: string;
  out: string;
  dpi: number;
  quality: number;
}

function parseArgs(argv: string[]): Options {
  const get = (flag: string, fallback: string) => {
    const i = argv.indexOf(flag);
    return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  return {
    pdf: get("--pdf", "public/portfolio.pdf"),
    out: get("--out", "public/leaves"),
    dpi: Number(get("--dpi", "165")),
    quality: Number(get("--quality", "82")),
  };
}

/** Read every page's size in PDF points via poppler. */
async function readPageSizes(pdf: string): Promise<SourcePageSize[]> {
  const { stdout: info } = await run("pdfinfo", [pdf]);
  const pageCount = Number(/^Pages:\s+(\d+)$/m.exec(info)?.[1]);
  if (!Number.isFinite(pageCount) || pageCount < 1) {
    throw new Error("Could not read the page count from pdfinfo.");
  }

  const { stdout } = await run("pdfinfo", [
    "-f",
    "1",
    "-l",
    String(pageCount),
    pdf,
  ]);

  const sizes: SourcePageSize[] = [];
  const pattern = /^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(stdout)) !== null) {
    sizes.push({
      pageNumber: Number(match[1]),
      widthPt: Number(match[2]),
      heightPt: Number(match[3]),
    });
  }

  if (sizes.length !== pageCount) {
    throw new Error(
      `Read ${sizes.length} page sizes but the document has ${pageCount}.`,
    );
  }
  return sizes;
}

/**
 * A very small blurred stand-in, inlined into the manifest.
 *
 * Lets a leaf show its own colour and composition the instant it is requested
 * rather than flashing empty paper while the full image arrives.
 */
async function makePlaceholder(source: string, work: string): Promise<string> {
  const tiny = join(work, "lqip.webp");
  await run("magick", [
    source,
    "-resize",
    "24x",
    "-blur",
    "0x1",
    "-quality",
    "60",
    tiny,
  ]);
  const bytes = await readFile(tiny);
  return `data:image/webp;base64,${bytes.toString("base64")}`;
}

export interface LeafManifestEntry {
  index: number;
  file: string | null;
  placeholder: string | null;
  isCover: boolean;
  isBackCover: boolean;
}

export interface LeafManifest {
  generatedFromPageCount: number;
  contentLeafCount: number;
  leafWidthPt: number;
  leafHeightPt: number;
  leafPixelWidth: number;
  leaves: LeafManifestEntry[];
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const sizes = await readPageSizes(options.pdf);
  const map = buildVirtualPages(sizes);

  const work = join(tmpdir(), `jennalin-prerender-${process.pid}`);
  await mkdir(work, { recursive: true });
  await rm(options.out, { recursive: true, force: true });
  await mkdir(options.out, { recursive: true });

  console.log(
    `${sizes.length} source pages -> ${map.contentLeafCount} leaves ` +
      `(+1 back cover) at ${options.dpi} DPI`,
  );

  // Group leaves by source page so each page is rasterised exactly once.
  const bySourcePage = new Map<number, VirtualPage[]>();
  for (const leaf of map.pages) {
    if (leaf.sourcePage === null) continue;
    const group = bySourcePage.get(leaf.sourcePage) ?? [];
    group.push(leaf);
    bySourcePage.set(leaf.sourcePage, group);
  }

  const entries: LeafManifestEntry[] = map.pages.map((leaf) => ({
    index: leaf.index,
    file: null,
    placeholder: null,
    isCover: leaf.isCover,
    isBackCover: leaf.isBackCover,
  }));

  let leafPixelWidth = 0;

  for (const [pageNumber, leaves] of [...bySourcePage].sort(
    (a, b) => a[0] - b[0],
  )) {
    const prefix = join(work, `page-${pageNumber}`);
    await run("pdftoppm", [
      "-r",
      String(options.dpi),
      "-f",
      String(pageNumber),
      "-l",
      String(pageNumber),
      "-png",
      options.pdf,
      prefix,
    ]);

    // pdftoppm zero-pads the page suffix to the width of the highest page.
    const { stdout: listing } = await run("sh", [
      "-c",
      `ls ${prefix}*.png | head -1`,
    ]);
    const rendered = listing.trim();
    if (!rendered) throw new Error(`pdftoppm produced nothing for ${pageNumber}`);

    const { stdout: dims } = await run("magick", [
      rendered,
      "-format",
      "%w %h",
      "info:",
    ]);
    const [fullWidth, fullHeight] = dims.trim().split(/\s+/).map(Number);

    for (const leaf of leaves) {
      const x = Math.round(fullWidth * leaf.clip.xFraction);
      const w = Math.round(fullWidth * leaf.clip.widthFraction);
      leafPixelWidth = Math.max(leafPixelWidth, w);

      const name = `leaf-${String(leaf.index).padStart(3, "0")}.webp`;
      const target = join(options.out, name);
      await run("magick", [
        rendered,
        "-crop",
        `${w}x${fullHeight}+${x}+0`,
        "+repage",
        "-quality",
        String(options.quality),
        target,
      ]);

      entries[leaf.index].file = `/leaves/${name}`;
      entries[leaf.index].placeholder = await makePlaceholder(target, work);
    }

    await rm(rendered, { force: true });
    process.stdout.write(
      `\r  page ${pageNumber}/${sizes.length} rendered`.padEnd(40),
    );
  }

  const manifest: LeafManifest = {
    generatedFromPageCount: sizes.length,
    contentLeafCount: map.contentLeafCount,
    leafWidthPt: map.leafWidthPt,
    leafHeightPt: map.leafHeightPt,
    leafPixelWidth,
    leaves: entries,
  };

  await writeFile(
    join(options.out, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await rm(work, { recursive: true, force: true });

  const { stdout: total } = await run("du", ["-sh", options.out]);
  console.log(`\n  wrote ${options.out} (${total.trim().split(/\s+/)[0]})`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

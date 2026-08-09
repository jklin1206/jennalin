/**
 * What the browser checks about a picked file before anything else happens.
 *
 * Deliberately free of any import that would pull PDF.js or the Blob SDK into
 * the admin page's first chunk: the panel needs this the moment a file is
 * chosen, and the heavy work is only loaded when Publish is pressed.
 *
 * These are conveniences, not controls. The upload token enforces content type
 * and size again on the server, where it counts (spec section 13).
 */

/** The specification's ceiling for the source document (section 7). */
export const MAX_PDF_BYTES = 200 * 1024 * 1024;

/** The parts of a `File` this needs, so the rules can be tested without one. */
export interface PickedFile {
  name: string;
  size: number;
  type: string;
}

export function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * Why this file cannot be published, in words the owner can act on.
 *
 * @returns the problem, or null when the file is worth trying.
 */
export function describeFileProblem(file: PickedFile): string | null {
  // Some systems hand over an empty or generic media type for a dragged file,
  // so the extension is accepted as corroboration rather than required.
  const looksLikePdf =
    file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!looksLikePdf) return "Choose a PDF.";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_PDF_BYTES) {
    return `That PDF is ${formatMegabytes(file.size)}. The limit is ${formatMegabytes(MAX_PDF_BYTES)}.`;
  }
  return null;
}

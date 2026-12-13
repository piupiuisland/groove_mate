// SPDX-License-Identifier: GPL-2.0-only
/**
 * Pages: whole lines of music stacked into the screen height, greedily, as Groove Studio's
 * PDF export does (exportPdf.js drawPages). A line is never split; a line taller than the
 * screen gets a page of its own.
 */

export interface Page {
  /** First and last line on the page (inclusive). */
  first: number;
  last: number;
}

/**
 * Pages for lines of the given heights (in px at the display width) in `available` px.
 * `rowsPerPage` fixed puts exactly that many lines on each page instead.
 */
export function paginate(
  heights: number[],
  available: number,
  rowsPerPage: number | 'auto' = 'auto',
): Page[] {
  const pages: Page[] = [];
  if (rowsPerPage !== 'auto') {
    const n = Math.max(1, Math.floor(rowsPerPage));
    for (let first = 0; first < heights.length; first += n) {
      pages.push({ first, last: Math.min(heights.length, first + n) - 1 });
    }
    return pages;
  }
  let y = 0;
  heights.forEach((h, i) => {
    const page = pages.at(-1);
    if (!page || (y + h > available && y > 0)) {
      pages.push({ first: i, last: i });
      y = h;
    } else {
      page.last = i;
      y += h;
    }
  });
  return pages;
}

/** The page a line is on (0 if there are no pages). */
export function pageOfLine(pages: Page[], line: number): number {
  const index = pages.findIndex((p) => line >= p.first && line <= p.last);
  return index < 0 ? 0 : index;
}

/** Line heights in px when each line is drawn `displayWidth` px wide. */
export function displayHeights(
  lines: { width: number; height: number }[],
  displayWidth: number,
): number[] {
  return lines.map((l) => (l.height * displayWidth) / l.width);
}

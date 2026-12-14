// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/studio/exportPdf.js @ 2791d00 (GPL v2, Groove Studio authors).
// Modified 2026-12-14 for Groove Mate: TypeScript; songs only (the written sheet, as Groove
// Studio prints a song); the file is downloaded, not shared; the footer says Groove Mate.
//
// A song as a printable A4 PDF. Pages are drawn on a canvas at print resolution: the title
// and an info line on the first page, the notation (abc2svg SVG, one image per line of music)
// with page breaks between lines, and a footer with the page number. Each canvas becomes one
// JPEG page (core/export/pdf.ts). The page layout is core/export/printPage.ts.

import { A4, imagePdf, pdfFileName, type PdfImage } from '../../core/export/pdf';
import type { Song } from '../../core/groove/song';
import { songSheetAbc } from '../../core/notation/abc';
import { loadAbc2svg, renderAbc } from '../../core/notation/abc2svg';
import {
  CONTENT_WIDTH,
  FOOTER_Y,
  MARGIN,
  PRINT_MEASURES_PER_LINE,
  PRINT_NOTATION_WIDTH,
  placeLines,
} from '../../core/export/printPage';

const DPI = 200;
const PX = DPI / 72; // canvas pixels per PDF point
const FONT = '-apple-system, "Helvetica Neue", "PingFang SC", "Hiragino Sans", Arial, sans-serif';

/** Each line's SVG as an image, with its height across the page's content width. */
function loadLines(svgs: string[]): Promise<{ image: HTMLImageElement; height: number }[]> {
  const serializer = new XMLSerializer();
  return Promise.all(
    svgs.map(async (markup) => {
      // Through the DOM, so the serialized SVG is a well-formed image (namespaces included).
      const holder = document.createElement('div');
      holder.innerHTML = markup;
      const svg = holder.querySelector('svg')!;
      const [, , vbWidth = 600, vbHeight = 100] = (svg.getAttribute('viewBox') ?? '')
        .split(/[\s,]+/)
        .map(Number);
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializer.serializeToString(svg))}`;
      await image.decode();
      return { image, height: (vbHeight / vbWidth) * CONTENT_WIDTH };
    }),
  );
}

function newPage(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(A4.width * PX);
  canvas.height = Math.round(A4.height * PX);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(PX, PX); // draw in points from here on
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, A4.width, A4.height);
  return { canvas, ctx };
}

/** Title and info line at the top of the first page; returns where notation starts. */
function drawHeading(ctx: CanvasRenderingContext2D, name: string, info: string): number {
  let y = MARGIN;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'top';
  ctx.font = `600 22px ${FONT}`;
  ctx.fillText(name, MARGIN, y, CONTENT_WIDTH);
  y += 30;
  ctx.fillStyle = '#555';
  ctx.font = `12px ${FONT}`;
  ctx.fillText(info, MARGIN, y, CONTENT_WIDTH);
  y += 22;
  ctx.fillStyle = '#ccc';
  ctx.fillRect(MARGIN, y, CONTENT_WIDTH, 0.75);
  return y + 18;
}

function drawFooter(ctx: CanvasRenderingContext2D, text: string) {
  ctx.fillStyle = '#888';
  ctx.font = `9px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, MARGIN, FOOTER_Y);
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('could not draw the PDF page'))),
      'image/jpeg',
      0.92,
    );
  });
}

export interface PdfDetails {
  name: string;
  /** The line under the title, e.g. "4/4 · ♩ = 96 · 11 bars (15 with repeats)". */
  info: string;
  date?: Date;
}

/** The PDF of a song's written sheet: four measures on every line, as Groove Studio prints. */
export async function songPdf(song: Song, { name, info, date = new Date() }: PdfDetails) {
  const Abc = await loadAbc2svg();
  const abc = songSheetAbc(song, {
    width: PRINT_NOTATION_WIDTH,
    perLine: PRINT_MEASURES_PER_LINE,
    continuous: true,
  });
  const lines = await loadLines(renderAbc(Abc, abc).lines);
  const pages = [newPage()];
  const top = drawHeading(pages[0]!.ctx, name, info);
  const places = placeLines(
    lines.map((l) => l.height),
    top,
  );
  lines.forEach(({ image, height }, i) => {
    const { page, y } = places[i]!;
    while (pages.length <= page) pages.push(newPage());
    pages[page]!.ctx.drawImage(image, MARGIN, y, CONTENT_WIDTH, height);
  });
  pages.forEach(({ ctx }, i) => {
    const pageNumber = pages.length > 1 ? ` · ${i + 1}/${pages.length}` : '';
    const title = i > 0 ? `${name} · ` : '';
    drawFooter(ctx, `${title}Groove Mate · ${date.toLocaleDateString()}${pageNumber}`);
  });
  const images: PdfImage[] = [];
  for (const { canvas } of pages) {
    const jpeg = new Uint8Array(await (await toJpeg(canvas)).arrayBuffer());
    images.push({ jpeg, widthPx: canvas.width, heightPx: canvas.height });
  }
  const bytes = imagePdf(images, { title: name, date });
  return new File([bytes as BlobPart], pdfFileName(name), { type: 'application/pdf' });
}

/** Save a file through the browser's downloads. */
export function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

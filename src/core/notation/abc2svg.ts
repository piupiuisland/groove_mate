// SPDX-License-Identifier: GPL-2.0-only
/**
 * A typed wrapper around abc2svg 1.3.2 (src/vendor/abc2svg-1.js, vendored verbatim from
 * Groove Studio). It renders ABC to one SVG per line of music and collects what the note map
 * needs: abc2svg's own model (every symbol's time and source position) and the box of every
 * drawn symbol, in the coordinates of the SVG line it is drawn in.
 *
 * abc2svg needs no DOM: rendering works in Node too (the tests use `loadAbc2svg` itself).
 */

/** abc2svg's symbol types, in its own order (the `anno_type` table it hands to get_abcmodel). */
export type AbcSymbolType =
  | 'bar'
  | 'clef'
  | 'custos'
  | 'format'
  | 'grace'
  | 'key'
  | 'meter'
  | 'Zrest'
  | 'note'
  | 'part'
  | 'rest'
  | 'yspace'
  | 'staves'
  | 'Break'
  | 'tempo'
  | 'tuplet'
  | 'block';

/** A drawn symbol's box, in the SVG (viewBox) coordinates of line `line`. */
export interface AbcBox {
  type: AbcSymbolType;
  /** Offsets of the symbol in the ABC source: the key that joins boxes to symbols. */
  istart: number;
  iend: number;
  x: number;
  y: number;
  w: number;
  h: number;
  line: number;
}

/** A symbol in abc2svg's model, in time order. */
export interface AbcSymbol {
  type: AbcSymbolType;
  istart: number;
  /** Time from the start of the tune, in abc2svg units (1536 per whole note). */
  time: number;
  dur: number;
  /** Index of its voice in `AbcRender.voices`. */
  voice: number;
  /** A bar symbol's bar type, such as "|", ":|" or "||". */
  bar?: string;
}

export interface AbcRender {
  /** One SVG document per line of music, in order. */
  lines: string[];
  boxes: AbcBox[];
  symbols: AbcSymbol[];
  /** Voice ids in model order (Stickings, Hands, Feet). */
  voices: string[];
  /** abc2svg's messages, such as "Line underfull". */
  errors: string[];
}

interface RawSymbol {
  type: number;
  istart?: number;
  time: number;
  dur?: number;
  v: number;
  bar_type?: string;
  ts_next?: RawSymbol;
}

/** What abc2svg calls back. */
export interface AbcUser {
  read_file(name: string): string;
  errmsg(message: string, line: number, column: number): void;
  img_out(svg: string): void;
  anno_start(type: AbcSymbolType, ...rest: unknown[]): void;
  anno_stop(
    type: AbcSymbolType,
    istart: number,
    iend: number,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void;
  get_abcmodel(first: RawSymbol, voices: { id: string }[], types: AbcSymbolType[]): void;
  page_format: boolean;
}

export interface AbcInstance {
  tosvg(name: string, source: string): void;
  /** Add raw SVG to the current output. */
  out_svg(svg: string): void;
  /** Internal x (from the left margin) to SVG x on the current line. */
  sx(x: number): number;
  /** Internal y (upwards) to SVG y (downwards) on the current line. */
  sy(y: number): number;
}

export type AbcConstructor = new (user: AbcUser) => AbcInstance;

/** Render ABC with abc2svg, the way Groove Studio sets it up (page_format on). */
export function renderAbc(Abc: AbcConstructor, source: string): AbcRender {
  const out: AbcRender = { lines: [], boxes: [], symbols: [], voices: [], errors: [] };
  let svg = '';
  const user: AbcUser = {
    read_file: () => '',
    errmsg: (message) => out.errors.push(message),
    img_out(chunk) {
      svg += chunk;
      if (chunk.startsWith('</svg>')) {
        out.lines.push(svg);
        svg = '';
      }
    },
    // Each bar line goes in <g class="bar">, which the ABC header's style draws bolder
    // (as Groove Studio's renderABCtoSVG).
    anno_start(type) {
      if (type === 'bar') abc.out_svg('<g class="bar">\n');
    },
    anno_stop(type, istart, iend, x, y, w, h) {
      if (type === 'bar') abc.out_svg('</g>\n');
      // As Groove Studio's highlight boxes: x from the left, y the top edge, both mapped
      // into the current line's SVG.
      out.boxes.push({
        type,
        istart,
        iend,
        x: abc.sx(x),
        y: abc.sy(y),
        w,
        h,
        line: out.lines.length,
      });
    },
    get_abcmodel(first, voices, types) {
      out.voices = voices.map((v) => v.id);
      for (let s: RawSymbol | undefined = first; s; s = s.ts_next) {
        if (s.istart === undefined) continue;
        const symbol: AbcSymbol = {
          type: types[s.type]!,
          istart: s.istart,
          time: s.time,
          dur: s.dur ?? 0,
          voice: s.v,
        };
        if (s.bar_type !== undefined) symbol.bar = s.bar_type;
        out.symbols.push(symbol);
      }
    },
    page_format: true,
  };
  const abc = new Abc(user);
  abc.tosvg('SOURCE', source);
  if (svg) out.lines.push(svg);
  // The boxes are in the coordinates of the line's scale group (abc2svg draws at 0.75 by
  // default): scale them into the SVG's own coordinates, those of its viewBox.
  const scales = out.lines.map(lineScale);
  for (const box of out.boxes) {
    const k = scales[box.line] ?? 1;
    box.x *= k;
    box.y *= k;
    box.w *= k;
    box.h *= k;
  }
  return out;
}

/** The scale abc2svg wraps a line's music in (`<g transform="scale(0.75)">`), or 1. */
export function lineScale(svg: string): number {
  const match = /<g transform="scale\(([\d.]+)\)">/.exec(svg);
  return match ? Number(match[1]) : 1;
}

let loading: Promise<AbcConstructor> | undefined;

/**
 * Load abc2svg once, on first use (it is 250 kB, so it gets its own chunk). It is a classic
 * script that defines a global `Abc` and a few loose globals; it runs here as one function
 * body in sloppy mode, which keeps them out of module scope just as a script tag would.
 */
export function loadAbc2svg(): Promise<AbcConstructor> {
  loading ??= import('../../vendor/abc2svg-1.js?raw').then(
    ({ default: code }) => new Function(`${code}\n;return Abc;`)() as AbcConstructor,
  );
  return loading;
}

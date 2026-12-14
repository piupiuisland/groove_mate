// SPDX-License-Identifier: GPL-2.0-only
// A seeded corpus of Groove Scribe queries, songs and backups for the golden tests:
// valid input, every lane character, and the malformed cases Groove Studio has to cope
// with (wrong lengths, missing or repeated lanes, odd meters, bad escapes…).

import { readFileSync, readdirSync } from 'node:fs';

/** mulberry32: small, fast, deterministic. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const chance = (p: number) => next() < p;
  return { next, int, pick, chance };
}
export type Rng = ReturnType<typeof rng>;

const METERS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '9/8', '12/8', '3/8', '4/2'] as const;
const ODD_METERS = ['x/4', '33/4', '4/5', '', '4', '0/4', '7/16'] as const;
const DIVS = [4, 8, 12, 16, 24, 32, 48] as const;
const LANES = ['H', 'S', 'K', 'T1', 'T2', 'T3', 'T4', 'C1', 'C2', 'Stickings'] as const;
const CHARS: Record<string, string> = {
  H: '-xXo+rbcmsnN',
  S: '-oOgfdxb',
  K: '-oxX',
  T1: '-ox',
  T2: '-o',
  T3: '-o',
  T4: '-ox',
  C1: '-x',
  C2: '-x',
  Stickings: '-RLBclrb',
};
const NOISE = 'qZ?9 ';

function laneValue(r: Rng, lane: string, steps: number, measures: number): string {
  const chars = CHARS[lane]!;
  const shape = r.int(10);
  // 0–5: exact; 6: one step short; 7: half length; 8: double length; 9: odd measure count
  const perBar =
    shape === 6 ? steps - 1 : shape === 7 ? steps / 2 : shape === 8 ? steps * 2 : steps;
  const bars = shape === 9 ? measures + 1 : measures;
  let out = '|';
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < perBar; i++) {
      out += r.chance(0.02) ? r.pick([...NOISE]) : r.chance(0.5) ? '-' : r.pick([...chars]);
    }
    out += '|';
  }
  if (r.chance(0.05)) out = out.replace(/\|/g, '%7C');
  if (r.chance(0.03)) out = out.replace(/-/, '(').replace(/-/, ')');
  return out;
}

/** One random query. `meter` and `div` force those values (for song blocks). */
export function randomQuery(
  r: Rng,
  opts: { meter?: string; div?: number; measures?: number } = {},
): string {
  const meter = opts.meter ?? (r.chance(0.9) ? r.pick(METERS) : r.pick(ODD_METERS));
  const div = opts.div ?? (r.chance(0.95) ? r.pick(DIVS) : r.pick(['q', '', '10']));
  const measures = opts.measures ?? (r.chance(0.9) ? 1 + r.int(3) : r.pick([0, 10, 11, -1, 'a']));
  const [top, bottom] = meter.split('/').map(Number);
  const steps =
    top && bottom && typeof div === 'number' ? Math.max(1, Math.round((div / bottom) * top)) : 8;
  const m = typeof measures === 'number' && measures > 0 ? Math.min(measures, 10) : 1;
  const params: string[] = [];
  if (r.chance(0.97)) params.push(`TimeSig=${meter}`);
  if (r.chance(0.97)) params.push(`Div=${div}`);
  if (r.chance(0.2)) params.push(`Title=${r.pick(['Rock%20beat', 'a+b', '%E2%99%A9', ''])}`);
  if (r.chance(0.7)) params.push(`Tempo=${r.pick([80, 96, 19, 401, 'x', 120])}`);
  if (r.chance(0.1)) params.push(`Swing=${r.pick([0, 30, 101, -5])}`);
  if (r.chance(0.9)) params.push(`Measures=${measures}`);
  if (r.chance(0.1)) params.push(`MetronomeFreq=${r.pick([4, 8, 16])}`);
  if (r.chance(0.05)) params.push(r.pick(['Debug=1', 'Mode=view', 'GDB_Author=1']));
  for (const lane of LANES) {
    const required = lane === 'H' || lane === 'S' || lane === 'K';
    if (r.chance(required ? 0.92 : 0.25)) {
      const name = r.chance(0.05) ? lane.toLowerCase() : lane;
      params.push(`${name}=${laneValue(r, lane, steps, m)}`);
      if (r.chance(0.03)) params.push(`${lane}=${laneValue(r, lane, steps, m)}`);
    }
  }
  if (r.chance(0.02)) params.push('H=%E0%A4%A'); // a malformed escape: parsing throws
  if (r.chance(0.02)) params.push('S=');
  const order = r.chance(0.1) ? params.sort(() => r.next() - 0.5) : params;
  return (r.chance(0.97) ? '?' : '') + order.join('&');
}

const root = new URL('../../', import.meta.url);

/** The block queries of every example song. */
export function exampleQueries(): string[] {
  return readdirSync(new URL('examples/', root))
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      const data = JSON.parse(readFileSync(new URL(`examples/${f}`, root), 'utf8')) as {
        grooves: { song: { parts: { blocks: { query: string }[] }[] } }[];
      };
      return data.grooves.flatMap((g) => g.song.parts.flatMap((p) => p.blocks.map((b) => b.query)));
    });
}

export function queryCorpus(count: number, seed = 1): string[] {
  const r = rng(seed);
  return [...exampleQueries(), ...Array.from({ length: count }, () => randomQuery(r))];
}

/** A random raw song (as it might appear in a file), mostly valid. */
export function randomSong(r: Rng, n: number): Record<string, unknown> {
  const meter = r.pick(['4/4', '3/4', '6/8', '12/8', '5/4', '2/4']);
  const [top, bottom] = meter.split('/').map(Number) as [number, number];
  const div = r.pick(bottom === 8 ? [8, 16] : [8, 16, 12, 4]);
  const parts = Array.from({ length: r.int(5) }, (_, p) => {
    const blocks = Array.from({ length: r.int(4) }, (_, b) => {
      const query = r.chance(0.85)
        ? randomQuery(r, { meter, div, measures: r.chance(0.9) ? 1 + r.int(2) : 3 })
        : randomQuery(r);
      const block: Record<string, unknown> = { query };
      if (r.chance(0.9)) block.id = r.chance(0.05) ? 'b-dup' : `b-${n}-${p}-${b}`;
      if (r.chance(0.02)) return r.pick([null, 7, { id: 'x' }, { query: 'TimeSig=4/4' }]);
      return block;
    });
    const part: Record<string, unknown> = {
      label: r.pick(['Intro', 'Verse', '', ' Chorus ', 'The "Bridge"', 'x'.repeat(50), 'Fill\n']),
      repeat: r.pick([1, 2, 3, 4, 8, 9, 0, 2.6, '3', null]),
      blocks: r.chance(0.95) ? blocks : 'none',
    };
    if (r.chance(0.9)) part.id = r.chance(0.05) ? 'p-dup' : `p-${n}-${p}`;
    return part;
  });
  return {
    version: 1,
    numBeats: r.chance(0.97) ? top : r.pick([0, 'x', 2.5]),
    noteValue: bottom,
    division: div,
    tempo: r.pick([80, 119.85, 300, 10, 0, '96', undefined]),
    metronome: r.pick([true, false, 'yes']),
    showTempo: r.pick([true, false, undefined]),
    parts,
  };
}

/** A query with exact-length H, S and K lanes (and sometimes a crash lane). */
export function cleanQuery(r: Rng, meter: string, div: number, measures: number): string {
  const [top, bottom] = meter.split('/').map(Number) as [number, number];
  const steps = (div / bottom) * top;
  const lane = (chars: string) =>
    '|' +
    Array.from({ length: measures }, () =>
      Array.from({ length: steps }, () => (r.chance(0.5) ? '-' : r.pick([...chars]))).join(''),
    ).join('|') +
    '|';
  let q = `?TimeSig=${meter}&Div=${div}&Measures=${measures}&H=${lane('xXo+r')}&S=${lane('oOg')}&K=${lane('o')}`;
  if (r.chance(0.2)) q += `&C1=${lane('x')}`;
  return q;
}

/**
 * A valid song as a file would hold it; with probability `defect` it gets one of the
 * small mistakes Groove Studio silently changes. Returns the song and the defect.
 */
export function cleanSong(
  r: Rng,
  n: number,
  defect = 0.5,
): { song: Record<string, unknown>; defect: string } {
  const meter = r.pick(['4/4', '3/4', '6/8', '12/8']);
  const div = meter.endsWith('/8') ? r.pick([8, 16]) : r.pick([8, 16, 12]);
  const parts = Array.from({ length: 1 + r.int(4) }, (_, p) => ({
    id: `p-${n}-${p}`,
    label: r.pick(['Intro', 'Verse', 'Chorus', '']),
    repeat: 1 + r.int(4),
    blocks: Array.from({ length: 1 + r.int(3) }, (_, b) => ({
      id: `b-${n}-${p}-${b}`,
      query: cleanQuery(r, meter, div, 1 + r.int(2)),
    })),
  }));
  const song: Record<string, unknown> = {
    version: 1,
    numBeats: Number(meter.split('/')[0]),
    noteValue: Number(meter.split('/')[1]),
    division: div,
    tempo: 40 + r.int(180),
    parts,
  };
  if (r.chance(0.5)) song.metronome = r.chance(0.5);
  if (r.chance(0.5)) song.showTempo = r.chance(0.5);
  if (!r.chance(defect)) return { song, defect: 'none' };
  const first = parts[0]!;
  const defects: [string, () => void][] = [
    ['metronome "yes"', () => (song.metronome = 'yes')],
    ['showTempo "no"', () => (song.showTempo = 'no')],
    ['tempo "96"', () => (song.tempo = '96')],
    ['tempo 119.85', () => (song.tempo = 119.85)],
    ['numBeats "4"', () => (song.numBeats = String(song.numBeats))],
    ['repeat "3"', () => ((first as Record<string, unknown>).repeat = '3')],
    ['repeat 9', () => (first.repeat = 9)],
    ['label 5', () => ((first as Record<string, unknown>).label = 5)],
    ['label with quotes', () => (first.label = 'The "A"')],
    ['extra song field', () => (song.artist = 'Someone')],
    ['extra part field', () => ((first as Record<string, unknown>).color = 'red')],
    ['extra block field', () => ((first.blocks[0] as Record<string, unknown>).bars = 2)],
    ['duplicate part id', () => parts.push({ ...structuredClone(first), id: first.id })],
    ['missing part id', () => delete (first as Partial<typeof first>).id],
    [
      'block with another grid',
      () => first.blocks.push({ id: 'b-x', query: cleanQuery(r, meter, div === 8 ? 16 : 8, 1) }),
    ],
  ];
  const [name, apply] = r.pick(defects);
  apply();
  return { song, defect: name };
}

/**
 * A query on a triplet grid (12, 24, 48) in 2/4 … 5/4 whose beat pairs are often
 * quarter-note triplets (docs/plans/tuplets.md, PR 2): notes, rests and accents on the
 * thirds of two beats, sometimes with a backbeat or a kick between them (which keeps the
 * beats as 8th-note triplets), sometimes sticking counts. Valid, exact-length lanes.
 */
export function quarterTripletQuery(r: Rng): string {
  const top = r.pick([2, 3, 4, 5]);
  const div = r.pick([12, 24, 48]);
  const perBeat = div / 4;
  const third = (2 * perBeat) / 3;
  const measures = 1 + r.int(3);
  const chars: Record<string, string> = { H: 'xXo+', S: 'oOg', K: 'o', T1: 'o', Stickings: 'RLc' };
  const lanes = Object.fromEntries(
    Object.keys(chars).map((k) => [k, Array.from({ length: measures * top * perBeat }, () => '-')]),
  );
  const put = (lane: string, at: number) => (lanes[lane]![at] = r.pick([...chars[lane]!]));
  for (let m = 0; m < measures; m++) {
    let beat = 0;
    while (beat < top) {
      const start = (m * top + beat) * perBeat;
      if (beat + 2 <= top && r.chance(0.6)) {
        for (let k = 0; k < 3; k++) {
          for (const [lane, p] of [
            ['H', 0.7],
            ['S', 0.2],
            ['K', 0.2],
            ['T1', 0.15],
            ['Stickings', 0.3],
          ] as const) {
            if (r.chance(p)) put(lane, start + k * third);
          }
        }
        if (r.chance(0.15)) put('S', start + perBeat); // a backbeat between the notes
        if (r.chance(0.15)) put('K', start + r.int(2 * perBeat));
        beat += 2;
      } else {
        for (let i = 0; i < perBeat; i++) {
          for (const lane of ['H', 'S', 'K']) if (r.chance(0.25)) put(lane, start + i);
        }
        beat += 1;
      }
    }
  }
  const lane = (k: string) => {
    const bars: string[] = [];
    for (let m = 0; m < measures; m++) {
      bars.push(lanes[k]!.slice(m * top * perBeat, (m + 1) * top * perBeat).join(''));
    }
    return `|${bars.join('|')}|`;
  };
  const optional = ['T1', 'Stickings'].filter(() => r.chance(0.5));
  return (
    `?TimeSig=${top}/4&Div=${div}&Tempo=90&Measures=${measures}` +
    ['H', 'S', 'K', ...optional].map((k) => `&${k}=${lane(k)}`).join('')
  );
}

/**
 * A groove where the kick alone often plays a quarter-note triplet over two beats while the
 * hands play plain beats (a rest, a quarter, 8ths, 16ths), 8th-note triplets or anything.
 * With the kick stems down, Groove Studio writes that triplet in the feet voice alone.
 */
export function kickTripletQuery(r: Rng): string {
  const top = r.pick([2, 3, 4, 5]);
  const div = r.pick([12, 24, 48]);
  const perBeat = div / 4;
  const third = (2 * perBeat) / 3;
  const measures = 1 + r.int(2);
  const chars: Record<string, string> = { H: 'xXo', S: 'oOg', K: 'oxX', Stickings: 'RL' };
  const lanes = Object.fromEntries(
    Object.keys(chars).map((k) => [k, Array.from({ length: measures * top * perBeat }, () => '-')]),
  );
  const put = (lane: string, at: number) => (lanes[lane]![at] = r.pick([...chars[lane]!]));
  const hands = (start: number) => {
    const steps = [perBeat, perBeat / 2, perBeat / 4, perBeat / 3].filter(Number.isInteger);
    const kind = r.int(steps.length + 2);
    if (kind === 0) return; // a rest
    if (kind === steps.length + 1) {
      for (let i = 0; i < perBeat; i++) if (r.chance(0.3)) put(r.pick(['H', 'S']), start + i);
      return;
    }
    const step = steps[kind - 1]!;
    for (let at = start; at < start + perBeat; at += step) {
      put(r.chance(0.8) ? 'H' : 'S', at);
      if (r.chance(0.2)) put('Stickings', at);
    }
  };
  for (let m = 0; m < measures; m++) {
    let beat = 0;
    while (beat < top) {
      const start = (m * top + beat) * perBeat;
      if (beat + 2 <= top && r.chance(0.7)) {
        put('K', start + 2 * third);
        if (r.chance(0.8)) put('K', start);
        if (r.chance(0.8)) put('K', start + third);
        if (r.chance(0.1)) put('K', start + 1 + r.int(2 * perBeat - 1)); // spoils it, sometimes
        hands(start);
        hands(start + perBeat);
        beat += 2;
      } else {
        if (r.chance(0.5)) put('K', start + r.int(perBeat));
        hands(start);
        beat += 1;
      }
    }
  }
  const lane = (k: string) => {
    const bars: string[] = [];
    for (let m = 0; m < measures; m++) {
      bars.push(lanes[k]!.slice(m * top * perBeat, (m + 1) * top * perBeat).join(''));
    }
    return `|${bars.join('|')}|`;
  };
  return (
    `?TimeSig=${top}/4&Div=${div}&Tempo=90&Measures=${measures}` +
    ['H', 'S', 'K', ...(r.chance(0.5) ? ['Stickings'] : [])].map((k) => `&${k}=${lane(k)}`).join('')
  );
}

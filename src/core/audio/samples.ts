// SPDX-License-Identifier: GPL-2.0-only
/**
 * The drum kit: Groove Studio's samples (public/samples, see CREDITS.md there), by MIDI note.
 * OGG first; if this browser can't decode OGG, the MP3 set (spike S4).
 */

export const SAMPLE_FILES: Readonly<Record<number, string>> = {
  21: 'Snare Ghost',
  22: 'Snare Accent',
  35: 'Kick',
  37: 'Snare Cross Stick',
  38: 'Snare Normal',
  42: 'Hi Hat Normal',
  43: 'Floor Tom',
  44: 'Hi Hat Foot',
  45: 'Mid Tom 2',
  46: 'Hi Hat Open',
  47: 'Mid Tom 1',
  48: 'Rack Tom',
  49: 'Crash',
  51: 'Ride',
  52: 'Stacker',
  53: 'Bell',
  55: 'Crash Right',
  57: 'Crash Left',
  76: 'metronome1Count',
  77: 'metronomeClick',
  // Groove Studio has no sound for a drag (it is silent there); its sample folder has one.
  103: 'Drag',
  104: 'Buzz',
  105: 'Cowbell',
  106: 'Rim',
  107: 'Snare Flam',
  108: 'Hi Hat Accent',
};

export type SampleFormat = 'ogg' | 'mp3';

export const sampleUrl = (base: string, format: SampleFormat, note: number): string =>
  `${base}samples/${format}/${encodeURIComponent(SAMPLE_FILES[note] ?? '')}.${format}`;

/** Every sample's bytes, fetched in parallel. */
async function fetchAll(base: string, format: SampleFormat): Promise<Map<number, ArrayBuffer>> {
  const entries = await Promise.all(
    Object.keys(SAMPLE_FILES).map(async (key) => {
      const note = Number(key);
      const response = await fetch(sampleUrl(base, format, note));
      if (!response.ok) throw new Error(`drum sample ${note}: HTTP ${response.status}`);
      return [note, await response.arrayBuffer()] as const;
    }),
  );
  return new Map(entries);
}

export interface SampleBank {
  format: SampleFormat;
  buffers: Map<number, AudioBuffer>;
}

/**
 * Load and decode the kit. Bytes can be fetched before there is an AudioContext
 * (`prefetch`), so pressing Play only waits for decoding.
 */
export class SampleLoader {
  private readonly base: string;
  private ogg: Promise<Map<number, ArrayBuffer>> | null = null;

  constructor(base: string) {
    this.base = base;
  }

  prefetch(): void {
    this.ogg ??= fetchAll(this.base, 'ogg');
    this.ogg.catch(() => {}); // reported by load()
  }

  async load(ctx: BaseAudioContext): Promise<SampleBank> {
    this.prefetch();
    try {
      return { format: 'ogg', buffers: await decodeAll(ctx, await this.ogg!) };
    } catch {
      return { format: 'mp3', buffers: await decodeAll(ctx, await fetchAll(this.base, 'mp3')) };
    }
  }
}

async function decodeAll(
  ctx: BaseAudioContext,
  bytes: Map<number, ArrayBuffer>,
): Promise<Map<number, AudioBuffer>> {
  const decoded = await Promise.all(
    // slice(0): decoding detaches the buffer, and a second try needs the bytes again.
    [...bytes].map(
      async ([note, data]) => [note, await ctx.decodeAudioData(data.slice(0))] as const,
    ),
  );
  return new Map(decoded);
}

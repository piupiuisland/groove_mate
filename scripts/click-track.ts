// SPDX-License-Identifier: GPL-2.0-only
/**
 * Write a click track for checking sync by ear (docs/real-device-checks.md): a mono 16-bit
 * WAV with a 1 kHz click on every beat, an accent on each bar's first, after a lead-in.
 *
 *   node scripts/click-track.ts [out.wav] [bpm] [leadSec] [seconds]
 *   default: click-97.3.wav 97.3 1.234 180 (the test track of PLAN Phase 2)
 */
import { writeFileSync } from 'node:fs';

const [out = 'click-97.3.wav', bpmArg = '97.3', leadArg = '1.234', secondsArg = '180'] =
  process.argv.slice(2);
const bpm = Number(bpmArg);
const lead = Number(leadArg);
const seconds = Number(secondsArg);
if (!(bpm > 0 && lead >= 0 && seconds > lead)) {
  console.error('usage: node scripts/click-track.ts [out.wav] [bpm] [leadSec] [seconds]');
  process.exit(1);
}

const rate = 44100;
const frames = Math.round(seconds * rate);
const wav = Buffer.alloc(44 + frames * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + frames * 2, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(frames * 2, 40);
const length = Math.round(0.03 * rate);
for (let k = 0; ; k++) {
  const start = Math.round((lead + (k * 60) / bpm) * rate);
  if (start + length >= frames) break;
  const pitch = k % 4 === 0 ? 1500 : 1000;
  for (let i = 0; i < length; i++) {
    const v = Math.sin((2 * Math.PI * pitch * i) / rate) * Math.exp(-i / (0.005 * rate)) * 0.8;
    wav.writeInt16LE(Math.round(v * 32767), 44 + 2 * (start + i));
  }
}
writeFileSync(out, wav);
console.log(`${out}: ${bpm} BPM, bar 1 at ${lead} s, ${seconds} s`);

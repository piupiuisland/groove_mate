// SPDX-License-Identifier: GPL-2.0-only
/** Shared steps of the e2e specs. */
import type { Page } from '@playwright/test';
import { expect } from './fixtures.ts';

/** A mono 16-bit WAV: a short click on every beat at `bpm`, the first at `leadSec`. */
export function clickTrack(seconds: number, bpm: number, leadSec = 0, rate = 44100): Buffer {
  const frames = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + frames * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  const beat = (60 / bpm) * rate;
  for (let start = leadSec * rate; start < frames; start += beat) {
    for (let i = 0; i < 400 && start + i < frames; i++) {
      const sample = Math.sin((2 * Math.PI * 1000 * i) / rate) * (1 - i / 400) * 0.8;
      wav.writeInt16LE(Math.round(sample * 32767), 44 + 2 * (Math.floor(start) + i));
    }
  }
  return wav;
}

export async function openExample(page: Page, name: string) {
  await page.goto('./');
  await page.getByTestId('import-file').setInputFiles(`examples/${name}.json`);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Import/ })
    .click();
  await page.locator('.card').getByRole('button', { name: 'Open' }).click();
  await expect(page.getByTestId('score-line').first()).toBeVisible();
}

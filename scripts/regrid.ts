// SPDX-License-Identifier: GPL-2.0-only
/**
 * Move the songs of a Song JSON (or Groove Studio backup) file to the 1/48 grid, so
 * triplets play and print exactly (docs/song-json-guide.md, "Triplets and mixed rhythms").
 * Rounded triplets snap to their exact places; anything the grid can't hold (32nd notes,
 * swing) is reported and nothing is written.
 *
 *   node scripts/regrid.ts song.json [out.json]      (default: song.48.json)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { regridQuery, regridSong, type SongLike } from '../src/core/groove/regrid.ts';
import { checkBackupText } from '../src/core/groove/validate.ts';

const [input, output = input?.replace(/(\.json)?$/, '.48.json')] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node scripts/regrid.ts song.json [out.json]');
  process.exit(2);
}

interface FileRecord {
  name?: string;
  kind?: string;
  song?: SongLike;
  query?: string;
}
const data = JSON.parse(readFileSync(input, 'utf8')) as { grooves?: FileRecord[] };
const records = data.grooves ?? [];
const problems: string[] = [];
let snapped = 0;
let changed = 0;
for (const record of records) {
  const name = record.name ?? 'Untitled';
  if (record.kind === 'song' && record.song) {
    if (record.song.division === 48) continue;
    const result = regridSong(record.song);
    problems.push(...result.problems.map((p) => `${name}: ${p}`));
    snapped += result.snapped;
    changed++;
  } else if (typeof record.query === 'string') {
    const result = regridQuery(record.query);
    if (result.query === null) problems.push(...result.problems.map((p) => `${name}: ${p}`));
    else if (result.query !== record.query) {
      record.query = result.query;
      snapped += result.snapped;
      changed++;
    }
  }
}
if (problems.length) {
  console.error(`Not converted; nothing written:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
const text = JSON.stringify(data, null, 2) + '\n';
const check = checkBackupText(text).flatMap((r) =>
  r.problems.map((p) => `${r.name}: ${p.severity} ${p.where}: ${p.message}`),
);
writeFileSync(output, text);
console.log(
  `${output}: ${changed} moved to the 1/48 grid, ${snapped} triplet${snapped === 1 ? '' : 's'} snapped to exact places`,
);
if (check.length) console.log(`The import check still reports:\n- ${check.join('\n- ')}`);

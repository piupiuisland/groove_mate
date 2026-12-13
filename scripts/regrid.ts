// SPDX-License-Identifier: GPL-2.0-only
/**
 * Move songs and grooves of a Song JSON (or Groove Studio backup) file to the 1/48 grid,
 * so triplets play and print exactly (docs/song-json-guide.md, "Triplets and mixed
 * rhythms"). Rounded triplets snap to their exact places.
 *
 *   node scripts/regrid.ts [--all] song.json [out.json]      (default: song.48.json)
 *
 * By default only the records with triplets rounded onto the 1/32 grid move; the others
 * are left as they are (on the 1/48 grid their lanes are three times longer to edit). With
 * --all, every record on a straight grid in x/4 moves, and those that can't (6/8, triplet
 * grids, real 32nd notes, swing) are left as they are, with the reason.
 *
 * A record with rounded triplets that can't move (a real 32nd note elsewhere, swing) is an
 * error. On any error, or if the import check finds one in the result, nothing is written
 * and the exit code is 1.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { regridQuery, regridSong, type SongLike } from '../src/core/groove/regrid.ts';
import { checkBackupText } from '../src/core/groove/validate.ts';

const args = process.argv.slice(2);
const all = args.includes('--all');
const [input, output = input?.replace(/(\.json)?$/i, '.48.json')] = args.filter(
  (a) => a !== '--all',
);
if (!input || !output) {
  console.error('usage: node scripts/regrid.ts [--all] song.json [out.json]');
  process.exit(2);
}

interface FileRecord {
  name?: string;
  kind?: string;
  song?: SongLike;
  query?: string;
}
const data = JSON.parse(readFileSync(input, 'utf8')) as { grooves?: FileRecord[] };
const errors: string[] = [];
const left: string[] = [];
let snapped = 0;
let moved = 0;

/** Apply one record's result: moved, left as it is, or an error. */
function settle(name: string, found: number, problems: string[], apply: () => void) {
  if (problems.length) {
    if (found) errors.push(...problems.map((p) => `${name}: ${p}`));
    else if (all) left.push(`${name}: ${problems[0]}`);
    return;
  }
  if (!found && !all) return;
  apply();
  snapped += found;
  moved++;
}

for (const record of data.grooves ?? []) {
  const name = record.name ?? 'Untitled';
  if (record.kind === 'song' && record.song) {
    if (record.song.division === 48) continue;
    const song = structuredClone(record.song);
    const result = regridSong(song);
    settle(name, result.snapped, result.problems, () => (record.song = song));
  } else if (typeof record.query === 'string') {
    const result = regridQuery(record.query);
    if (result.query === record.query) continue; // already on the 1/48 grid
    settle(name, result.snapped, result.problems, () => (record.query = result.query!));
  }
}
if (errors.length) {
  console.error(`Not converted; nothing written:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
const leftNote = left.length ? `\nLeft as they are:\n- ${left.join('\n- ')}` : '';
if (!moved) {
  console.log(
    `${input}: nothing to move${all ? '' : ' (no triplets rounded onto the 1/32 grid; --all moves every straight-grid record)'}; nothing written${leftNote}`,
  );
  process.exit(0);
}
const text = JSON.stringify(data, null, 2) + '\n';
const checked = checkBackupText(text).flatMap((r) =>
  r.problems.map((p) => ({ ...p, text: `${r.name}: ${p.severity} ${p.where}: ${p.message}` })),
);
if (checked.some((p) => p.severity === 'error')) {
  console.error(
    `The result doesn't pass the import check; nothing written:\n- ${checked.map((p) => p.text).join('\n- ')}`,
  );
  process.exit(1);
}
writeFileSync(output, text);
console.log(
  `${output}: ${moved} moved to the 1/48 grid, ${snapped} triplet${snapped === 1 ? '' : 's'} snapped to exact places${leftNote}`,
);
if (checked.length) {
  console.log(`The import check still warns:\n- ${checked.map((p) => p.text).join('\n- ')}`);
}

// SPDX-License-Identifier: GPL-2.0-only
// Import plans (Song JSON, links) and the projects they create.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ImportError,
  planFromFile,
  planFromLink,
  planFromSongJson,
  projectsFromPlan,
  summarize,
} from '../../src/core/bundle/import.ts';
import type { GrooveRecord } from '../../src/core/groove/library.ts';
import {
  canonicalJson,
  defaultPracticeSettings,
  newProject,
  scoreHash,
} from '../../src/core/storage/project.ts';

const example = (name: string) => readFileSync(`examples/${name}.json`, 'utf8');
const LINK =
  'https://www.mikeslessons.com/gscribe/?TimeSig=4/4&Div=8&Title=Rock%20beat&Measures=1&H=|xxxxxxxx|&S=|----o---|&K=|o---o---|';

describe('import plans', () => {
  it('reads a Song JSON with nothing to report', () => {
    const plan = planFromSongJson(example('song-structure'), 'song-structure.json', 7);
    expect(plan.origin).toBe('groove-studio-backup');
    expect(summarize(plan)).toEqual({ imported: 1, skipped: 0, errors: 0, warnings: 0 });
    expect(plan.items[0]!.record?.kind).toBe('song');
  });

  it('rejects what is not a Song JSON, with a message for people', () => {
    expect(() => planFromSongJson('{"grooves":[]}', 'x.json')).toThrow(ImportError);
    expect(() => planFromSongJson('nope', 'x.json')).toThrow(/not valid JSON/);
  });

  it('reads a pasted Groove Scribe link as a groove named after its title', () => {
    const plan = planFromLink(LINK, 9);
    expect(plan.origin).toBe('groove-scribe-link');
    expect(plan.items).toHaveLength(1);
    const record = plan.items[0]!.record!;
    expect(record.name).toBe('Rock beat');
    expect(record.query).toBe(LINK.slice(LINK.indexOf('?')));
    expect(record.createdAt).toBe(9);
    expect(plan.items[0]!.problems).toEqual([]);
  });

  it('reports what Groove Scribe would change in a pasted link', () => {
    const plan = planFromLink('?TimeSig=4/4&Div=8&H=|xxxxxxx|&S=|----o---|&K=|o---o---|');
    expect(plan.items[0]!.problems.map((p) => p.message)).toEqual([
      'H: 7 steps, expected 8; the last step plays as a rest',
    ]);
  });

  it('rejects text that is not a link', () => {
    expect(() => planFromLink('hello')).toThrow(ImportError);
    expect(() => planFromLink('?TimeSig=4/4&H=%E0%A4%A')).toThrow(/could not be read/);
  });

  it('reads a dropped file as a link or a Song JSON', () => {
    expect(planFromFile('groove.txt', `${LINK}\n`).origin).toBe('groove-scribe-link');
    expect(planFromFile('song.json', example('six-eight')).origin).toBe('groove-studio-backup');
  });
});

describe('projects', () => {
  it('creates one project per imported record, with default practice settings', async () => {
    const plan = planFromSongJson(example('teacher-arrangement'), 't.json', 11);
    const [project] = await projectsFromPlan(plan, 11);
    expect(project!.title).toBe(plan.items[0]!.record!.name);
    expect(project!.score).toMatchObject({ origin: 'groove-studio-backup', importedAt: 11 });
    expect(project!.score.record).toEqual(plan.items[0]!.record);
    expect(project!.score.scoreHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(project!.practice).toEqual(defaultPracticeSettings());
    expect(project!.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('hashes the music, not the ids or names', async () => {
    const record = planFromSongJson(example('song-structure'), 's.json').items[0]!.record!;
    const renamed: GrooveRecord = structuredClone(record);
    renamed.name = 'Another name';
    renamed.song!.parts.forEach((part, p) => {
      part.id = `new-${p}`;
      part.blocks.forEach((block, b) => (block.id = `new-${p}-${b}`));
    });
    expect(await scoreHash(renamed)).toBe(await scoreHash(record));
    const changed: GrooveRecord = structuredClone(record);
    changed.song!.tempo += 1;
    expect(await scoreHash(changed)).not.toBe(await scoreHash(record));
  });

  it('hashes a groove by its music: title and parameter order do not matter', async () => {
    const record = planFromLink(LINK).items[0]!.record!;
    const [base, query] = LINK.split('?') as [string, string];
    const params = query.split('&');
    const reordered: GrooveRecord = {
      ...record,
      query: `?${[...params].reverse().join('&').replace('Rock%20beat', 'Other')}`,
    };
    expect(base).toContain('gscribe');
    expect(await scoreHash(reordered)).toBe(await scoreHash(record));
    const louder: GrooveRecord = {
      ...record,
      query: record.query!.replace('S=|----o---|', 'S=|--o-o---|'),
    };
    expect(await scoreHash(louder)).not.toBe(await scoreHash(record));
  });

  it('writes canonical JSON: sorted keys, no whitespace', () => {
    expect(canonicalJson({ b: [1, { d: 1, c: 'x' }], a: null, u: undefined })).toBe(
      '{"a":null,"b":[1,{"c":"x","d":1}]}',
    );
  });

  it('names a project after its record', async () => {
    const record = planFromLink(LINK).items[0]!.record!;
    const project = await newProject(record, 'groove-scribe-link', 3, 'p1');
    expect(project).toMatchObject({ id: 'p1', title: 'Rock beat', createdAt: 3, updatedAt: 3 });
  });
});

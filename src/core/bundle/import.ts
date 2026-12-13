// SPDX-License-Identifier: GPL-2.0-only
/**
 * Import: a Song JSON file (a Groove Studio backup) or a pasted Groove Scribe link becomes an
 * import plan the user reviews (every problem by part and bar), then new projects.
 */
import {
  BackupError,
  createRecord,
  grooveQueryFromLink,
  type GrooveRecord,
} from '../groove/library.ts';
import { checkBackupText, checkQuery, type ImportProblem } from '../groove/validate.ts';
import { newProject, type Project, type ScoreOrigin } from '../storage/project.ts';

export interface ImportItem {
  /** The name as written in the file, for the report. */
  name: string;
  /** What gets imported, or null when it is skipped. */
  record: GrooveRecord | null;
  problems: ImportProblem[];
}

export interface ImportPlan {
  origin: ScoreOrigin;
  /** Where it came from, for the report: a file name or "a pasted link". */
  source: string;
  items: ImportItem[];
}

export class ImportError extends Error {}

/** Song JSON / Groove Studio backup text. Throws ImportError if it isn't one at all. */
export function planFromSongJson(text: string, source: string, now = Date.now()): ImportPlan {
  try {
    return { origin: 'groove-studio-backup', source, items: checkBackupText(text, now) };
  } catch (e) {
    if (e instanceof BackupError) throw new ImportError(e.message);
    throw e;
  }
}

/** A pasted Groove Scribe or Groove Studio link (or a bare "?TimeSig=…" query). */
export function planFromLink(text: string, now = Date.now()): ImportPlan {
  const query = grooveQueryFromLink(text);
  if (!query) {
    throw new ImportError(
      'This is not a Groove Scribe link: it needs a "?" followed by the groove (TimeSig=…, H=…, S=… or K=…).',
    );
  }
  let record: GrooveRecord;
  try {
    record = createRecord(query, { now });
  } catch {
    throw new ImportError('This Groove Scribe link could not be read (a broken %-escape).');
  }
  return {
    origin: 'groove-scribe-link',
    source: 'a pasted link',
    items: [{ name: record.name, record, problems: checkQuery(query, 'Groove', 1) }],
  };
}

/** Read a dropped or picked file: JSON is a Song JSON; a .txt or .url may hold a link. */
export function planFromFile(name: string, text: string, now = Date.now()): ImportPlan {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && grooveQueryFromLink(trimmed)) return planFromLink(trimmed, now);
  return planFromSongJson(text, name, now);
}

export interface PlanSummary {
  imported: number;
  skipped: number;
  errors: number;
  warnings: number;
}

export function summarize(plan: ImportPlan): PlanSummary {
  const problems = plan.items.flatMap((i) => i.problems);
  return {
    imported: plan.items.filter((i) => i.record).length,
    skipped: plan.items.filter((i) => !i.record).length,
    errors: problems.filter((p) => p.severity === 'error').length,
    warnings: problems.filter((p) => p.severity === 'warning').length,
  };
}

/** The projects a plan creates: one per record that is not skipped. */
export function projectsFromPlan(plan: ImportPlan, now = Date.now()): Promise<Project[]> {
  return Promise.all(
    plan.items.flatMap((item) => (item.record ? [newProject(item.record, plan.origin, now)] : [])),
  );
}

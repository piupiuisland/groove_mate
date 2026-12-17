// SPDX-License-Identifier: GPL-2.0-only
/** The window's title (PLAN Phase 5): the song open, so the Dock and the window list say which. */

import type { Project } from '../core/storage/project.ts';

export const APP_NAME = 'Groove Mate';

/** "Level 2" for a level of a song (Phase 6), else nothing. */
export const levelText = (project: Project | null | undefined): string | null =>
  project?.group ? `Level ${project.group.level}` : null;

/** "Back in Black · Groove Mate", or the app's name alone. */
export const windowTitle = (...parts: (string | null | undefined)[]): string =>
  [...parts.filter((p): p is string => !!p), APP_NAME].join(' · ');

/** Keep the window's title while the calling component is shown (call it in a component). */
export function useWindowTitle(parts: () => (string | null | undefined)[]): void {
  $effect(() => {
    document.title = windowTitle(...parts());
  });
  $effect(() => () => {
    document.title = APP_NAME;
  });
}

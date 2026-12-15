// SPDX-License-Identifier: GPL-2.0-only
/** Modifier keys by the names the keyboard in front of the user prints on them. */
const platform =
  typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent || '';

export const IS_MAC = /Mac|iPhone|iPad/.test(platform);

/** The Alt key: "Option" on a Mac. */
export const ALT = IS_MAC ? '⌥ Option' : 'Alt';
/** The key that splits the drum lane at a bar: ⌘ (or ⌥) on a Mac, Ctrl (or Alt) elsewhere. */
export const SPLIT = IS_MAC ? '⌘ Cmd' : 'Ctrl';

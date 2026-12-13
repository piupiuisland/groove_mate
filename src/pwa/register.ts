// SPDX-License-Identifier: GPL-2.0-only
/**
 * Service worker registration and the update flow (ARCHITECTURE.md §12).
 *
 * A new worker installs in the background and waits. The app shows "Update available" and only
 * switches when the user accepts AND reloading is allowed (never during playback or with unsaved
 * sync edits). Accepting sends SKIP_WAITING; each open tab then reloads once the new worker
 * controls it, but only if *that tab* allows it. A tab that doesn't keeps its banner, and its
 * Reload button reloads straight into the already-active new version.
 */
import { get, writable, type Readable } from 'svelte/store';

export type UpdateState = 'none' | 'available' | 'applying';

const state = writable<UpdateState>('none');
export const updateState: Readable<UpdateState> = state;

const allowed = writable(true);
/** Whether this tab may reload now. Reactive, so the banner updates when playback stops. */
export const reloadAllowed: Readable<boolean> = allowed;

/** Playback and sync editing set this to false while a reload would lose work (Phase 2+). */
export function setReloadAllowed(value: boolean): void {
  allowed.set(value);
}

export function canReloadNow(): boolean {
  return get(allowed);
}

let waitingWorker: ServiceWorker | null = null;
/** The new version already controls this tab, but the tab was busy when it took over. */
let activatedWhileBusy = false;
let reloading = false;

function reload(): void {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

function offer(worker: ServiceWorker | null): void {
  if (!worker) return;
  waitingWorker = worker;
  state.set('available');
}

/** A new worker took control of this tab (accepted here or in another tab). */
function onControllerChange(): void {
  // First install claims the page: nothing was offered, nothing to reload.
  if (waitingWorker === null) return;
  if (canReloadNow()) {
    reload();
  } else {
    activatedWhileBusy = true;
    state.set('available');
  }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;

  const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });

  // Only an *update* waits: on the very first install there is no controller yet.
  if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);

  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) offer(installing);
    });
  });

  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

  // Look for a new deploy when the window comes back, and hourly while open.
  const check = () => void registration.update().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, 60 * 60 * 1000);

  return registration;
}

/** The user pressed Reload. Returns false if there is no update or reloading isn't allowed now. */
export function applyUpdate(): boolean {
  if (!waitingWorker || !canReloadNow()) return false;
  if (activatedWhileBusy) {
    reload();
    return true;
  }
  state.set('applying');
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

/**
 * Ask the browser not to evict our data. Wired up in Phase 2, when the first recording is added;
 * installed apps are granted this more readily.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

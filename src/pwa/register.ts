// SPDX-License-Identifier: GPL-2.0-only
/**
 * Service worker registration and the update flow (ARCHITECTURE.md §12).
 *
 * A new worker installs in the background and waits. The app shows "Update available" and only
 * switches when the user accepts AND the reload guard allows it (never during playback or with
 * unsaved sync edits). Accepting sends SKIP_WAITING; the page reloads once the new worker controls it.
 */
import { writable, type Readable } from 'svelte/store';

export type UpdateState = 'none' | 'available' | 'applying';

const state = writable<UpdateState>('none');
export const updateState: Readable<UpdateState> = state;

/** Returns true when it is safe to reload. Playback/sync code replaces this in later phases. */
let reloadGuard: () => boolean = () => true;

export function setReloadGuard(guard: () => boolean): void {
  reloadGuard = guard;
}

export function canReloadNow(): boolean {
  return reloadGuard();
}

let waitingWorker: ServiceWorker | null = null;

function offer(worker: ServiceWorker | null): void {
  if (!worker) return;
  waitingWorker = worker;
  state.set('available');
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

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || waitingWorker === null) return;
    reloading = true;
    window.location.reload();
  });

  // Look for a new deploy when the window comes back, and hourly while open.
  const check = () => void registration.update().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, 60 * 60 * 1000);

  return registration;
}

/** Switch to the waiting worker. Returns false if the reload guard refuses. */
export function applyUpdate(): boolean {
  if (!waitingWorker || !canReloadNow()) return false;
  state.set('applying');
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

/**
 * Ask the browser not to evict our data. Called when the first recording is added (Phase 2);
 * installed apps are granted this more readily.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

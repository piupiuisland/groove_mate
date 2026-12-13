// SPDX-License-Identifier: GPL-2.0-only
/** The update flow of src/pwa/register.ts, with fake service worker objects (no browser). */
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Register = typeof import('../../src/pwa/register.ts');

class FakeWorker extends EventTarget {
  state = 'installed';
  postMessage = vi.fn();
}

let container: EventTarget & { controller: object | null; register: () => Promise<unknown> };
let registration: EventTarget & { waiting: FakeWorker | null; installing: FakeWorker | null };
let reload: ReturnType<typeof vi.fn>;

/** Fresh module state per test, with a tab that is already controlled by the old worker. */
async function load({ controlled = true, waiting = true } = {}): Promise<Register> {
  vi.resetModules();
  registration = Object.assign(new EventTarget(), {
    waiting: waiting ? new FakeWorker() : null,
    installing: null,
    update: vi.fn(async () => undefined),
  });
  container = Object.assign(new EventTarget(), {
    controller: controlled ? {} : null,
    register: vi.fn(async () => registration),
  });
  reload = vi.fn();
  vi.stubGlobal('navigator', { serviceWorker: container });
  vi.stubGlobal('window', { location: { reload } });
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  const module = await import('../../src/pwa/register.ts');
  await module.registerServiceWorker();
  return module;
}

const takeOver = () => container.dispatchEvent(new Event('controllerchange'));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('update flow', () => {
  it('offers a waiting worker only when the page is already controlled', async () => {
    expect(get((await load()).updateState)).toBe('available');
    expect(get((await load({ controlled: false })).updateState)).toBe('none');
  });

  it('applyUpdate sends SKIP_WAITING when reloading is allowed', async () => {
    const pwa = await load();
    expect(pwa.applyUpdate()).toBe(true);
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(get(pwa.updateState)).toBe('applying');
  });

  it('applyUpdate refuses, and sends nothing, while reloading is not allowed', async () => {
    const pwa = await load();
    pwa.setReloadAllowed(false);
    expect(pwa.applyUpdate()).toBe(false);
    expect(registration.waiting?.postMessage).not.toHaveBeenCalled();
    expect(get(pwa.updateState)).toBe('available');
  });

  it('applyUpdate returns false when there is no update', async () => {
    const pwa = await load({ waiting: false });
    expect(pwa.applyUpdate()).toBe(false);
  });

  it('reloads when the new worker takes over and this tab allows it', async () => {
    const pwa = await load();
    pwa.applyUpdate();
    takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
    takeOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a busy tab does not reload when another tab accepts the update', async () => {
    const pwa = await load();
    pwa.setReloadAllowed(false); // e.g. playing in this tab
    takeOver(); // the user accepted in another tab
    expect(reload).not.toHaveBeenCalled();
    expect(get(pwa.updateState)).toBe('available');

    // Playback stops; Reload now goes straight to the already-active version.
    pwa.setReloadAllowed(true);
    expect(pwa.applyUpdate()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(registration.waiting?.postMessage).not.toHaveBeenCalled();
  });

  it('the first install taking control does not reload', async () => {
    await load({ controlled: false, waiting: false });
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });
});

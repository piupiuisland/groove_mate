// SPDX-License-Identifier: GPL-2.0-only
/**
 * Keeps the screen on in Stage Mode (PLAN Phase 4): a Screen Wake Lock, asked for again when
 * the tab is shown again (the browser lets it go when the tab is hidden). Where the browser
 * has no Wake Lock, or refuses it (battery saver), Stage works without it.
 */
export class ScreenAwake {
  private lock: WakeLockSentinel | null = null;
  /** A request on its way: no second one meanwhile (its lock would never be let go). */
  private pending = false;
  private wanted = false;
  private readonly onVisible = () => {
    if (this.wanted && document.visibilityState === 'visible') void this.request();
  };

  /** True while the screen is held on (for the tests). */
  get held(): boolean {
    return !!this.lock && !this.lock.released;
  }

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    document.addEventListener('visibilitychange', this.onVisible);
    void this.request();
  }

  stop(): void {
    this.wanted = false;
    document.removeEventListener('visibilitychange', this.onVisible);
    const lock = this.lock;
    this.lock = null;
    void lock?.release().catch(() => {});
  }

  private async request(): Promise<void> {
    if (this.held || this.pending || !('wakeLock' in navigator)) return;
    this.pending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (this.wanted) this.lock = lock;
      else void lock.release();
    } catch {
      // Refused (hidden tab, battery saver): asked again when the tab is shown.
    } finally {
      this.pending = false;
    }
  }
}

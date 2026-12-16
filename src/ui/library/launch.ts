// SPDX-License-Identifier: GPL-2.0-only
/**
 * Files the operating system opens with the installed app (File Handling API, Chromium;
 * `file_handlers` in the manifest): a `.groovemate` file or a Song JSON, double-clicked. Other
 * browsers have the Import button.
 */

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}
interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

let pending: File[] = [];
let consumer: ((files: File[]) => void) | null = null;

/** Listen for files opened with the app (once, at start: the browser queues them until then). */
export function listenForLaunches(go: () => void): void {
  const queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue;
  queue?.setConsumer((params) => {
    if (!params.files.length) return;
    void Promise.all(params.files.map((handle) => handle.getFile())).then((files) => {
      go();
      if (consumer) consumer(files);
      else pending.push(...files);
    });
  });
}

/** The library takes opened files: those that came before it was shown, then each new one. */
export function takeLaunchedFiles(take: (files: File[]) => void): () => void {
  consumer = take;
  if (pending.length) {
    const files = pending;
    pending = [];
    take(files);
  }
  return () => {
    if (consumer === take) consumer = null;
  };
}

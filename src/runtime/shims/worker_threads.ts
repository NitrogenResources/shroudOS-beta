// Graceful no-op worker_threads shim: audio.js and saves.js automatically fall back
// to clean main-thread/IndexedDB paths when Worker throws or fails.

export class Worker {
  constructor(_filename: string | URL, _opts?: unknown) {
    throw new Error('worker_threads unavailable in browser build');
  }
}

export const parentPort = null;
export const workerData = null;

export default { Worker, parentPort, workerData };

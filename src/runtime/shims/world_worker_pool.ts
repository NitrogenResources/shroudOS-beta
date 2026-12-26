// Browser fallback for WorldWorkerPool: reports workers unavailable so DIRT/index.js
// uses its built-in synchronous chunk generation and meshing paths cleanly.

export class WorldWorkerPool {
  workerCount = 0;
  workers: unknown[] = [];

  isReady(): boolean {
    return false;
  }

  canMeshAsync(): boolean {
    return false;
  }

  syncProfile(): void {}
  syncAtlas(): void {}
  resetWorld(): void {}
  invalidateWorld(): void {}
  requestChunkGen(): boolean {
    return false;
  }
  requestChunkMesh(): boolean {
    return false;
  }
  shiftCompletedGen(): null {
    return null;
  }
  shiftCompletedMesh(): null {
    return null;
  }
  getPendingCount(): number {
    return 0;
  }
  dispose(): void {}
}

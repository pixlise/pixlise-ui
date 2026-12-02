export interface TransientCache {
  snapshotCacheKeys(): Set<string>;
  releaseCacheKeysNotIn(snapshot: Set<string>): void;
}

export class TransientCacheTracker {
  private _snapshots: Set<string>[] = [];

  constructor(private _caches: TransientCache[]) {
    this._snapshots = this._caches.map(cache => cache.snapshotCacheKeys());
  }

  release(): void {
    this._caches.forEach((cache, idx) => cache.releaseCacheKeysNotIn(this._snapshots[idx]));
    this._snapshots = [];
  }
}

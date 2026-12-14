import { api } from './api';
import type { GroundInfo } from './types';

/** The ground map, fetched once and shared by post maps, share pictures and stories. */
let cached: GroundInfo | null = null;
let pending: Promise<GroundInfo> | null = null;

export function getGround(): Promise<GroundInfo> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = api.ground().then((g) => (cached = g)).finally(() => { pending = null; });
  }
  return pending;
}

export function cachedGround(): GroundInfo | null {
  return cached;
}

/** After the ground editor saves: everyone in this app uses the new ground straight away. */
export function setCachedGround(g: GroundInfo): void {
  cached = g;
}

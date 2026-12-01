import { decodeWorldPack } from "@/game/world/pack";
import type { WorldSnapshot } from "@/types/world";

export interface LoadedWorldData {
  world: WorldSnapshot;
  bytes: number;
  parseMs: number;
}

let pending: Promise<LoadedWorldData> | null = null;

/** Shared world-data boundary: the game engine and interface both need the
 * same immutable snapshot, but neither should pay a second network/parse cost. */
export function loadWorldData(): Promise<LoadedWorldData> {
  if (pending) return pending;
  pending = fetch("/data/world.bin", { cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`world fetch failed: ${response.status}`);
      const bytes = await response.arrayBuffer();
      const parseStart = performance.now();
      const world = decodeWorldPack(bytes);
      return { world, bytes: bytes.byteLength, parseMs: performance.now() - parseStart };
    })
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
}

import { decodeWorldPack } from "@/game/world/pack";
import {
  reportWorldDataError,
  reportWorldDataFetchProgress,
  reportWorldDataFetching,
  reportWorldDataParsing,
  reportWorldDataReady,
} from "@/lib/world-loading";
import type { WorldSnapshot } from "@/types/world";

export interface LoadedWorldData {
  world: WorldSnapshot;
  bytes: number;
  parseMs: number;
  /** Immutable original pack bytes retained for worker-side deterministic
   * decode. This is construction plumbing only; loading-state semantics remain
   * keyed to the decoded byte count exposed in `bytes`. */
  packBytes: ArrayBuffer;
}

let pending: Promise<LoadedWorldData> | null = null;

/**
 * Reads the body in chunks so the loading state sees real decoded-byte counts.
 * The transport content-length is deliberately not treated as a total: the
 * production preview serves this pack gzip-encoded, while the stream exposes
 * decoded bytes.
 */
async function readBody(response: Response): Promise<ArrayBuffer> {
  if (!response.body) {
    const bytes = await response.arrayBuffer();
    reportWorldDataFetchProgress(bytes.byteLength);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    reportWorldDataFetchProgress(received);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

/** Shared world-data boundary: the game engine and interface both need the
 * same immutable snapshot, but neither should pay a second network/parse cost. */
export function loadWorldData(): Promise<LoadedWorldData> {
  if (pending) return pending;
  const loadStart = performance.now();
  reportWorldDataFetching();
  pending = fetch("/data/world.bin", { cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`world fetch failed: ${response.status}`);
      const bytes = await readBody(response);
      reportWorldDataParsing(bytes.byteLength);
      const parseStart = performance.now();
      const world = decodeWorldPack(bytes);
      const parseMs = performance.now() - parseStart;
      const loadMs = performance.now() - loadStart;
      reportWorldDataReady({
        bytesReceived: bytes.byteLength,
        parseMs,
        loadMs,
        buildings: world.buildings.length,
        landmarks: world.landmarks.length,
      });
      return { world, bytes: bytes.byteLength, parseMs, packBytes: bytes };
    })
    .catch((error) => {
      pending = null;
      reportWorldDataError(error);
      throw error;
    });
  return pending;
}

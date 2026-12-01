import { decodeWorldPack } from "@/game/world/pack";
import type { WorldSnapshot } from "@/types/world";

export interface LoadedWorldData {
  world: WorldSnapshot;
  bytes: number;
  parseMs: number;
}

let pending: Promise<LoadedWorldData> | null = null;

/**
 * Reads the body in chunks so `onProgress` sees real download fractions.
 * Falls back to one shot when the stream or the length is unavailable —
 * the bar then treats the fetch as a phase rather than a percentage.
 */
async function readBody(
  response: Response,
  onProgress?: (fraction: number) => void,
): Promise<ArrayBuffer> {
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body || !total || !onProgress) {
    const bytes = await response.arrayBuffer();
    onProgress?.(1);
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
    onProgress(Math.min(received / total, 1));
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
export function loadWorldData(
  onProgress?: (fraction: number) => void,
): Promise<LoadedWorldData> {
  if (pending) return pending;
  pending = fetch("/data/world.bin", { cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`world fetch failed: ${response.status}`);
      const bytes = await readBody(response, onProgress);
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

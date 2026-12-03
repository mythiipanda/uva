export const BOOT_MIN_MS = 1400;

const BOOT_START = 0.08;
const BOOT_FETCH_RANGE = 0.86;
const BOOT_FETCH_CAP = 0.94;

export interface BootProgressInput {
  elapsedMs: number;
  fetchFraction: number;
  worldReady: boolean;
}

export interface BootCompletionInput {
  elapsedMs: number;
  worldReady: boolean;
  worldError: boolean;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function bootTimeCap(elapsedMs: number): number {
  const t = clamp01(elapsedMs / BOOT_MIN_MS);
  return 1 - (1 - t) ** 3;
}

export function bootProgressAt({ elapsedMs, fetchFraction, worldReady }: BootProgressInput): number {
  const fetchTarget = Math.min(
    BOOT_FETCH_CAP,
    BOOT_START + clamp01(fetchFraction) * BOOT_FETCH_RANGE,
  );
  return Math.min(worldReady ? 1 : fetchTarget, bootTimeCap(Math.max(0, elapsedMs)));
}

export function bootCanComplete({ elapsedMs, worldReady, worldError }: BootCompletionInput): boolean {
  return worldReady && !worldError && elapsedMs >= BOOT_MIN_MS;
}

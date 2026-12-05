export const BOOT_MIN_MS = 1400;

export interface BootCompletionInput {
  elapsedMs: number;
  worldDataReady: boolean;
  worldError: boolean;
}

export function bootCanComplete({ elapsedMs, worldDataReady, worldError }: BootCompletionInput): boolean {
  return worldDataReady && !worldError && elapsedMs >= BOOT_MIN_MS;
}

/** Fetch fills the first stretch, the build/reveal beat carries the last. */
export const BOOT_STAGES = [
  { until: 0.72, label: "Surveying the Grounds" },
  { until: 0.97, label: "Raising the columns" },
  { until: Infinity, label: "Rolling the Lawn" },
] as const;

export function bootStageFor(progress: number): string {
  for (const stage of BOOT_STAGES) {
    if (progress < stage.until) return stage.label;
  }
  return BOOT_STAGES[BOOT_STAGES.length - 1]!.label;
}

/**
 * Fixed production QA poses. The colonnade coordinates are measured covered-
 * walkway center positions, not Lawn positions: east side Lawn-axis t=110.88
 * (midway between columns) looking down-axis; west side t=120.48 (midway
 * between columns) looking up-axis. Ground heights are passed explicitly so
 * the proof does not depend on post-teleport settling.
 */
export interface QaProductionPose {
  x: number;
  z: number;
  yaw: number;
  groundY?: number;
}

export const QA_PRODUCTION_POSES: ReadonlyArray<readonly [string, QaProductionPose | null]> = [
  ["01-firstscreen-user-default", null],
  ["02-close-east-colonnade-walking", { x: -14.422248551927431, z: 114.8286750504478, yaw: 2.7391849705685583, groundY: -0.13371820560887954 }],
  ["03-lawn-axis-portico-connector", { x: -45, z: 140, yaw: -0.311675 }],
  ["04-west-covered-colonnade-interior", { x: -76.67341227411771, z: 98.76586533144047, yaw: -0.40240768302123614, groundY: 0.36617067334279796 }],
];

export function frameDurationsFromAttributionSamples(samples: ReadonlyArray<{ durationMs?: unknown } | null | undefined>): number[] {
  return samples
    .map((sample) => sample?.durationMs)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
}

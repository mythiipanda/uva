import type { CirculationAssembly, WorldCirculation } from "@/types/world";

export interface CirculationRuntimeActivation {
  id: string;
  roadLineId: string;
  chainageStartMeters: number;
  chainageEndMeters: number;
  /** Optional finer curb-collision chainage step for activations whose sloping terrain otherwise produces capsule false positives. */
  collisionChainageStepMeters?: number;
  role: "legacy-v1-regression-control" | "first-measured-expansion" | "measured-runtime-expansion";
  note: string;
}

/**
 * Runtime activation is deliberately narrower than the compiled Phase A evidence payload.
 * Schema v2 carries admitted evidence intervals; this table is the production truth for
 * which of those intervals may become rendered/collidable construction. In particular,
 * Newcomb now activates its complete admitted 45-195 m assembly, Hospital Drive activates
 * its measured 0-115 m midblock, University Avenue activates the existing narrow 35-75 m
 * midblock plus the separate measured 35-175 m w19780202 midblock; w341713427 remains
 * inactive compiled evidence because no fresh intersection/vertical/context evidence hardens it.
 */
export const CIRCULATION_RUNTIME_ACTIVATIONS: readonly CirculationRuntimeActivation[] = Object.freeze([
  {
    id: "circ/w19779492/000045-000195",
    roadLineId: "w19779492",
    chainageStartMeters: 45,
    chainageEndMeters: 195,
    role: "measured-runtime-expansion",
    note: "Activates the complete schema-v2 Newcomb assembly; the proven 45-115 m control remains covered by the same measured construction while 115-195 m uses only admitted evidence stations.",
  },
  {
    id: "circ/w19779352/000000-000115",
    roadLineId: "w19779352",
    chainageStartMeters: 0,
    chainageEndMeters: 115,
    role: "measured-runtime-expansion",
    note: "Hospital Drive measured/high non-intersection midblock; right sidewalk uses measured widths while unsupported left sidewalk width is omitted rather than faked.",
  },
  {
    id: "circ/w19780202/000035-000175",
    roadLineId: "w19780202",
    chainageStartMeters: 35,
    chainageEndMeters: 175,
    collisionChainageStepMeters: 0.5,
    role: "measured-runtime-expansion",
    note: "University Avenue measured/high non-intersection midblock with continuous measured left and right sidewalk widths; no intersection continuation is invented.",
  },
  {
    id: "circ/w135994164/000045-000165",
    roadLineId: "w135994164",
    chainageStartMeters: 45,
    chainageEndMeters: 165,
    role: "first-measured-expansion",
    note: "First symmetric measured-runtime expansion: McCormick Road chainage 45-165 m with schema-supported crossing w609634824.",
  },
  {
    id: "circ/w259324940/000035-000075",
    roadLineId: "w259324940",
    chainageStartMeters: 35,
    chainageEndMeters: 75,
    role: "measured-runtime-expansion",
    note: "Deliberately narrow University Avenue midblock activation after Central-to-Corner hardscape integration; no crossings, intersection returns, lane markings, vertical profiles, or continuity beyond the admitted stations are invented.",
  },
]);

const CHAINAGE_EPSILON = 1e-6;

export function circulationRuntimeActivationForAssembly(assembly: CirculationAssembly): CirculationRuntimeActivation | null {
  for (const activation of CIRCULATION_RUNTIME_ACTIVATIONS) {
    if (activation.roadLineId !== assembly.roadLineId) continue;
    if (activation.chainageStartMeters < assembly.chainageStartMeters - CHAINAGE_EPSILON) continue;
    if (activation.chainageEndMeters > assembly.chainageEndMeters + CHAINAGE_EPSILON) continue;
    return activation;
  }
  return null;
}

export interface CirculationRejectedCorridorDiagnostic {
  id: string;
  scope: string;
  roadLineId?: string;
  chainageStartMeters?: number;
  chainageEndMeters?: number;
  reasons: string[];
  detail: string;
  sampleKeys?: string[];
  runtimeGeometry: "none-negative-evidence";
  runtimeCollision: "none-negative-evidence";
}

export function circulationRejectedCorridorDiagnostics(circulation: WorldCirculation | undefined): CirculationRejectedCorridorDiagnostic[] {
  return (circulation?.rejectedCorridors ?? []).map((corridor) => ({
    id: corridor.id,
    scope: corridor.scope,
    ...(corridor.roadLineId !== undefined ? { roadLineId: corridor.roadLineId } : {}),
    ...(corridor.chainageStartMeters !== undefined ? { chainageStartMeters: corridor.chainageStartMeters } : {}),
    ...(corridor.chainageEndMeters !== undefined ? { chainageEndMeters: corridor.chainageEndMeters } : {}),
    reasons: [...corridor.reasons],
    detail: corridor.detail,
    ...(corridor.sampleKeys !== undefined ? { sampleKeys: [...corridor.sampleKeys] } : {}),
    runtimeGeometry: "none-negative-evidence",
    runtimeCollision: "none-negative-evidence",
  }));
}

export function inactiveCirculationAssemblyDiagnostics(
  circulation: WorldCirculation | undefined,
  activeAssemblyIds: readonly string[],
): Array<Record<string, unknown>> {
  if (!circulation) return [];
  const active = new Set(activeAssemblyIds);
  return circulation.assemblies
    .filter((assembly) => !active.has(assembly.id))
    .map((assembly) => ({
      id: assembly.id,
      roadLineId: assembly.roadLineId,
      chainageStartMeters: assembly.chainageStartMeters,
      chainageEndMeters: assembly.chainageEndMeters,
      status: assembly.status,
      runtimeActivation: "inactive-compiled-evidence-only",
      runtimeGeometry: "none",
      runtimeCollision: "none",
      insufficientReasons: assembly.insufficientReasons ?? [],
    }));
}

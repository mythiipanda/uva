import type { CirculationAssembly, WorldCirculation } from "@/types/world";

export interface CirculationRuntimeActivation {
  id: string;
  roadLineId: string;
  chainageStartMeters: number;
  chainageEndMeters: number;
  role: "legacy-v1-regression-control" | "first-measured-expansion";
  note: string;
}

/**
 * Runtime activation is deliberately narrower than the compiled Phase A evidence payload.
 * Schema v2 carries admitted evidence intervals; this table is the production truth for
 * which of those intervals may become rendered/collidable construction. In particular,
 * Newcomb remains capped at the proven 45-115 m control and University Avenue is inactive.
 */
export const CIRCULATION_RUNTIME_ACTIVATIONS: readonly CirculationRuntimeActivation[] = Object.freeze([
  {
    id: "circ/w19779492/000045-000115",
    roadLineId: "w19779492",
    chainageStartMeters: 45,
    chainageEndMeters: 115,
    role: "legacy-v1-regression-control",
    note: "Preserves the proven production v1 Newcomb activation interval inside the wider schema-v2 admitted assembly; 115-195 m remains compiled but inactive.",
  },
  {
    id: "circ/w135994164/000045-000165",
    roadLineId: "w135994164",
    chainageStartMeters: 45,
    chainageEndMeters: 165,
    role: "first-measured-expansion",
    note: "First symmetric measured-runtime expansion: McCormick Road chainage 45-165 m with schema-supported crossing w609634824.",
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

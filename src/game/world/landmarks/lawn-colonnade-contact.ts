import * as THREE from "three";
import { colonnadeColumnPositions, colonnadeStripEdgesAt, LAWN_COLONNADE_COLUMN_SPACING_METERS, type ColonnadeColumnPosition, type LawnSection } from "../lawn-section";

/** Exact generated-column contact ownership for the dedicated colonnade floor
 * shader. The lattice slots are the same 12 m + n*1.92 m samples consumed by
 * rendering and collision; pavilion interruptions remain holes rather than
 * being reconstructed as an uninterrupted cosine/lattice pattern. */
export const LAWN_COLONNADE_CONTACT_MODEL = {
  latticeStartT: 12,
  latticeEndT: 198,
  spacingMeters: LAWN_COLONNADE_COLUMN_SPACING_METERS,
  tableWidth: 128,
  tableRows: 2,
  rearWallCap: 0.22,
  columnFootCap: 0.18,
  combinedCap: 0.30,
  rearWallInnerMeters: 0.12,
  rearWallOuterMeters: 0.70,
  rearWallPlateauEndMeters: 0.35,
  columnCoreMeters: 0.21,
  columnOuterMeters: 0.62,
  cameraFadeStartMeters: 45,
  cameraFadeEndMeters: 120,
} as const;

export type ColonnadeContactSide = -1 | 1;

export function colonnadeContactLatticeIndex(t: number): number {
  return Math.round((t - LAWN_COLONNADE_CONTACT_MODEL.latticeStartT) / LAWN_COLONNADE_CONTACT_MODEL.spacingMeters);
}

export function colonnadeContactLatticeT(index: number): number {
  return LAWN_COLONNADE_CONTACT_MODEL.latticeStartT + index * LAWN_COLONNADE_CONTACT_MODEL.spacingMeters;
}

function stripLateralMeters(section: LawnSection, side: ColonnadeContactSide, column: ColonnadeColumnPosition): number | null {
  const strip = section.colonnadeStrips[side];
  if (!strip) return null;
  const edges = colonnadeStripEdgesAt(strip, column.t);
  if (!edges) return null;
  const inward = side === 1 ? 1 : -1;
  return (column.l - edges.frontL) * inward;
}

/** Rows are west then east. Each texel is [presence, column-center lateral
 * meters in the exact paver local coordinate, exact lattice chainage, 0]. */
export function buildColonnadeContactTableData(section: LawnSection): Float32Array {
  const model = LAWN_COLONNADE_CONTACT_MODEL;
  const data = new Float32Array(model.tableWidth * model.tableRows * 4);
  for (const side of [-1, 1] as const) {
    const row = side === -1 ? 0 : 1;
    for (const column of colonnadeColumnPositions(section, side, model.latticeStartT, model.latticeEndT, model.spacingMeters)) {
      const index = colonnadeContactLatticeIndex(column.t);
      if (index < 0 || index >= model.tableWidth) continue;
      const latticeT = colonnadeContactLatticeT(index);
      // Only exact lattice-generated columns populate the table. The sampling
      // contract is exact arithmetic, but this tolerance protects the table if
      // a future endpoint is appended by centerline sampling.
      if (Math.abs(column.t - latticeT) > 1e-5) continue;
      const lateral = stripLateralMeters(section, side, column);
      if (lateral === null || !Number.isFinite(lateral)) continue;
      const offset = (row * model.tableWidth + index) * 4;
      data[offset] = 1;
      data[offset + 1] = lateral;
      data[offset + 2] = latticeT;
      data[offset + 3] = 0;
    }
  }
  return data;
}

export function createColonnadeContactTexture(section: LawnSection): THREE.DataTexture {
  const model = LAWN_COLONNADE_CONTACT_MODEL;
  const texture = new THREE.DataTexture(buildColonnadeContactTableData(section), model.tableWidth, model.tableRows, THREE.RGBAFormat, THREE.FloatType);
  texture.name = "lawn-colonnade-contact-ownership-r2";
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export interface ColonnadeContactColumnSample {
  t: number;
  lateralMeters: number;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const x = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return x * x * (3 - 2 * x);
}

/** Pure TypeScript twin of the restrained shader contact shape. It is used
 * only by tests/proof auditing; rendering reads the exact table in GLSL. */
export function colonnadeContactOcclusion(
  lateralMeters: number,
  chainageT: number,
  stripWidth: number,
  nearestColumn: ColonnadeContactColumnSample | null,
): { rearWall: number; columnFoot: number; combined: number } {
  const model = LAWN_COLONNADE_CONTACT_MODEL;
  const wallDistance = stripWidth - lateralMeters;
  const rearWall = model.rearWallCap
    * smoothstep(0.02, model.rearWallInnerMeters, wallDistance)
    * (1 - smoothstep(model.rearWallPlateauEndMeters, model.rearWallOuterMeters, wallDistance));
  let columnFoot = 0;
  if (nearestColumn) {
    const longitudinal = chainageT - nearestColumn.t;
    const lateral = lateralMeters - nearestColumn.lateralMeters;
    const radial = Math.hypot(longitudinal, lateral);
    columnFoot = model.columnFootCap * (1 - smoothstep(model.columnCoreMeters, model.columnOuterMeters, radial));
  }
  const combined = Math.min(model.combinedCap, rearWall + columnFoot);
  return { rearWall, columnFoot, combined };
}

export function nearestExactContactColumn(
  columns: readonly ColonnadeContactColumnSample[],
  chainageT: number,
): ColonnadeContactColumnSample | null {
  let best: ColonnadeContactColumnSample | null = null;
  let bestDistance = Infinity;
  for (const column of columns) {
    const distance = Math.abs(column.t - chainageT);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = column;
    }
  }
  return best;
}

export function exactContactColumns(section: LawnSection, side: ColonnadeContactSide): ColonnadeContactColumnSample[] {
  const model = LAWN_COLONNADE_CONTACT_MODEL;
  return colonnadeColumnPositions(section, side, model.latticeStartT, model.latticeEndT, model.spacingMeters)
    .flatMap((column) => {
      const lateralMeters = stripLateralMeters(section, side, column);
      return lateralMeters === null ? [] : [{ t: column.t, lateralMeters }];
    });
}

import type { Vec2 } from "@/types/world";

export const MEASURED_SWITCHBACK_TARGET_RISER = 0.17;
export const MEASURED_SWITCHBACK_MIN_RISER = 0.14;
export const MEASURED_SWITCHBACK_MAX_RISER = 0.19;
export const MEASURED_SWITCHBACK_ABSOLUTE_MAX_RISER = 0.21;
export const MEASURED_SWITCHBACK_MIN_MULTI_RISER_GOING = 0.33;

export type MeasuredStairSupportKind = "flight-tread" | "terrace-link" | "level-terrace-link" | "switchback-landing";

export interface MeasuredStairSupportCell {
  id: string;
  index: number;
  kind: MeasuredStairSupportKind;
  points: Vec2[];
  centerX: number;
  centerZ: number;
  stationStart: number;
  stationEnd: number;
  topY: number;
  segmentIndex?: number | undefined;
  flightPieceIndex?: number | undefined;
  sourceVertexIndex?: number | undefined;
  widthDerivedDepthMeters?: number | undefined;
  evidence: "measured-xy-derived-landing-inferred-dimensions" | "measured-xy-derived-flight-partition";
  designedVerticalOverlap: false;
}

export interface MeasuredStairLanding {
  index: number;
  vertexIndex: number;
  points: Vec2[];
  topY: number;
  widthDerivedDepthMeters: number;
  evidence: "measured-xy-derived-landing-inferred-dimensions";
}

export interface MeasuredStairFlight {
  segmentIndex: number;
  points: Vec2[];
  trimmedLengthMeters: number;
  riserCount: number;
  goingMeters: number | null;
  startY: number;
  endY: number;
  tangentX: number;
  tangentZ: number;
}

export interface MeasuredStairRiser {
  id: string;
  index: number;
  edgeStart: Vec2;
  edgeEnd: Vec2;
  station: number;
  lowerY: number;
  upperY: number;
  downhillX: number;
  downhillZ: number;
}

export interface MeasuredStairClearanceStop {
  stationStart: number;
  stationEnd: number;
  topY: number;
  cellIndex: number;
}

export interface MeasuredStairPartition {
  supportCells: MeasuredStairSupportCell[];
  landings: MeasuredStairLanding[];
  flights: MeasuredStairFlight[];
  risers: MeasuredStairRiser[];
  riserCounts: number[];
  totalRisers: number;
  riserHeightMeters: number;
  clearanceStops: MeasuredStairClearanceStop[];
  profileConfidence: "measured-monotonic-terrain-inferred" | "derived-uncertain-terrain";
  warnings: string[];
}

export interface MeasuredStairPartitionInput {
  points: readonly Vec2[];
  width: number;
  startY: number;
  endY: number;
  vertexElevations?: readonly number[] | undefined;
  maxRisers?: number | undefined;
  preferredTotalRisers?: number | undefined;
}

interface HalfPlane {
  a: number;
  b: number;
  c: number;
}

function cross(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

export function polygonAreaXY(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function centroid(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const point of points) {
    x += point[0];
    z += point[1];
  }
  return [x / points.length, z / points.length];
}

function ensurePositiveWinding(points: Vec2[]): Vec2[] {
  return polygonAreaXY(points) < 0 ? [...points].reverse() : points;
}

function cleanConvexPoints(points: readonly Vec2[]): Vec2[] {
  const cleaned: Vec2[] = [];
  for (const point of points) {
    const last = cleaned[cleaned.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-9) cleaned.push([point[0], point[1]]);
  }
  if (cleaned.length > 1) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-9) cleaned.pop();
  }
  // Clipped analytic boundaries often produce a numerically redundant collinear
  // point. Remove only machine-epsilon collinearity; measured skew is preserved.
  for (let pass = 0; pass < 2; pass += 1) {
    if (cleaned.length <= 3) break;
    for (let index = 0; index < cleaned.length; index += 1) {
      const previous = cleaned[(index + cleaned.length - 1) % cleaned.length]!;
      const point = cleaned[index]!;
      const next = cleaned[(index + 1) % cleaned.length]!;
      const ax = point[0] - previous[0];
      const az = point[1] - previous[1];
      const bx = next[0] - point[0];
      const bz = next[1] - point[1];
      if (Math.abs(cross(ax, az, bx, bz)) <= 1e-10) {
        cleaned.splice(index, 1);
        break;
      }
    }
  }
  return cleaned;
}

function clipConvexPolygon(points: readonly Vec2[], plane: HalfPlane): Vec2[] {
  if (points.length === 0) return [];
  const value = (point: Vec2): number => plane.a * point[0] + plane.b * point[1] + plane.c;
  const output: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const va = value(a);
    const vb = value(b);
    const insideA = va >= -1e-10;
    const insideB = vb >= -1e-10;
    if (insideA) output.push([a[0], a[1]]);
    if (insideA !== insideB) {
      const denominator = va - vb;
      if (Math.abs(denominator) > 1e-12) {
        const t = va / denominator;
        output.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  return ensurePositiveWinding(cleanConvexPoints(output));
}

function stationPlane(aPoint: Vec2, tx: number, tz: number, station: number, keepAfter: boolean): HalfPlane {
  const base = tx * aPoint[0] + tz * aPoint[1];
  return keepAfter
    ? { a: tx, b: tz, c: -(base + station) }
    : { a: -tx, b: -tz, c: base + station };
}

function interpolationCoordinates(point: Vec2, origin: Vec2, ux: number, uz: number, vx: number, vz: number): { alpha: number; beta: number } {
  const dx = point[0] - origin[0];
  const dz = point[1] - origin[1];
  const determinant = cross(ux, uz, vx, vz);
  return {
    alpha: cross(dx, dz, vx, vz) / determinant,
    beta: cross(ux, uz, dx, dz) / determinant,
  };
}

function coordinatePlane(
  origin: Vec2,
  ux: number,
  uz: number,
  vx: number,
  vz: number,
  coordinate: "alpha" | "beta",
  threshold: number,
  keepGreater: boolean,
): HalfPlane {
  const determinant = cross(ux, uz, vx, vz);
  // alpha = cross(P-origin,v)/det; beta = cross(u,P-origin)/det.
  const a = coordinate === "alpha" ? vz / determinant : -uz / determinant;
  const b = coordinate === "alpha" ? -vx / determinant : ux / determinant;
  const c0 = -(a * origin[0] + b * origin[1]);
  return keepGreater
    ? { a, b, c: c0 - threshold }
    : { a: -a, b: -b, c: -c0 + threshold };
}

function sortConvex(points: Vec2[]): Vec2[] {
  const [cx, cz] = centroid(points);
  const sorted = [...points].sort((a, b) => Math.atan2(a[1] - cz, a[0] - cx) - Math.atan2(b[1] - cz, b[0] - cx));
  return ensurePositiveWinding(sorted);
}

function validConvexQuad(points: readonly Vec2[]): boolean {
  if (points.length !== 4 || polygonAreaXY(points) <= 1e-7) return false;
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index + points.length - 1) % points.length]!;
    const point = points[index]!;
    const next = points[(index + 1) % points.length]!;
    const ax = point[0] - previous[0];
    const az = point[1] - previous[1];
    const bx = next[0] - point[0];
    const bz = next[1] - point[1];
    if (cross(ax, az, bx, bz) <= 1e-10) return false;
  }
  return true;
}

function candidateRiserCounts(length: number): number[] {
  const counts = [0, 1];
  const maximum = Math.max(1, Math.floor(length / MEASURED_SWITCHBACK_MIN_MULTI_RISER_GOING) + 1);
  for (let count = 2; count <= maximum; count += 1) counts.push(count);
  return counts;
}

function interpolateStation(cumulative: readonly number[], segmentIndex: number, localStation: number): number {
  return (cumulative[segmentIndex] ?? 0) + localStation;
}

function allocateRisers(
  lengths: readonly number[],
  startY: number,
  endY: number,
  vertexElevations: readonly number[] | undefined,
  maxRisers: number,
  preferredTotalRisers: number | undefined,
): { counts: number[]; totalRisers: number; profileConfidence: MeasuredStairPartition["profileConfidence"]; warnings: string[] } | null {
  const signedRise = endY - startY;
  const totalRise = Math.abs(signedRise);
  if (totalRise < 1e-7) {
    return { counts: lengths.map(() => 0), totalRisers: 0, profileConfidence: "measured-monotonic-terrain-inferred", warnings: ["level-endpoints"] };
  }
  const minimumCount = Math.max(1, Math.ceil(totalRise / MEASURED_SWITCHBACK_MAX_RISER - 1e-9));
  const maximumCount = Math.max(minimumCount, Math.min(maxRisers, Math.floor(totalRise / MEASURED_SWITCHBACK_MIN_RISER + 1e-9)));
  if (minimumCount > maximumCount || totalRise / minimumCount > MEASURED_SWITCHBACK_ABSOLUTE_MAX_RISER + 1e-9) return null;

  const intermediateDeltas: number[] = [];
  if (vertexElevations && vertexElevations.length === lengths.length + 1) {
    for (let index = 0; index < vertexElevations.length - 1; index += 1) {
      intermediateDeltas.push(vertexElevations[index + 1]! - vertexElevations[index]!);
    }
  }
  const endpointSign = Math.sign(signedRise);
  // Small lidar noise/local terrace artifacts (such as New Cabell's 92 mm
  // reverse wobble) must not discard otherwise coherent monotonic vertex
  // evidence. The service-yard way is different: its 528 mm reverse oscillation
  // is larger than the net endpoint rise and is therefore explicitly uncertain.
  const contradictory = intermediateDeltas.some((delta) => Math.abs(delta) > 0.15 && Math.sign(delta) === -endpointSign);
  const profileConfidence: MeasuredStairPartition["profileConfidence"] = contradictory ? "derived-uncertain-terrain" : "measured-monotonic-terrain-inferred";
  const warnings = contradictory ? ["intermediate-terrain-nonmonotonic-endpoint-monotonic-profile-used"] : [];
  const useVertexControls = !contradictory && vertexElevations !== undefined && vertexElevations.length === lengths.length + 1;
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  const possible = lengths.map((length) => candidateRiserCounts(length));

  let best: { cost: number; totalRisers: number; counts: number[]; riser: number } | null = null;
  // The bounded program considers only the nearest human-scale total-riser
  // candidates. Wider candidates may technically satisfy the riser range, but
  // allowing them lets noisy one-metre terrain choose a different stair rhythm
  // for every way instead of the intended deterministic 170 mm construction.
  const targetCount = Math.max(minimumCount, Math.min(maximumCount, Math.round(totalRise / MEASURED_SWITCHBACK_TARGET_RISER)));
  const preferredCount = preferredTotalRisers !== undefined ? Math.max(minimumCount, Math.min(maximumCount, Math.round(preferredTotalRisers))) : undefined;
  const candidateCounts: number[] = [];
  if (preferredCount !== undefined) candidateCounts.push(preferredCount);
  else for (let count = Math.max(minimumCount, targetCount - 1); count <= Math.min(maximumCount, targetCount + 1); count += 1) candidateCounts.push(count);
  for (const totalRisers of candidateCounts) {
    const riser = totalRise / totalRisers;
    if (riser < MEASURED_SWITCHBACK_MIN_RISER - 1e-9 || riser > MEASURED_SWITCHBACK_MAX_RISER + 1e-9) continue;
    type State = { cost: number; counts: number[]; lengthScore: number };
    let states: State[] = [{ cost: 0, counts: [], lengthScore: 0 }];
    for (let segmentIndex = 0; segmentIndex < lengths.length; segmentIndex += 1) {
      const nextStates: State[] = [];
      for (const state of states) {
        const usedBefore = state.counts.reduce((sum, count) => sum + count, 0);
        for (const count of possible[segmentIndex]!) {
          const usedAfter = usedBefore + count;
          if (usedAfter > totalRisers) continue;
          const remainingSegments = lengths.length - segmentIndex - 1;
          if (remainingSegments === 0 && usedAfter !== totalRisers) continue;
          let cost = state.cost;
          if (useVertexControls && segmentIndex < lengths.length - 1) {
            const control = vertexElevations[segmentIndex + 1]!;
            const modelY = startY + signedRise * (usedAfter / totalRisers);
            const mismatch = modelY - control;
            cost += mismatch * mismatch * 18;
          } else if (!useVertexControls && segmentIndex < lengths.length - 1) {
            // Vertically uncertain terrain must not be monumentalized: absent a
            // reliable monotonic control, spread shallow risers approximately in
            // proportion to the measured strip lengths rather than concentrating
            // them into invented large steps.
            const proportional = totalRisers * lengths.slice(0, segmentIndex + 1).reduce((sum, length) => sum + length, 0) / Math.max(1e-7, totalLength);
            cost += (usedAfter - proportional) * (usedAfter - proportional) * 0.006;
          }
          // A lone riser in a very short interior link is usually chainage
          // noise/fragmentation rather than credible construction. Keep the
          // penalty bounded so strong vertex evidence can still override it;
          // endpoint links remain valid ground-contact terrace transitions.
          if (count === 1 && segmentIndex > 0 && segmentIndex < lengths.length - 1 && lengths[segmentIndex]! < 0.75) cost += 0.05 / Math.max(0.15, lengths[segmentIndex]!);
          if (count >= 2) {
            const going = lengths[segmentIndex]! / (count - 1);
            if (going < MEASURED_SWITCHBACK_MIN_MULTI_RISER_GOING - 1e-9) continue;
            const shallowGoing = Math.max(0, going - 0.42);
            cost += shallowGoing * shallowGoing * 0.22 + Math.max(0, going - 0.72) * 0.0015;
            cost += Math.max(0, 0.38 - going) * 0.001;
          }
          const proportionalCount = totalRisers * lengths[segmentIndex]! / Math.max(1e-7, totalLength);
          cost += (count - proportionalCount) * (count - proportionalCount) * 0.000018;
          // Tiny deterministic tie-break from the design brief: when terrain
          // controls are otherwise close, longer constructed flights rather
          // than short terrace links carry more of the rise. The coefficient is
          // far below reliable vertex-control mismatch costs and cannot override
          // clear evidence such as Engineering's level first connector.
          nextStates.push({ cost, counts: [...state.counts, count], lengthScore: state.lengthScore + (lengths[segmentIndex]! >= 2 ? count * lengths[segmentIndex]! : 0) });
        }
      }
      // The segment count is small and every count list is bounded by the going
      // constraint. Deterministically sort so exact ties cannot depend on map order.
      states = nextStates.sort((a, b) => a.cost - b.cost || a.counts.join(",").localeCompare(b.counts.join(","))).slice(0, 4096);
    }
    const lowestCost = states[0]?.cost ?? Infinity;
    // Near-tie resolution is explicit rather than a large hidden weighting:
    // within one centimetre-squared of equivalent terrain fit, choose the
    // allocation that puts more rise on physically long flights.
    const candidate = states
      .filter((state) => state.cost <= lowestCost + 0.005)
      .sort((a, b) => b.lengthScore - a.lengthScore || a.cost - b.cost || a.counts.join(",").localeCompare(b.counts.join(",")))[0];
    if (!candidate) continue;
    const cost = candidate.cost + (riser - MEASURED_SWITCHBACK_TARGET_RISER) * (riser - MEASURED_SWITCHBACK_TARGET_RISER) * 0.08;
    if (!best || cost < best.cost - 1e-12 || (Math.abs(cost - best.cost) <= 1e-12 && totalRisers < best.totalRisers)) {
      best = { cost, totalRisers, counts: candidate.counts, riser };
    }
  }
  if (!best) return null;
  return { counts: best.counts, totalRisers: best.totalRisers, profileConfidence, warnings };
}

function pointDistance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function sharedEdge(aPoints: readonly Vec2[], bPoints: readonly Vec2[]): { start: Vec2; end: Vec2; error: number } | null {
  let best: { start: Vec2; end: Vec2; error: number } | null = null;
  for (let ai = 0; ai < aPoints.length; ai += 1) {
    const aa = aPoints[ai]!;
    const ab = aPoints[(ai + 1) % aPoints.length]!;
    for (let bi = 0; bi < bPoints.length; bi += 1) {
      const ba = bPoints[bi]!;
      const bb = bPoints[(bi + 1) % bPoints.length]!;
      for (const reversed of [false, true] as const) {
        const b0 = reversed ? bb : ba;
        const b1 = reversed ? ba : bb;
        const error = Math.max(pointDistance(aa, b0), pointDistance(ab, b1));
        if (!best || error < best.error) best = { start: [(aa[0] + b0[0]) / 2, (aa[1] + b0[1]) / 2], end: [(ab[0] + b1[0]) / 2, (ab[1] + b1[1]) / 2], error };
      }
    }
  }
  return best && best.error < 0.0001 ? best : null;
}

export function compileMeasuredStairPartition(input: MeasuredStairPartitionInput): MeasuredStairPartition | "invalid-switchback-angle" | "invalid-switchback-trim" | "invalid-riser-allocation" {
  const points: Vec2[] = [];
  for (const point of input.points) {
    const last = points[points.length - 1];
    if (!last || pointDistance(point, last) > 1e-7) points.push([point[0], point[1]]);
  }
  if (points.length < 3 || input.width < 0.55 || !Number.isFinite(input.width)) return "invalid-switchback-trim";
  const cumulative = [0];
  const lengths: number[] = [];
  const tangents: Array<{ x: number; z: number }> = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-7) return "invalid-switchback-trim";
    lengths.push(length);
    cumulative.push(cumulative[index]! + length);
    tangents.push({ x: (b[0] - a[0]) / length, z: (b[1] - a[1]) / length });
  }

  const landingsByVertex = new Map<number, { q: number; points: Vec2[]; widthDerivedDepth: number }>();
  for (let vertexIndex = 1; vertexIndex < points.length - 1; vertexIndex += 1) {
    const u = tangents[vertexIndex - 1]!;
    const v = tangents[vertexIndex]!;
    const determinant = cross(u.x, u.z, v.x, v.z);
    const sinTheta = Math.abs(determinant);
    if (sinTheta < 0.5) return "invalid-switchback-angle";
    const q = input.width / (2 * sinTheta);
    const origin = points[vertexIndex]!;
    const corners: Vec2[] = [];
    for (const alpha of [-q, q]) {
      for (const beta of [-q, q]) {
        corners.push([origin[0] + alpha * u.x + beta * v.x, origin[1] + alpha * u.z + beta * v.z]);
      }
    }
    landingsByVertex.set(vertexIndex, { q, points: sortConvex(corners), widthDerivedDepth: 2 * q });
  }

  const flightParents: Array<{
    segmentIndex: number;
    points: Vec2[];
    s0: number;
    s1: number;
    trimmedLength: number;
    tangentX: number;
    tangentZ: number;
  }> = [];
  const halfWidth = input.width / 2;
  for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex += 1) {
    const a = points[segmentIndex]!;
    const b = points[segmentIndex + 1]!;
    const tangent = tangents[segmentIndex]!;
    const nx = tangent.z;
    const nz = -tangent.x;
    let polygon: Vec2[] = [
      [a[0] + nx * halfWidth, a[1] + nz * halfWidth],
      [b[0] + nx * halfWidth, b[1] + nz * halfWidth],
      [b[0] - nx * halfWidth, b[1] - nz * halfWidth],
      [a[0] - nx * halfWidth, a[1] - nz * halfWidth],
    ];
    polygon = ensurePositiveWinding(polygon);
    let s0 = 0;
    let s1 = lengths[segmentIndex]!;
    const startLanding = landingsByVertex.get(segmentIndex);
    if (startLanding) {
      const u = tangents[segmentIndex - 1]!;
      const v = tangents[segmentIndex]!;
      polygon = clipConvexPolygon(polygon, coordinatePlane(a, u.x, u.z, v.x, v.z, "beta", startLanding.q, true));
      s0 = startLanding.q;
    }
    const endLanding = landingsByVertex.get(segmentIndex + 1);
    if (endLanding) {
      const u = tangents[segmentIndex]!;
      const v = tangents[segmentIndex + 1]!;
      polygon = clipConvexPolygon(polygon, coordinatePlane(b, u.x, u.z, v.x, v.z, "alpha", -endLanding.q, false));
      s1 = lengths[segmentIndex]! - endLanding.q;
    }
    if (!validConvexQuad(polygon)) return "invalid-switchback-trim";
    const trimmedLength = s1 - s0;
    if (trimmedLength <= 0.015) return "invalid-switchback-trim";
    flightParents.push({ segmentIndex, points: polygon, s0, s1, trimmedLength, tangentX: tangent.x, tangentZ: tangent.z });
  }

  const allocation = allocateRisers(
    flightParents.map((flight) => flight.trimmedLength),
    input.startY,
    input.endY,
    input.vertexElevations,
    input.maxRisers ?? 96,
    input.preferredTotalRisers,
  );
  if (!allocation) return "invalid-riser-allocation";
  const totalRisers = allocation.totalRisers;
  const signedRise = input.endY - input.startY;
  const boundaryLevels = [input.startY];
  for (let segmentIndex = 0; segmentIndex < flightParents.length; segmentIndex += 1) {
    boundaryLevels.push(boundaryLevels[segmentIndex]! + signedRise * ((allocation.counts[segmentIndex] ?? 0) / Math.max(1, totalRisers)));
  }
  if (Math.abs(boundaryLevels[boundaryLevels.length - 1]! - input.endY) > 1e-7) return "invalid-riser-allocation";

  const supportCells: MeasuredStairSupportCell[] = [];
  const flights: MeasuredStairFlight[] = [];
  const landings: MeasuredStairLanding[] = [];
  const pendingLandingElevations = new Map<number, number>();
  for (let vertexIndex = 1; vertexIndex < points.length - 1; vertexIndex += 1) {
    pendingLandingElevations.set(vertexIndex, boundaryLevels[vertexIndex]!);
  }

  const appendCell = (cell: Omit<MeasuredStairSupportCell, "index" | "centerX" | "centerZ" | "designedVerticalOverlap">): void => {
    const [centerX, centerZ] = centroid(cell.points);
    supportCells.push({ ...cell, index: supportCells.length, centerX, centerZ, designedVerticalOverlap: false });
  };

  for (const parent of flightParents) {
    const segmentIndex = parent.segmentIndex;
    const count = allocation.counts[segmentIndex]!;
    const startY = boundaryLevels[segmentIndex]!;
    const endY = boundaryLevels[segmentIndex + 1]!;
    flights.push({
      segmentIndex,
      points: parent.points,
      trimmedLengthMeters: parent.trimmedLength,
      riserCount: count,
      goingMeters: count >= 2 ? parent.trimmedLength / (count - 1) : null,
      startY,
      endY,
      tangentX: parent.tangentX,
      tangentZ: parent.tangentZ,
    });
    const horizontalPieces = count >= 2 ? count - 1 : 1;
    for (let piece = 0; piece < horizontalPieces; piece += 1) {
      let polygon = parent.points;
      const pieceS0 = parent.s0 + (parent.trimmedLength * piece) / horizontalPieces;
      const pieceS1 = parent.s0 + (parent.trimmedLength * (piece + 1)) / horizontalPieces;
      if (piece > 0) polygon = clipConvexPolygon(polygon, stationPlane(points[segmentIndex]!, parent.tangentX, parent.tangentZ, pieceS0, true));
      if (piece < horizontalPieces - 1) polygon = clipConvexPolygon(polygon, stationPlane(points[segmentIndex]!, parent.tangentX, parent.tangentZ, pieceS1, false));
      if (!validConvexQuad(polygon)) return "invalid-switchback-trim";
      let topY: number;
      let kind: MeasuredStairSupportKind;
      if (count >= 2) {
        topY = startY + (endY - startY) * ((piece + 1) / count);
        kind = "flight-tread";
      } else if (count === 1) {
        topY = Math.min(startY, endY);
        kind = "terrace-link";
      } else {
        topY = startY;
        kind = "level-terrace-link";
      }
      appendCell({
        id: `segment-${segmentIndex}-piece-${piece}`,
        kind,
        points: polygon,
        stationStart: interpolateStation(cumulative, segmentIndex, pieceS0),
        stationEnd: interpolateStation(cumulative, segmentIndex, pieceS1),
        topY,
        segmentIndex,
        flightPieceIndex: piece,
        evidence: "measured-xy-derived-flight-partition",
      });
    }

    const landingVertex = segmentIndex + 1;
    const landing = landingsByVertex.get(landingVertex);
    if (landing) {
      const topY = pendingLandingElevations.get(landingVertex)!;
      const index = landings.length;
      landings.push({
        index,
        vertexIndex: landingVertex,
        points: landing.points,
        topY,
        widthDerivedDepthMeters: landing.widthDerivedDepth,
        evidence: "measured-xy-derived-landing-inferred-dimensions",
      });
      appendCell({
        id: `landing-${landingVertex}`,
        kind: "switchback-landing",
        points: landing.points,
        stationStart: cumulative[landingVertex]! - landing.q,
        stationEnd: cumulative[landingVertex]! + landing.q,
        topY,
        sourceVertexIndex: landingVertex,
        widthDerivedDepthMeters: landing.widthDerivedDepth,
        evidence: "measured-xy-derived-landing-inferred-dimensions",
      });
    }
  }

  const risers: MeasuredStairRiser[] = [];
  const pushEndpointRiser = (atEnd: boolean): void => {
    const segmentIndex = atEnd ? flightParents.length - 1 : 0;
    const parent = flightParents[segmentIndex];
    const count = allocation.counts[segmentIndex] ?? 0;
    if (!parent || count <= 0) return;
    const forwardAscends = signedRise >= 0;
    const exteriorIsUpper = atEnd ? forwardAscends : !forwardAscends;
    // A one-riser terrace link is part of the lower terrace, so its only riser
    // is at the uphill end. Multi-riser flights have boundary risers at both
    // ends because their horizontal pieces exclude both landing/endpoint levels.
    if (!exteriorIsUpper && count < 2) return;
    const endpoint = atEnd ? points[points.length - 1]! : points[0]!;
    const tangent = tangents[segmentIndex]!;
    const nx = tangent.z;
    const nz = -tangent.x;
    const boundaryY = atEnd ? input.endY : input.startY;
    const interiorY = boundaryY + (forwardAscends ? -1 : 1) * (Math.abs(signedRise) / Math.max(1, totalRisers));
    const downhillSign = forwardAscends ? -1 : 1;
    risers.push({
      id: `endpoint-riser-${atEnd ? "end" : "start"}`,
      index: risers.length,
      edgeStart: [endpoint[0] + nx * halfWidth, endpoint[1] + nz * halfWidth],
      edgeEnd: [endpoint[0] - nx * halfWidth, endpoint[1] - nz * halfWidth],
      station: atEnd ? cumulative[cumulative.length - 1]! : 0,
      lowerY: Math.min(boundaryY, interiorY),
      upperY: Math.max(boundaryY, interiorY),
      downhillX: tangent.x * downhillSign,
      downhillZ: tangent.z * downhillSign,
    });
  };
  pushEndpointRiser(false);
  for (let index = 0; index < supportCells.length - 1; index += 1) {
    const lowerCell = supportCells[index]!;
    const upperCell = supportCells[index + 1]!;
    const delta = upperCell.topY - lowerCell.topY;
    if (Math.abs(delta) < 1e-7) continue;
    const edge = sharedEdge(lowerCell.points, upperCell.points);
    if (!edge) return "invalid-switchback-trim";
    const downhillFromUpper = delta > 0;
    const upper = downhillFromUpper ? upperCell : lowerCell;
    const lower = downhillFromUpper ? lowerCell : upperCell;
    let downhillX = lower.centerX - upper.centerX;
    let downhillZ = lower.centerZ - upper.centerZ;
    const length = Math.hypot(downhillX, downhillZ);
    if (length > 1e-7) {
      downhillX /= length;
      downhillZ /= length;
    } else {
      downhillX = 0;
      downhillZ = 0;
    }
    risers.push({
      id: `riser-${risers.length}`,
      index: risers.length,
      edgeStart: edge.start,
      edgeEnd: edge.end,
      station: lowerCell.stationEnd,
      lowerY: Math.min(lowerCell.topY, upperCell.topY),
      upperY: Math.max(lowerCell.topY, upperCell.topY),
      downhillX,
      downhillZ,
    });
  }
  pushEndpointRiser(true);
  risers.sort((a, b) => a.station - b.station || a.id.localeCompare(b.id));
  risers.forEach((riser, index) => {
    riser.index = index;
    riser.id = `riser-${index}`;
  });

  return {
    supportCells,
    landings,
    flights,
    risers,
    riserCounts: allocation.counts,
    totalRisers,
    riserHeightMeters: Math.abs(signedRise) / Math.max(1, totalRisers),
    clearanceStops: supportCells.map((cell) => ({ stationStart: cell.stationStart, stationEnd: cell.stationEnd, topY: cell.topY, cellIndex: cell.index })),
    profileConfidence: allocation.profileConfidence,
    warnings: allocation.warnings,
  };
}

export function pointInPolygonXY(x: number, z: number, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const xi = polygon[index]![0];
    const zi = polygon[index]![1];
    const xj = polygon[previous]![0];
    const zj = polygon[previous]![1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function measuredPartitionSupportHeightAtXY(partition: MeasuredStairPartition, x: number, z: number): number | null {
  for (const cell of partition.supportCells) {
    if (pointInPolygonXY(x, z, cell.points)) return cell.topY;
  }
  return null;
}

export function measuredPartitionSupportHeightAtStation(partition: MeasuredStairPartition, station: number): number | null {
  let best: MeasuredStairClearanceStop | null = null;
  for (const stop of partition.clearanceStops) {
    if (station < stop.stationStart - 1e-7 || station > stop.stationEnd + 1e-7) continue;
    if (!best || stop.topY > best.topY) best = stop;
  }
  return best?.topY ?? null;
}

export function convexPolygonIntersectionArea(aPoints: readonly Vec2[], bPoints: readonly Vec2[]): number {
  // The partition cells are convex. Clip B by every CCW edge half-plane of A;
  // the remaining positive area is exact analytic overlap, not a sampling guess.
  let output = ensurePositiveWinding(bPoints.map((point) => [point[0], point[1]] as Vec2));
  const a = ensurePositiveWinding(aPoints.map((point) => [point[0], point[1]] as Vec2));
  for (let index = 0; index < a.length && output.length > 0; index += 1) {
    const p0 = a[index]!;
    const p1 = a[(index + 1) % a.length]!;
    const ex = p1[0] - p0[0];
    const ez = p1[1] - p0[1];
    // Inside of a CCW edge is cross(edge, point-p0) >= 0.
    output = clipConvexPolygon(output, { a: -ez, b: ex, c: ez * p0[0] - ex * p0[1] });
  }
  return output.length >= 3 ? Math.abs(polygonAreaXY(output)) : 0;
}

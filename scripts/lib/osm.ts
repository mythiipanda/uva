export interface OsmGeoPoint {
  lat: number;
  lon: number;
}

export interface OsmMember {
  type: "node" | "way" | "relation";
  ref: number;
  role?: string;
  geometry?: OsmGeoPoint[];
}

export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: OsmGeoPoint[];
  members?: OsmMember[];
  tags?: Record<string, string>;
}

export interface OverpassResult {
  version?: number;
  generator?: string;
  osm3s?: { timestamp_osm_base?: string; copyright?: string };
  elements: OsmElement[];
}

export type OsmElementKey = `${"n" | "w" | "r"}${number}`;

export function elementKey(element: OsmElement): OsmElementKey {
  const prefix = element.type === "node" ? "n" : element.type === "way" ? "w" : "r";
  return `${prefix}${element.id}`;
}

export function memberKey(member: OsmMember): string {
  const prefix = member.type === "node" ? "n" : member.type === "way" ? "w" : "r";
  return `${prefix}${member.ref}`;
}

export type NodeIndex = Map<number, OsmGeoPoint>;

export function buildNodeIndex(elements: Iterable<OsmElement>): NodeIndex {
  const index: NodeIndex = new Map();
  for (const element of elements) {
    if (element.type === "node" && element.lat !== undefined && element.lon !== undefined) {
      index.set(element.id, { lat: element.lat, lon: element.lon });
    }
  }
  return index;
}

export function wayGeoPoints(way: OsmElement, nodeIndex: NodeIndex): OsmGeoPoint[] {
  if (way.geometry && way.geometry.length >= 2) return way.geometry;
  const points: OsmGeoPoint[] = [];
  for (const ref of way.nodes ?? []) {
    const node = nodeIndex.get(ref);
    if (node) points.push(node);
  }
  return points;
}

export function isClosedRing(points: OsmGeoPoint[], epsilon = 1e-7): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 4) return false;
  return Math.abs(first.lat - last.lat) < epsilon && Math.abs(first.lon - last.lon) < epsilon;
}

function samePoint(a: OsmGeoPoint, b: OsmGeoPoint, epsilon = 1e-7): boolean {
  return Math.abs(a.lat - b.lat) < epsilon && Math.abs(a.lon - b.lon) < epsilon;
}

export interface RingAssemblyResult {
  rings: OsmGeoPoint[][];
  droppedSegments: number;
}

export function assembleRings(segments: OsmGeoPoint[][]): RingAssemblyResult {
  const pending = segments.filter((segment) => segment.length >= 2);
  const rings: OsmGeoPoint[][] = [];
  let droppedSegments = 0;

  while (pending.length > 0) {
    let current = pending.shift() ?? [];
    for (;;) {
      if (isClosedRing(current)) {
        rings.push(current);
        break;
      }
      const end = current[current.length - 1];
      const start = current[0];
      if (!end || !start) {
        droppedSegments += 1;
        break;
      }
      let joined = false;
      for (let i = 0; i < pending.length; i += 1) {
        const candidate = pending[i];
        if (!candidate) continue;
        const cStart = candidate[0];
        const cEnd = candidate[candidate.length - 1];
        if (!cStart || !cEnd) continue;
        if (samePoint(end, cStart)) {
          current = current.concat(candidate.slice(1));
        } else if (samePoint(end, cEnd)) {
          current = current.concat(candidate.slice(0, -1).reverse());
        } else if (samePoint(start, cEnd)) {
          current = candidate.slice(0, -1).concat(current);
        } else if (samePoint(start, cStart)) {
          current = candidate.slice(1).reverse().concat(current);
        } else {
          continue;
        }
        pending.splice(i, 1);
        joined = true;
        break;
      }
      if (!joined) {
        droppedSegments += 1;
        break;
      }
    }
  }

  return { rings, droppedSegments };
}

export interface MultipolygonRings {
  outers: OsmGeoPoint[][];
  inners: OsmGeoPoint[][];
  droppedSegments: number;
}

export function relationRings(members: OsmMember[] | undefined): MultipolygonRings {
  const outerSegments: OsmGeoPoint[][] = [];
  const innerSegments: OsmGeoPoint[][] = [];
  for (const member of members ?? []) {
    if (member.type !== "way" || !member.geometry || member.geometry.length < 2) continue;
    if (member.role === "inner") innerSegments.push(member.geometry);
    else outerSegments.push(member.geometry);
  }
  const outer = assembleRings(outerSegments);
  const inner = assembleRings(innerSegments);
  return {
    outers: outer.rings,
    inners: inner.rings,
    droppedSegments: outer.droppedSegments + inner.droppedSegments,
  };
}

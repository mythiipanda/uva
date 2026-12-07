import type { Vec2, WorldLine, WorldSnapshot } from "../../src/types/world";
import { CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS } from "./central-mccormick-route-evidence";

export const CAMPUS_ROUTE_CONTINUITY_SCHEMA_VERSION = 1;
export const CAMPUS_ROUTE_FRAME_SPACING_METERS = 28;

export type CampusRouteDestinationId = "scott-stadium" | "john-paul-jones-arena" | "observatory-hill";

export interface CampusRouteDestinationSpec {
  id: CampusRouteDestinationId;
  sequenceId: string;
  label: string;
  proofRole: "scott-stadium-arrival" | "jpj-arena-arrival" | "observatory-hill-arrival";
  destinationLabel: string;
  landmarkPosition: Vec2;
  landmarkRadiusMeters: number;
  arrivalNode: Vec2;
  arrivalRationale: string;
  proofWaypoints?: Vec2[];
}

export interface CampusRouteLineRun {
  lineId: string;
  feature: string | null;
  start: Vec2;
  end: Vec2;
  lengthMeters: number;
}

export interface CampusRouteNetworkGap {
  id: string;
  kind: "destination-internal-network-disconnection";
  status: "explicit-untraversed-network-gap";
  nearestMainNetworkNode: Vec2;
  nearestDestinationComponentNode: Vec2;
  mainNetworkLineIds: string[];
  destinationComponentLineIds: string[];
  separationMeters: number;
  note: string;
}

export interface CampusRouteNetworkContinuity {
  schemaVersion: typeof CAMPUS_ROUTE_CONTINUITY_SCHEMA_VERSION;
  destinationId: CampusRouteDestinationId;
  status: "continuous-surface-pedestrian-network-to-arrival-threshold";
  method: "deterministic-proof-time-waypointed-shortest-path-over-existing-surface-pedestrian-lines";
  originConnectorEnd: Vec2;
  centralWaypoint: Vec2;
  additionalWaypoints: Vec2[];
  arrivalNode: Vec2;
  arrivalDistanceToLandmarkCenterMeters: number;
  landmarkRadiusMeters: number;
  networkLengthMeters: number;
  vertexSnapToleranceMeters: number;
  nodeCount: number;
  edgeCount: number;
  orderedLineRuns: CampusRouteLineRun[];
  orderedLineIds: string[];
  gaps: CampusRouteNetworkGap[];
  caveat: string;
}

interface GraphEdge {
  to: Vec2;
  lengthMeters: number;
  lineId: string;
  feature: string | null;
}

const keyOf = (point: Vec2): string => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
const nodeFromKey = (key: string): Vec2 => {
  const [x, z] = key.split(",").map(Number);
  return [x!, z!];
};
const round3 = (value: number): number => Number(value.toFixed(3));
const roundPoint = (point: Vec2): Vec2 => [round3(point[0]), round3(point[1])];
const distance = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function isSurfacePedestrianLine(line: WorldLine): boolean {
  return line.kind === "path"
    && (line.circulation?.layer ?? 0) >= 0
    && line.circulation?.structure !== "tunnel"
    && line.circulation?.feature !== "corridor";
}

function comparePoints(a: Vec2, b: Vec2): number {
  return a[0] - b[0] || a[1] - b[1];
}

class MinHeap {
  private readonly entries: Array<{ key: string; distance: number }> = [];

  get size(): number { return this.entries.length; }

  push(key: string, distanceMeters: number): void {
    this.entries.push({ key, distance: distanceMeters });
    let index = this.entries.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.less(index, parent)) break;
      this.swap(index, parent);
      index = parent;
    }
  }

  pop(): { key: string; distance: number } | null {
    if (this.entries.length === 0) return null;
    const first = this.entries[0]!;
    const last = this.entries.pop()!;
    if (this.entries.length > 0) {
      this.entries[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.entries.length && this.less(left, smallest)) smallest = left;
        if (right < this.entries.length && this.less(right, smallest)) smallest = right;
        if (smallest === index) break;
        this.swap(index, smallest);
        index = smallest;
      }
    }
    return first;
  }

  private less(a: number, b: number): boolean {
    const left = this.entries[a]!;
    const right = this.entries[b]!;
    return left.distance - right.distance < -1e-9
      || (Math.abs(left.distance - right.distance) <= 1e-9 && left.key < right.key);
  }

  private swap(a: number, b: number): void {
    const value = this.entries[a]!;
    this.entries[a] = this.entries[b]!;
    this.entries[b] = value;
  }
}

function buildPedestrianGraph(world: WorldSnapshot): Map<string, GraphEdge[]> {
  const edgesByKey = new Map<string, { a: Vec2; b: Vec2; lengthMeters: number; lineId: string; feature: string | null }>();
  for (const line of world.lines) {
    if (!isSurfacePedestrianLine(line)) continue;
    const points = line.points as Vec2[];
    for (let index = 0; index < points.length - 1; index += 1) {
      const a: Vec2 = [Number(points[index]![0].toFixed(2)), Number(points[index]![1].toFixed(2))];
      const b: Vec2 = [Number(points[index + 1]![0].toFixed(2)), Number(points[index + 1]![1].toFixed(2))];
      const lengthMeters = distance(a, b);
      if (lengthMeters < 0.1) continue;
      const key = [keyOf(a), keyOf(b)].sort().join("|");
      const prior = edgesByKey.get(key);
      if (prior && prior.lengthMeters <= lengthMeters) continue;
      edgesByKey.set(key, { a, b, lengthMeters, lineId: line.id, feature: line.circulation?.feature ?? null });
    }
  }
  const graph = new Map<string, GraphEdge[]>();
  const add = (from: Vec2, edge: GraphEdge): void => {
    const key = keyOf(from);
    if (!graph.has(key)) graph.set(key, []);
    graph.get(key)!.push(edge);
  };
  for (const edge of edgesByKey.values()) {
    add(edge.a, { to: edge.b, lengthMeters: edge.lengthMeters, lineId: edge.lineId, feature: edge.feature });
    add(edge.b, { to: edge.a, lengthMeters: edge.lengthMeters, lineId: edge.lineId, feature: edge.feature });
  }
  for (const edges of graph.values()) {
    edges.sort((a, b) => comparePoints(a.to, b.to) || a.lineId.localeCompare(b.lineId));
  }
  return graph;
}

function nearestGraphNode(graph: Map<string, GraphEdge[]>, target: Vec2): Vec2 {
  let best: Vec2 | null = null;
  let bestDistance = Infinity;
  for (const key of graph.keys()) {
    const point = nodeFromKey(key);
    const d = distance(point, target);
    if (d < bestDistance - 1e-9 || (Math.abs(d - bestDistance) <= 1e-9 && best !== null && comparePoints(point, best) < 0)) {
      best = point;
      bestDistance = d;
    }
  }
  if (!best) throw new Error("surface pedestrian graph is empty");
  return best;
}

function shortestPath(graph: Map<string, GraphEdge[]>, start: Vec2, end: Vec2): {
  distanceMeters: number;
  nodes: Vec2[];
  edges: GraphEdge[];
} {
  const startKey = keyOf(start);
  const endKey = keyOf(end);
  const distances = new Map<string, number>([[startKey, 0]]);
  const previous = new Map<string, { key: string; edge: GraphEdge }>();
  const heap = new MinHeap();
  heap.push(startKey, 0);
  while (heap.size > 0) {
    const current = heap.pop()!;
    if (Math.abs((distances.get(current.key) ?? Infinity) - current.distance) > 1e-9) continue;
    if (current.key === endKey) break;
    for (const edge of graph.get(current.key) ?? []) {
      const nextKey = keyOf(edge.to);
      const nextDistance = current.distance + edge.lengthMeters;
      if (nextDistance < (distances.get(nextKey) ?? Infinity) - 1e-9) {
        distances.set(nextKey, nextDistance);
        previous.set(nextKey, { key: current.key, edge });
        heap.push(nextKey, nextDistance);
      }
    }
  }
  const total = distances.get(endKey);
  if (total === undefined) throw new Error(`no continuous surface-pedestrian-network path from ${startKey} to ${endKey}`);
  const reversedNodes: Vec2[] = [];
  const reversedEdges: GraphEdge[] = [];
  let key = endKey;
  while (key !== startKey) {
    reversedNodes.push(nodeFromKey(key));
    const prior = previous.get(key);
    if (!prior) throw new Error(`broken shortest-path provenance at ${key}`);
    reversedEdges.push(prior.edge);
    key = prior.key;
  }
  reversedNodes.push(start);
  return {
    distanceMeters: total,
    nodes: reversedNodes.reverse(),
    edges: reversedEdges.reverse(),
  };
}

function shortestPathThrough(graph: Map<string, GraphEdge[]>, points: Vec2[]): {
  distanceMeters: number;
  nodes: Vec2[];
  edges: GraphEdge[];
} {
  if (points.length < 2) throw new Error("at least origin and destination are required");
  let distanceMeters = 0;
  const nodes: Vec2[] = [];
  const edges: GraphEdge[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const part = shortestPath(graph, points[index]!, points[index + 1]!);
    distanceMeters += part.distanceMeters;
    nodes.push(...(index === 0 ? part.nodes : part.nodes.slice(1)));
    edges.push(...part.edges);
  }
  return { distanceMeters, nodes, edges };
}

function resampleNodes(nodes: Vec2[], spacingMeters: number): Vec2[] {
  if (nodes.length < 2) throw new Error("network path requires at least two nodes");
  const result: Vec2[] = [roundPoint(nodes[0]!)];
  let nextTarget = spacingMeters;
  let traveled = 0;
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const a = nodes[index]!;
    const b = nodes[index + 1]!;
    const length = distance(a, b);
    while (length > 0 && traveled + length >= nextTarget - 1e-9) {
      const t = (nextTarget - traveled) / length;
      result.push(roundPoint([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
      nextTarget += spacingMeters;
    }
    traveled += length;
  }
  const end = roundPoint(nodes.at(-1)!);
  if (distance(result.at(-1)!, end) > 0.2) result.push(end);
  else result[result.length - 1] = end;
  return result;
}

function compressLineRuns(nodes: Vec2[], edges: GraphEdge[]): CampusRouteLineRun[] {
  const runs: CampusRouteLineRun[] = [];
  for (const [index, edge] of edges.entries()) {
    const point = roundPoint(nodes[index]!);
    const next = roundPoint(nodes[index + 1]!);
    const prior = runs.at(-1);
    if (prior && prior.lineId === edge.lineId) {
      prior.end = next;
      prior.lengthMeters = round3(prior.lengthMeters + edge.lengthMeters);
    } else {
      runs.push({
        lineId: edge.lineId,
        feature: edge.feature,
        start: point,
        end: next,
        lengthMeters: round3(edge.lengthMeters),
      });
    }
  }
  return runs;
}

function incidentLineIds(graph: Map<string, GraphEdge[]>, point: Vec2): string[] {
  return [...new Set((graph.get(keyOf(point)) ?? []).map((edge) => edge.lineId))].sort();
}

function connectedComponents(graph: Map<string, GraphEdge[]>): Vec2[][] {
  const seen = new Set<string>();
  const components: Vec2[][] = [];
  for (const startKey of graph.keys()) {
    if (seen.has(startKey)) continue;
    const stack = [startKey];
    seen.add(startKey);
    const component: Vec2[] = [];
    while (stack.length > 0) {
      const key = stack.pop()!;
      const point = nodeFromKey(key);
      component.push(point);
      for (const edge of graph.get(key) ?? []) {
        const nextKey = keyOf(edge.to);
        if (!seen.has(nextKey)) {
          seen.add(nextKey);
          stack.push(nextKey);
        }
      }
    }
    components.push(component);
  }
  return components;
}

function closestComponentPair(mainComponent: Vec2[], destinationComponent: Vec2[]): { a: Vec2; b: Vec2; distanceMeters: number } {
  let best: { a: Vec2; b: Vec2; distanceMeters: number } | null = null;
  for (const a of mainComponent) {
    for (const b of destinationComponent) {
      const d = distance(a, b);
      if (!best || d < best.distanceMeters - 1e-9) best = { a, b, distanceMeters: d };
    }
  }
  if (!best) throw new Error("cannot compare empty graph components");
  return best;
}

export const CAMPUS_ROUTE_DESTINATIONS: readonly CampusRouteDestinationSpec[] = Object.freeze([
  {
    id: "scott-stadium",
    sequenceId: "central-to-scott-stadium-v1",
    label: "Central Lawn toward the Scott Stadium northeastern pedestrian arrival threshold",
    proofRole: "scott-stadium-arrival",
    destinationLabel: "Scott Stadium northeastern outdoor pedestrian arrival threshold",
    landmarkPosition: [-894.7587712428652, 514.7921566801053],
    landmarkRadiusMeters: 140,
    arrivalNode: [-811.7, 410.3],
    proofWaypoints: [[-654.9, 375.2]],
    arrivalRationale: "collision-free continuous central-network surface pedestrian node with an approximately 36.8 m standoff outside the Scott Stadium sports footprint; it is an outdoor northeastern arrival threshold inside the registered landmark radius, not an invented concourse connection",
  },
  {
    id: "john-paul-jones-arena",
    sequenceId: "central-to-jpj-arena-v1",
    label: "Central Lawn toward the John Paul Jones Arena pedestrian arrival threshold",
    proofRole: "jpj-arena-arrival",
    destinationLabel: "John Paul Jones Arena outdoor pedestrian arrival threshold",
    landmarkPosition: [-288.65761059680995, -1149.5985335451142],
    landmarkRadiusMeters: 120,
    arrivalNode: [-293.7, -1061.7],
    arrivalRationale: "collision-free continuous central-network surface pedestrian node with an approximately 27 m standoff outside the arena architectural footprint; it is an outdoor southern arrival threshold inside the registered landmark radius",
  },
  {
    id: "observatory-hill",
    sequenceId: "central-to-observatory-hill-v1",
    label: "Central Lawn toward the Observatory Hill pedestrian arrival threshold",
    proofRole: "observatory-hill-arrival",
    destinationLabel: "Observatory Hill outdoor pedestrian arrival threshold",
    landmarkPosition: [-1662.6500000000533, 314.0500000002302],
    landmarkRadiusMeters: 130,
    arrivalNode: [-1661.3, 387.5],
    arrivalRationale: "collision-free continuous central-network surface pedestrian node on the southern Observatory Hill footpath inside the registered landmark radius, selected so the arrival view follows the walking surface toward the observatory rather than staring across a steep open hillside",
  },
]);

export const CAMPUS_ROUTE_CENTRAL_CONNECTOR_POSITIONS: Vec2[] = CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS.slice(0, 6).map((point) => [point[0], point[1]]);
export const CAMPUS_ROUTE_NETWORK_ORIGIN: Vec2 = [-67.5, 241.6];
export const CAMPUS_ROUTE_CENTRAL_WAYPOINT: Vec2 = [-216.2, 177.6];

export interface CampusRouteContinuityResult {
  spec: CampusRouteDestinationSpec;
  positions: Vec2[];
  continuity: CampusRouteNetworkContinuity;
}

export function buildCampusRouteContinuity(world: WorldSnapshot, spec: CampusRouteDestinationSpec): CampusRouteContinuityResult {
  const graph = buildPedestrianGraph(world);
  const origin = nearestGraphNode(graph, CAMPUS_ROUTE_NETWORK_ORIGIN);
  if (distance(origin, CAMPUS_ROUTE_NETWORK_ORIGIN) > 0.5) throw new Error(`central route network origin moved: nearest node ${origin} for ${CAMPUS_ROUTE_NETWORK_ORIGIN}`);
  const arrival = nearestGraphNode(graph, spec.arrivalNode);
  if (distance(arrival, spec.arrivalNode) > 0.5) throw new Error(`${spec.id}: requested arrival node is absent or moved: nearest ${arrival}`);
  const waypoint = nearestGraphNode(graph, CAMPUS_ROUTE_CENTRAL_WAYPOINT);
  if (distance(waypoint, CAMPUS_ROUTE_CENTRAL_WAYPOINT) > 0.5) throw new Error(`central route network waypoint is absent or moved: nearest ${waypoint}`);
  const additionalWaypoints = (spec.proofWaypoints ?? []).map((point) => {
    const node = nearestGraphNode(graph, point);
    if (distance(node, point) > 0.5) throw new Error(`${spec.id}: requested proof waypoint is absent or moved: nearest ${node} for ${point}`);
    return node;
  });
  const path = shortestPathThrough(graph, [origin, waypoint, ...additionalWaypoints, arrival]);
  const networkPositions = resampleNodes(path.nodes, CAMPUS_ROUTE_FRAME_SPACING_METERS);
  const positions = [...CAMPUS_ROUTE_CENTRAL_CONNECTOR_POSITIONS.map((point) => [point[0], point[1]] as Vec2)];
  for (const point of networkPositions) {
    if (distance(positions.at(-1)!, point) > 0.2) positions.push(point);
  }
  const orderedLineRuns = compressLineRuns(path.nodes, path.edges);
  const gaps: CampusRouteNetworkGap[] = [];
  if (spec.id === "scott-stadium") {
    const components = connectedComponents(graph);
    const originKey = keyOf(origin);
    const mainComponent = components.find((component) => component.some((point) => keyOf(point) === originKey));
    const stadiumInnerNode = nearestGraphNode(graph, spec.landmarkPosition);
    const destinationComponent = components.find((component) => component.some((point) => keyOf(point) === keyOf(stadiumInnerNode)));
    if (mainComponent && destinationComponent && mainComponent !== destinationComponent) {
      const closest = closestComponentPair(mainComponent, destinationComponent);
      gaps.push({
        id: "scott-stadium-internal-concourse-network-disconnection",
        kind: "destination-internal-network-disconnection",
        status: "explicit-untraversed-network-gap",
        nearestMainNetworkNode: roundPoint(closest.a),
        nearestDestinationComponentNode: roundPoint(closest.b),
        mainNetworkLineIds: incidentLineIds(graph, closest.a),
        destinationComponentLineIds: incidentLineIds(graph, closest.b),
        separationMeters: round3(closest.distanceMeters),
        note: "the proof route stops at the continuous northeastern outdoor arrival threshold; the separate closer stadium-concourse footway component is not used or claimed as continuous. This documents the closest measured component separation rather than inventing a crossing or concourse edge.",
      });
    }
  }
  return {
    spec,
    positions,
    continuity: {
      schemaVersion: CAMPUS_ROUTE_CONTINUITY_SCHEMA_VERSION,
      destinationId: spec.id,
      status: "continuous-surface-pedestrian-network-to-arrival-threshold",
      method: "deterministic-proof-time-waypointed-shortest-path-over-existing-surface-pedestrian-lines",
      originConnectorEnd: roundPoint(origin),
      centralWaypoint: roundPoint(waypoint),
      additionalWaypoints: additionalWaypoints.map(roundPoint),
      arrivalNode: roundPoint(arrival),
      arrivalDistanceToLandmarkCenterMeters: round3(distance(arrival, spec.landmarkPosition)),
      landmarkRadiusMeters: spec.landmarkRadiusMeters,
      vertexSnapToleranceMeters: 0.01,
      networkLengthMeters: round3(path.distanceMeters),
      nodeCount: path.nodes.length,
      edgeCount: path.edges.length,
      orderedLineRuns,
      orderedLineIds: orderedLineRuns.map((run) => run.lineId),
      gaps,
      caveat: `${spec.arrivalRationale}. This is proof-time evidence over existing world.json surface pedestrian lines, not a runtime router or user-facing navigation system.`,
    },
  };
}

export function buildCampusRouteContinuities(world: WorldSnapshot): CampusRouteContinuityResult[] {
  return CAMPUS_ROUTE_DESTINATIONS.map((spec) => buildCampusRouteContinuity(world, spec));
}

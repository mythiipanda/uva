import * as THREE from "three";

export interface GeometrySink {
  positions: number[];
  normals: number[];
  colors: number[];
  triangleCount: number;
}

export type SinkResolver = (x: number, z: number) => GeometrySink;

export function createSink(): GeometrySink {
  return { positions: [], normals: [], colors: [], triangleCount: 0 };
}

export function pushTri(
  sink: GeometrySink,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  r: number,
  g: number,
  b: number,
): void {
  sink.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  sink.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  sink.colors.push(r, g, b, r, g, b, r, g, b);
  sink.triangleCount += 1;
}

export function pushQuad(
  sink: GeometrySink,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  nx: number,
  ny: number,
  nz: number,
  r: number,
  g: number,
  b: number,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const geometricX = aby * acz - abz * acy;
  const geometricY = abz * acx - abx * acz;
  const geometricZ = abx * acy - aby * acx;
  const facesNormal = geometricX * nx + geometricY * ny + geometricZ * nz >= 0;
  if (facesNormal) {
    pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, r, g, b);
    pushTri(sink, ax, ay, az, cx, cy, cz, dx, dy, dz, nx, ny, nz, r, g, b);
  } else {
    pushTri(sink, ax, ay, az, dx, dy, dz, cx, cy, cz, nx, ny, nz, r, g, b);
    pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, nx, ny, nz, r, g, b);
  }
}

const _color = new THREE.Color();

export function colorRGB(hex: number): [number, number, number] {
  _color.setHex(hex);
  return [_color.r, _color.g, _color.b];
}

export function pushQuadHex(
  sink: GeometrySink,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  normal: readonly number[],
  hex: number,
  tint = 1,
): void {
  const [r, g, bl] = colorRGB(hex);
  pushQuad(
    sink,
    a[0]!, a[1]!, a[2]!,
    b[0]!, b[1]!, b[2]!,
    c[0]!, c[1]!, c[2]!,
    d[0]!, d[1]!, d[2]!,
    normal[0]!, normal[1]!, normal[2]!,
    r * tint, g * tint, bl * tint,
  );
}

export function mergeStaticGeometries(geometries: THREE.BufferGeometry[], includeColor = false): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const geometry of geometries) {
    const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
    const pos = nonIndexed.getAttribute("position");
    const nrm = nonIndexed.getAttribute("normal");
    const col = includeColor ? nonIndexed.getAttribute("color") : undefined;
    for (let i = 0; i < pos.count; i += 1) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nrm ? nrm.getX(i) : 0, nrm ? nrm.getY(i) : 1, nrm ? nrm.getZ(i) : 0);
      if (includeColor) {
        if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
        else colors.push(1, 1, 1);
      }
    }
    if (nonIndexed !== geometry) nonIndexed.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  if (includeColor) merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

const WELD_COMPONENTS = 9;
const WELD_WORDS = WELD_COMPONENTS * 2;
const weldScalars = new Float64Array(WELD_COMPONENTS);
const weldWords = new Uint32Array(weldScalars.buffer);

interface WeldedSink {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: Uint32Array;
  uniqueCount: number;
}

export interface GeometryPayload {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array | Uint16Array | null;
  boundingSphere: {
    center: [number, number, number];
    radius: number;
  };
  vertexCount: number;
  triangleCount: number;
  uniqueVertexCount: number;
}

function hashWeldWords(): number {
  let hash = 2166136261;
  for (let i = 0; i < WELD_WORDS; i += 1) {
    hash ^= weldWords[i]!;
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

export interface GeometrySinkFragmentData {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  colors: ArrayLike<number>;
  triangleCount: number;
}

function weldSinkFragments(fragments: readonly GeometrySinkFragmentData[]): WeldedSink {
  const vertexCount = fragments.reduce((sum, fragment) => sum + fragment.positions.length / 3, 0);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices = new Uint32Array(vertexCount);
  const buckets = new Map<number, number[]>();
  let uniqueCount = 0;
  let outputVertex = 0;

  for (const fragment of fragments) {
    const fragmentVertexCount = fragment.positions.length / 3;
    for (let vertex = 0; vertex < fragmentVertexCount; vertex += 1) {
      const offset = vertex * 3;
      const px = fragment.positions[offset]!;
      const py = fragment.positions[offset + 1]!;
      const pz = fragment.positions[offset + 2]!;
      const nx = fragment.normals[offset]!;
      const ny = fragment.normals[offset + 1]!;
      const nz = fragment.normals[offset + 2]!;
      const r = fragment.colors[offset]!;
      const g = fragment.colors[offset + 1]!;
      const b = fragment.colors[offset + 2]!;
      weldScalars[0] = px;
      weldScalars[1] = py;
      weldScalars[2] = pz;
      weldScalars[3] = nx;
      weldScalars[4] = ny;
      weldScalars[5] = nz;
      weldScalars[6] = r;
      weldScalars[7] = g;
      weldScalars[8] = b;

      const hash = hashWeldWords();
      let index = -1;
      const bucket = buckets.get(hash);
      if (bucket) {
        for (const candidate of bucket) {
          const candidateOffset = candidate * 3;
          if (
            positions[candidateOffset] === px &&
            positions[candidateOffset + 1] === py &&
            positions[candidateOffset + 2] === pz &&
            normals[candidateOffset] === nx &&
            normals[candidateOffset + 1] === ny &&
            normals[candidateOffset + 2] === nz &&
            colors[candidateOffset] === r &&
            colors[candidateOffset + 1] === g &&
            colors[candidateOffset + 2] === b
          ) {
            index = candidate;
            break;
          }
        }
      }

      if (index === -1) {
        index = uniqueCount;
        uniqueCount += 1;
        positions.push(px, py, pz);
        normals.push(nx, ny, nz);
        colors.push(r, g, b);
        if (bucket) bucket.push(index);
        else buckets.set(hash, [index]);
      }
      indices[outputVertex] = index;
      outputVertex += 1;
    }
  }

  return { positions, normals, colors, indices, uniqueCount };
}

export function weldSink(sink: GeometrySink): WeldedSink {
  return weldSinkFragments([sink]);
}

function copyNumericArray(source: ArrayLike<number>): Float32Array {
  const copy = new Float32Array(source.length);
  for (let i = 0; i < source.length; i += 1) copy[i] = source[i]!;
  return copy;
}

function concatenateFragments(fragments: readonly GeometrySinkFragmentData[], attribute: "positions" | "normals" | "colors"): Float32Array {
  const total = fragments.reduce((sum, fragment) => sum + fragment[attribute].length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const fragment of fragments) {
    const source = fragment[attribute];
    for (let i = 0; i < source.length; i += 1) out[offset + i] = source[i]!;
    offset += source.length;
  }
  return out;
}

export function buildGeometryPayloadFromFragments(fragments: readonly GeometrySinkFragmentData[]): GeometryPayload {
  const welded = weldSinkFragments(fragments);
  const vertexCount = fragments.reduce((sum, fragment) => sum + fragment.positions.length / 3, 0);
  const attributeBytesPerVertex = 36;
  const indexBytesPerVertex = welded.uniqueCount > 65535 ? 4 : 2;
  const nonIndexedBytes = vertexCount * attributeBytesPerVertex;
  const indexedBytes = welded.uniqueCount * attributeBytesPerVertex + vertexCount * indexBytesPerVertex;

  let positions: Float32Array;
  let normals: Float32Array;
  let colors: Float32Array;
  let indices: Uint32Array | Uint16Array | null = null;
  if (indexedBytes < nonIndexedBytes) {
    positions = new Float32Array(welded.positions);
    normals = new Float32Array(welded.normals);
    colors = new Float32Array(welded.colors);
    indices = welded.uniqueCount > 65535 ? welded.indices : Uint16Array.from(welded.indices);
  } else {
    positions = concatenateFragments(fragments, "positions");
    normals = concatenateFragments(fragments, "normals");
    colors = concatenateFragments(fragments, "colors");
  }

  const payload: GeometryPayload = {
    positions,
    normals,
    colors,
    indices,
    boundingSphere: { center: [0, 0, 0], radius: 0 },
    vertexCount: positions.length / 3,
    triangleCount: fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0),
    uniqueVertexCount: welded.uniqueCount,
  };
  const geometry = geometryFromPayload(payload, false);
  geometry.computeBoundingSphere();
  const sphere = geometry.boundingSphere!;
  payload.boundingSphere = {
    center: [sphere.center.x, sphere.center.y, sphere.center.z],
    radius: sphere.radius,
  };
  return payload;
}

export function buildGeometryPayload(sink: GeometrySink): GeometryPayload {
  return buildGeometryPayloadFromFragments([sink]);
}

export function geometryFromPayload(payload: GeometryPayload, usePayloadBoundingSphere = true): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(payload.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(payload.normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(payload.colors, 3));
  if (payload.indices) geometry.setIndex(new THREE.BufferAttribute(payload.indices, 1));
  if (usePayloadBoundingSphere) {
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...payload.boundingSphere.center), payload.boundingSphere.radius);
  }
  return geometry;
}

export function buildGeometry(sink: GeometrySink): THREE.BufferGeometry {
  return geometryFromPayload(buildGeometryPayload(sink));
}

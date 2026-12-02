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

export function buildGeometry(sink: GeometrySink): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(sink.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(sink.normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(sink.colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

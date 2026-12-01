import * as THREE from "three";

export interface GeometrySink {
  positions: number[];
  normals: number[];
  colors: number[];
  triangleCount: number;
}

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
  pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, r, g, b);
  pushTri(sink, ax, ay, az, cx, cy, cz, dx, dy, dz, nx, ny, nz, r, g, b);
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

export function buildGeometry(sink: GeometrySink): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(sink.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(sink.normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(sink.colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

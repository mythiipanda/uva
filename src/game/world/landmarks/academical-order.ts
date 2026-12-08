import { colorRGB, pushTri, type GeometrySink } from "../../render/merge";

type P3 = readonly [number, number, number];

function vsub(a: P3, b: P3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vcross(a: P3, b: P3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vnorm(a: P3): [number, number, number] {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}

/** Thin double-sided planar slat. The Academical colonnade railing is painted
 * woodwork rather than dimensional steel; keeping the slats planar preserves
 * the walking-scale silhouette without paying solid-beam cost for every fret. */
function pushThinSlat(sink: GeometrySink, a: P3, b: P3, width: number, hex: number): void {
  const axis = vnorm(vsub(b, a));
  const horizontal = Math.hypot(axis[0], axis[2]);
  const normal: P3 = horizontal > 1e-5 ? vnorm([axis[2], 0, -axis[0]]) : [0, 0, 1];
  const across = vnorm(vcross(normal, axis));
  const h = width / 2;
  const am: P3 = [a[0] - across[0] * h, a[1] - across[1] * h, a[2] - across[2] * h];
  const ap: P3 = [a[0] + across[0] * h, a[1] + across[1] * h, a[2] + across[2] * h];
  const bm: P3 = [b[0] - across[0] * h, b[1] - across[1] * h, b[2] - across[2] * h];
  const bp: P3 = [b[0] + across[0] * h, b[1] + across[1] * h, b[2] + across[2] * h];
  const [r, g, bl] = colorRGB(hex);
  pushTri(sink, am[0], am[1], am[2], bp[0], bp[1], bp[2], ap[0], ap[1], ap[2], normal[0], normal[1], normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], bm[0], bm[1], bm[2], bp[0], bp[1], bp[2], normal[0], normal[1], normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], ap[0], ap[1], ap[2], bp[0], bp[1], bp[2], -normal[0], -normal[1], -normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], bp[0], bp[1], bp[2], bm[0], bm[1], bm[2], -normal[0], -normal[1], -normal[2], r, g, bl);
}

/** Lane-local lighter Chinese-railing lattice for the covered-walk roof edge.
 * The shared lattice helper intentionally uses chunky generalized members; at
 * the Lawn those members read as repetitive scaffold arches in close views.
 * This helper keeps the documented diagonal fret rhythm but uses thinner wood
 * slats, a lower rail, and tighter panels. It is additive and does not change
 * shared classical geometry used by other landmarks. */
export function pushAcademicalRailLattice(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  baseY: number,
  height: number,
  hex: number,
  panelLength = 1.15,
  includeEndPost = true,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (length < 0.4 || height <= 0) return;
  const panels = Math.max(1, Math.ceil(length / panelLength));
  const thickness = 0.048;
  const nx = dz / length;
  const nz = -dx / length;
  const weave = thickness * 0.18;
  pushThinSlat(sink, [ax, baseY, az], [bx, baseY, bz], thickness, hex);
  pushThinSlat(sink, [ax, baseY + height, az], [bx, baseY + height, bz], thickness, hex);
  for (let i = 0; i < panels; i += 1) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    const x0 = ax + dx * t0;
    const z0 = az + dz * t0;
    const x1 = ax + dx * t1;
    const z1 = az + dz * t1;
    pushThinSlat(sink, [x0 + nx * weave, baseY + 0.035, z0 + nz * weave], [x1 + nx * weave, baseY + height - 0.035, z1 + nz * weave], thickness * 0.72, hex);
    pushThinSlat(sink, [x0 - nx * weave, baseY + height - 0.035, z0 - nz * weave], [x1 - nx * weave, baseY + 0.035, z1 - nz * weave], thickness * 0.72, hex);
  }
  for (let i = 0; i <= panels; i += 1) {
    if (i % 3 !== 0 && (!includeEndPost || i !== panels)) continue;
    const t = i / panels;
    const x = ax + dx * t;
    const z = az + dz * t;
    pushThinSlat(sink, [x, baseY, z], [x, baseY + height, z], thickness, hex);
  }
}


/** Single-sided vertical rectangular panel for surface-mounted colonnade
 * joinery. The covered-walk viewer only sees the walk-facing face; omitting
 * the hidden room-side duplicate is deliberate cost-by-redesign rather than a
 * reduction in visible construction depth. `normalSign` selects the winding
 * whose normal faces the walk. */
export function pushSingleSidedVerticalPanel(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  width: number,
  y0: number,
  y1: number,
  hex: number,
  normalSign: 1 | -1,
): void {
  const ul = Math.hypot(ux, uz) || 1;
  const xu = ux / ul;
  const zu = uz / ul;
  const nx = -zu * normalSign;
  const nz = xu * normalSign;
  const hw = width / 2;
  const x0 = cx - xu * hw;
  const z0 = cz - zu * hw;
  const x1 = cx + xu * hw;
  const z1 = cz + zu * hw;
  const [r, g, b] = colorRGB(hex);
  if (normalSign === 1) {
    pushTri(sink, x0, y0, z0, x1, y0, z1, x1, y1, z1, nx, 0, nz, r, g, b);
    pushTri(sink, x0, y0, z0, x1, y1, z1, x0, y1, z0, nx, 0, nz, r, g, b);
  } else {
    pushTri(sink, x0, y0, z0, x0, y1, z0, x1, y1, z1, nx, 0, nz, r, g, b);
    pushTri(sink, x0, y0, z0, x1, y1, z1, x1, y0, z1, nx, 0, nz, r, g, b);
  }
}

/** Dot-product helper used by the colonnade emitter to orient single-sided
 * planar joinery toward the covered walk without duplicating vector math at
 * every opening. */
export function verticalPanelNormalSign(
  tx: number,
  tz: number,
  outwardX: number,
  outwardZ: number,
): 1 | -1 {
  return outwardX * -tz + outwardZ * tx >= 0 ? 1 : -1;
}

/** Append one non-indexed triangle sink to another without changing mesh or
 * draw-call ownership. */
export function appendGeometrySink(target: GeometrySink, source: GeometrySink): void {
  for (const value of source.positions) target.positions.push(value);
  for (const value of source.normals) target.normals.push(value);
  for (const value of source.colors) target.colors.push(value);
  target.triangleCount += source.triangleCount;
}

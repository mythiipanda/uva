import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";

/** Vertical facade frame used by measured academic openings. `u` runs along
 * the facade and `n` points outward in plan. */
export interface OpeningReliefFrame {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
}

export const OPENING_RECESS_EVIDENCE = {
  classification: "derived-walking-scale-construction-depth-not-surveyed",
  revealDepthMeters: 0.16,
  minimumEvidenceBoundedRevealMeters: 0.1,
  maximumEvidenceBoundedRevealMeters: 0.2,
  sashSetbackEpsilonMeters: 0.012,
  annotation: "Measured facade rhythm is preserved; 100-200 mm jamb depth is a bounded derived masonry construction range rather than claimed surveyed joinery. No voussoir, carving, or decorative trim precision is inferred.",
} as const;

export interface RectangularApertureOptions {
  revealDepthMeters?: number;
  outerMasonryOffsetMeters?: number;
  trimWidthMeters?: number;
  masonryHex: number;
  revealHex: number;
  trimHex: number;
  glassHex?: number;
  glassTint?: number;
  includeGlazing?: boolean;
  includeBottomReveal?: boolean;
  sashBars?: boolean;
  physicalSill?: boolean;
  physicalLintel?: boolean;
}

export interface ArchedApertureOptions extends RectangularApertureOptions {
  archSegments?: number;
}

export interface AperturePlanes {
  glassOffsetMeters: number;
  outerMasonryOffsetMeters: number;
  revealDepthMeters: number;
  sashFaceOffsetMeters: number;
}

type Point3 = [number, number, number];

function point(frame: OpeningReliefFrame, h: number, y: number, outward: number): Point3 {
  return [
    frame.cx + frame.ux * h + frame.nx * outward,
    y,
    frame.cz + frame.uz * h + frame.nz * outward,
  ];
}

function pushFacingTri(
  sink: GeometrySink,
  a: Point3,
  b: Point3,
  c: Point3,
  normal: Point3,
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  } else {
    pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  }
}

function pushFacingQuad(
  sink: GeometrySink,
  a: Point3,
  b: Point3,
  c: Point3,
  d: Point3,
  normal: Point3,
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushQuad(sink, a[0], a[1], a[2], d[0], d[1], d[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  } else {
    pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  }
}

export function pushOpeningPlanePanel(
  sink: GeometrySink,
  frame: OpeningReliefFrame,
  h0: number,
  h1: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  pushFacingQuad(
    sink,
    point(frame, h0, y0, outward),
    point(frame, h1, y0, outward),
    point(frame, h1, y1, outward),
    point(frame, h0, y1, outward),
    [frame.nx, 0, frame.nz],
    hex,
    tint,
  );
}

function pushOpeningPlaneStrip(
  sink: GeometrySink,
  frame: OpeningReliefFrame,
  h0: number,
  y0: number,
  h1: number,
  y1: number,
  width: number,
  outward: number,
  hex: number,
): void {
  const dh = h1 - h0;
  const dy = y1 - y0;
  const length = Math.hypot(dh, dy) || 1;
  const ph = (-dy / length) * width * 0.5;
  const py = (dh / length) * width * 0.5;
  pushFacingQuad(
    sink,
    point(frame, h0 - ph, y0 - py, outward),
    point(frame, h0 + ph, y0 + py, outward),
    point(frame, h1 + ph, y1 + py, outward),
    point(frame, h1 - ph, y1 - py, outward),
    [frame.nx, 0, frame.nz],
    hex,
  );
}

function pushProjectingSill(
  sink: GeometrySink,
  frame: OpeningReliefFrame,
  width: number,
  sillY0: number,
  sillY1: number,
  backOffset: number,
  frontOffset: number,
  hex: number,
): void {
  const half = width / 2;
  // Top, front nose, underside, and end grain are enough to make the sill a
  // physical projecting stone without paying for hidden back faces.
  pushFacingQuad(
    sink,
    point(frame, -half, sillY1, backOffset),
    point(frame, half, sillY1, backOffset),
    point(frame, half, sillY1, frontOffset),
    point(frame, -half, sillY1, frontOffset),
    [0, 1, 0],
    hex,
    1.04,
  );
  pushFacingQuad(
    sink,
    point(frame, -half, sillY0, frontOffset),
    point(frame, half, sillY0, frontOffset),
    point(frame, half, sillY1, frontOffset),
    point(frame, -half, sillY1, frontOffset),
    [frame.nx, 0, frame.nz],
    hex,
    0.9,
  );
  pushFacingQuad(
    sink,
    point(frame, -half, sillY0, backOffset),
    point(frame, half, sillY0, backOffset),
    point(frame, half, sillY0, frontOffset),
    point(frame, -half, sillY0, frontOffset),
    [0, -1, 0],
    hex,
    0.72,
  );
  for (const side of [-1, 1]) {
    const h = side * half;
    pushFacingQuad(
      sink,
      point(frame, h, sillY0, backOffset),
      point(frame, h, sillY0, frontOffset),
      point(frame, h, sillY1, frontOffset),
      point(frame, h, sillY1, backOffset),
      [frame.ux * side, 0, frame.uz * side],
      hex,
      0.88,
    );
  }
}

function pushProjectingLintel(
  sink: GeometrySink,
  frame: OpeningReliefFrame,
  width: number,
  y0: number,
  y1: number,
  backOffset: number,
  frontOffset: number,
  hex: number,
): void {
  const half = width / 2;
  pushFacingQuad(
    sink,
    point(frame, -half, y0, frontOffset),
    point(frame, half, y0, frontOffset),
    point(frame, half, y1, frontOffset),
    point(frame, -half, y1, frontOffset),
    [frame.nx, 0, frame.nz],
    hex,
    0.98,
  );
  pushFacingQuad(
    sink,
    point(frame, -half, y0, backOffset),
    point(frame, half, y0, backOffset),
    point(frame, half, y0, frontOffset),
    point(frame, -half, y0, frontOffset),
    [0, -1, 0],
    hex,
    0.66,
  );
  pushFacingQuad(
    sink,
    point(frame, -half, y1, backOffset),
    point(frame, half, y1, backOffset),
    point(frame, half, y1, frontOffset),
    point(frame, -half, y1, frontOffset),
    [0, 1, 0],
    hex,
    1.02,
  );
}

function resolvePlanes(options: RectangularApertureOptions): AperturePlanes {
  const revealDepthMeters = options.revealDepthMeters ?? OPENING_RECESS_EVIDENCE.revealDepthMeters;
  const outerMasonryOffsetMeters = options.outerMasonryOffsetMeters ?? 0.19;
  return {
    revealDepthMeters,
    outerMasonryOffsetMeters,
    glassOffsetMeters: outerMasonryOffsetMeters - revealDepthMeters,
    sashFaceOffsetMeters: outerMasonryOffsetMeters - revealDepthMeters + OPENING_RECESS_EVIDENCE.sashSetbackEpsilonMeters,
  };
}

/** Rectangular punched aperture with a physical masonry/trim annulus, four
 * reveal planes where applicable, setback glazing, and restrained projecting
 * sill/lintel construction. Positive offsets move outward from the facade
 * frame; the glazing plane is always behind the outer annulus plane. */
export function pushRectangularApertureRelief(
  solid: GeometrySink,
  glazing: GeometrySink,
  frame: OpeningReliefFrame,
  centerY: number,
  width: number,
  height: number,
  options: RectangularApertureOptions,
): AperturePlanes {
  const planes = resolvePlanes(options);
  const trimWidth = options.trimWidthMeters ?? 0.12;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const half = width / 2;
  const inner = planes.glassOffsetMeters;
  const outer = planes.outerMasonryOffsetMeters;
  const revealHex = options.revealHex;

  // Exterior annulus. These are separated strips rather than one rectangular
  // plate, leaving the opening visually and geometrically open.
  for (const side of [-1, 1]) {
    const h0 = side < 0 ? -half - trimWidth : half;
    const h1 = side < 0 ? -half : half + trimWidth;
    // Side strips stop where the separate head band starts so the annulus is
    // a non-overlapping construction rather than stacked coplanar trim cards.
    pushOpeningPlanePanel(solid, frame, h0, h1, y0 - trimWidth * 0.45, y1 + trimWidth * 0.1, outer, options.trimHex, 0.96);
  }
  pushOpeningPlanePanel(solid, frame, -half - trimWidth, half + trimWidth, y1 + trimWidth * 0.1, y1 + trimWidth * 1.08, outer, options.trimHex, 0.98);

  // True side/head/bottom reveal planes connect the sash plane to the proud
  // masonry annulus. Their separation is the evidence-bounded aperture depth.
  for (const side of [-1, 1]) {
    const h = side * half;
    pushFacingQuad(
      solid,
      point(frame, h, y0, inner),
      point(frame, h, y0, outer),
      point(frame, h, y1, outer),
      point(frame, h, y1, inner),
      [-frame.ux * side, 0, -frame.uz * side],
      revealHex,
      0.66,
    );
  }
  pushFacingQuad(
    solid,
    point(frame, -half, y1, inner),
    point(frame, half, y1, inner),
    point(frame, half, y1, outer),
    point(frame, -half, y1, outer),
    [0, -1, 0],
    revealHex,
    0.58,
  );
  if (options.includeBottomReveal !== false) {
    pushFacingQuad(
      solid,
      point(frame, -half, y0, inner),
      point(frame, half, y0, inner),
      point(frame, half, y0, outer),
      point(frame, -half, y0, outer),
      [0, 1, 0],
      revealHex,
      0.72,
    );
  }

  if (options.includeGlazing !== false && options.glassHex !== undefined) {
    pushOpeningPlanePanel(glazing, frame, -half, half, y0, y1, inner, options.glassHex, options.glassTint ?? 0.94);
  }
  if (options.sashBars !== false) {
    const sashZ = planes.sashFaceOffsetMeters;
    const verticalBarWidth = Math.min(0.055, width * 0.055);
    pushOpeningPlaneStrip(solid, frame, 0, y0 + 0.035, 0, y1 - 0.035, verticalBarWidth, sashZ, options.trimHex);
    // Split the meeting rail around the vertical bar instead of stacking two
    // coplanar cards at their intersection.
    const railGap = verticalBarWidth * 0.5 + 0.004;
    const railWidth = Math.min(0.052, height * 0.035);
    pushOpeningPlaneStrip(solid, frame, -half + 0.035, centerY, -railGap, centerY, railWidth, sashZ, options.trimHex);
    pushOpeningPlaneStrip(solid, frame, railGap, centerY, half - 0.035, centerY, railWidth, sashZ, options.trimHex);
  }
  if (options.physicalSill !== false) {
    pushProjectingSill(
      solid,
      frame,
      width + trimWidth * 2.4,
      y0 - trimWidth * 1.05,
      y0 - trimWidth * 0.18,
      outer - 0.105,
      outer + 0.045,
      options.masonryHex,
    );
  }
  if (options.physicalLintel !== false) {
    pushProjectingLintel(
      solid,
      frame,
      width + trimWidth * 2.35,
      y1 + trimWidth * 0.08,
      y1 + trimWidth * 1.08,
      outer - 0.09,
      outer + 0.032,
      options.trimHex,
    );
  }
  return planes;
}

/** Arched aperture construction: setback rectangular glazing and a segmented
 * arch head are connected to the proud exterior arch ring by real curved jamb
 * surfaces. The arch ring is plain masonry/trim only; it deliberately does not
 * invent voussoirs or decorative archivolt ornament. */
export function pushArchedApertureRelief(
  solid: GeometrySink,
  glazing: GeometrySink,
  frame: OpeningReliefFrame,
  baseY: number,
  width: number,
  rectangularHeight: number,
  options: ArchedApertureOptions,
): AperturePlanes {
  const planes = resolvePlanes(options);
  const trimWidth = options.trimWidthMeters ?? 0.11;
  const segments = options.archSegments ?? 7;
  const radius = width / 2;
  const springY = baseY + rectangularHeight;
  const inner = planes.glassOffsetMeters;
  const outer = planes.outerMasonryOffsetMeters;
  const half = width / 2;

  if (options.glassHex !== undefined) {
    pushOpeningPlanePanel(glazing, frame, -half, half, baseY, springY, inner, options.glassHex, options.glassTint ?? 0.92);
    const center = point(frame, 0, springY, inner);
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI;
      const a1 = ((segment + 1) / segments) * Math.PI;
      pushFacingTri(
        glazing,
        center,
        point(frame, Math.cos(a0) * radius, springY + Math.sin(a0) * radius, inner),
        point(frame, Math.cos(a1) * radius, springY + Math.sin(a1) * radius, inner),
        [frame.nx, 0, frame.nz],
        options.glassHex,
        options.glassTint ?? 0.92,
      );
    }
  }

  // Straight jambs and curved arch-head reveals are surfaces of thickness,
  // not coplanar colored fills.
  for (const side of [-1, 1]) {
    const h = side * half;
    pushFacingQuad(
      solid,
      point(frame, h, baseY, inner),
      point(frame, h, baseY, outer),
      point(frame, h, springY, outer),
      point(frame, h, springY, inner),
      [-frame.ux * side, 0, -frame.uz * side],
      options.revealHex,
      0.65,
    );
    const innerTrim0 = side < 0 ? -half - trimWidth : half;
    const innerTrim1 = side < 0 ? -half : half + trimWidth;
    pushOpeningPlanePanel(solid, frame, innerTrim0, innerTrim1, baseY - trimWidth * 0.35, springY + 0.015, outer, options.trimHex, 0.96);
  }

  // The sill is a projection, but the opening still owns the horizontal bottom
  // reveal plane connecting sash depth to the exterior aperture edge.
  pushFacingQuad(
    solid,
    point(frame, -half, baseY, inner),
    point(frame, half, baseY, inner),
    point(frame, half, baseY, outer),
    point(frame, -half, baseY, outer),
    [0, 1, 0],
    options.revealHex,
    0.72,
  );

  for (let segment = 0; segment < segments; segment += 1) {
    const a0 = (segment / segments) * Math.PI;
    const a1 = ((segment + 1) / segments) * Math.PI;
    const pInner0 = point(frame, Math.cos(a0) * radius, springY + Math.sin(a0) * radius, inner);
    const pOuter0 = point(frame, Math.cos(a0) * radius, springY + Math.sin(a0) * radius, outer);
    const pInner1 = point(frame, Math.cos(a1) * radius, springY + Math.sin(a1) * radius, inner);
    const pOuter1 = point(frame, Math.cos(a1) * radius, springY + Math.sin(a1) * radius, outer);
    const amid = (a0 + a1) / 2;
    const inwardHorizontal = -Math.cos(amid);
    const radialNormal: Point3 = [
      inwardHorizontal * frame.ux,
      -Math.sin(amid),
      inwardHorizontal * frame.uz,
    ];
    pushFacingQuad(solid, pInner0, pOuter0, pOuter1, pInner1, radialNormal, options.revealHex, 0.62);

    // The ring begins exactly at the reveal edge; perpendicular surfaces may
    // share that construction line without any overlapping coplanar area.
    const ringInner0 = point(frame, Math.cos(a0) * radius, springY + Math.sin(a0) * radius, outer);
    const ringOuter0 = point(frame, Math.cos(a0) * (radius + trimWidth), springY + Math.sin(a0) * (radius + trimWidth), outer);
    const ringInner1 = point(frame, Math.cos(a1) * radius, springY + Math.sin(a1) * radius, outer);
    const ringOuter1 = point(frame, Math.cos(a1) * (radius + trimWidth), springY + Math.sin(a1) * (radius + trimWidth), outer);
    pushFacingQuad(solid, ringInner0, ringOuter0, ringOuter1, ringInner1, [frame.nx, 0, frame.nz], options.trimHex, 0.97);
  }

  if (options.physicalSill !== false) {
    pushProjectingSill(
      solid,
      frame,
      width + trimWidth * 2.25,
      baseY - trimWidth * 0.95,
      baseY - trimWidth * 0.15,
      outer - 0.105,
      outer + 0.045,
      options.masonryHex,
    );
  }
  return planes;
}

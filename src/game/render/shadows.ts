export interface ShadowVector3 {
  x: number;
  y: number;
  z: number;
}

export interface DirectionalShadowBasis {
  right: ShadowVector3;
  up: ShadowVector3;
  forward: ShadowVector3;
}

export interface DirectionalShadowFocusOptions {
  focusX: number;
  focusZ: number;
  focusY?: number;
  lightOffset: ShadowVector3;
  mapSize: number;
  extent: number;
  stepTexels?: number;
}

export interface DirectionalShadowFocusSnap {
  x: number;
  y: number;
  z: number;
  quantum: number;
  texelSize: number;
  basis: DirectionalShadowBasis;
}

function dot(a: ShadowVector3, b: ShadowVector3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(v: ShadowVector3): ShadowVector3 {
  const length = Math.hypot(v.x, v.y, v.z);
  if (length < 1e-8) return { x: 0, y: 0, z: 1 };
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

export function directionalShadowBasis(lightOffset: ShadowVector3): DirectionalShadowBasis {
  const forward = normalize(lightOffset);
  let right = {
    x: forward.z,
    y: 0,
    z: -forward.x,
  };
  if (right.x * right.x + right.y * right.y + right.z * right.z < 1e-8) {
    right = { x: 1, y: 0, z: 0 };
  }
  right = normalize(right);
  const up = normalize({
    x: forward.y * right.z - forward.z * right.y,
    y: forward.z * right.x - forward.x * right.z,
    z: forward.x * right.y - forward.y * right.x,
  });
  return { right, up, forward };
}
export function projectOntoShadowBasis(point: ShadowVector3, basis: DirectionalShadowBasis): { u: number; v: number } {
  return { u: dot(point, basis.right), v: dot(point, basis.up) };
}

export function nearestShadowLatticeIndex(coordinate: number, quantum: number): number {
  return Math.round(coordinate / Math.max(1e-8, quantum));
}

export function shadowLatticeCellExited(coordinate: number, quantum: number, currentIndex: number, hysteresis: number): boolean {
  const center = currentIndex * quantum;
  const margin = quantum * 0.5 + Math.max(0, hysteresis);
  return coordinate > center + margin || coordinate < center - margin;
}

export function snapDirectionalShadowFocus(options: DirectionalShadowFocusOptions): DirectionalShadowFocusSnap {
  const basis = directionalShadowBasis(options.lightOffset);
  const focusY = options.focusY ?? 0;
  const focus = { x: options.focusX, y: focusY, z: options.focusZ };
  const eye = {
    x: focus.x + options.lightOffset.x,
    y: focus.y + options.lightOffset.y,
    z: focus.z + options.lightOffset.z,
  };
  const texelSize = (options.extent * 2) / Math.max(1, options.mapSize);
  const quantum = texelSize * Math.max(1, options.stepTexels ?? 1);
  const projectedEye = projectOntoShadowBasis(eye, basis);
  const snappedU = Math.round(projectedEye.u / quantum) * quantum;
  const snappedV = Math.round(projectedEye.v / quantum) * quantum;
  const deltaU = snappedU - projectedEye.u;
  const deltaV = snappedV - projectedEye.v;
  return {
    x: focus.x + basis.right.x * deltaU + basis.up.x * deltaV,
    y: focus.y + basis.right.y * deltaU + basis.up.y * deltaV,
    z: focus.z + basis.right.z * deltaU + basis.up.z * deltaV,
    quantum,
    texelSize,
    basis,
  };
}

export function directionalShadowSoftnessScale(goldenAmount: number): number {
  const golden = Math.max(0, Math.min(1, goldenAmount));
  return 0.9 + golden * 0.2;
}

export function directionalShadowNormalBiasScale(goldenAmount: number): number {
  const golden = Math.max(0, Math.min(1, goldenAmount));
  return 0.9 + golden * 0.28;
}

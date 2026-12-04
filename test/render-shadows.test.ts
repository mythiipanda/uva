import { describe, expect, it } from "vitest";
import { directionalShadowBasis, projectOntoShadowBasis, snapDirectionalShadowFocus } from "../src/game/render/shadows";

function length(v: { x: number; y: number; z: number }): number {
  return Math.hypot(v.x, v.y, v.z);
}

function dot(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

describe("directional shadow focus snapping", () => {
  it("builds an orthonormal shadow-camera basis from the light offset", () => {
    const basis = directionalShadowBasis({ x: -120, y: 260, z: 90 });
    expect(length(basis.forward)).toBeCloseTo(1, 8);
    expect(length(basis.right)).toBeCloseTo(1, 8);
    expect(length(basis.up)).toBeCloseTo(1, 8);
    expect(dot(basis.forward, basis.right)).toBeCloseTo(0, 8);
    expect(dot(basis.forward, basis.up)).toBeCloseTo(0, 8);
    expect(dot(basis.right, basis.up)).toBeCloseTo(0, 8);
  });

  it("keeps nearby player positions on the same fixed-world shadow texel", () => {
    const options = {
      focusZ: 0,
      lightOffset: { x: 0, y: 300, z: 0 },
      mapSize: 100,
      extent: 100,
      stepTexels: 2,
    };
    const a = snapDirectionalShadowFocus({ ...options, focusX: 1.1 });
    const b = snapDirectionalShadowFocus({ ...options, focusX: 1.2 });
    expect(a.quantum).toBeCloseTo(4, 8);
    expect(b.quantum).toBeCloseTo(4, 8);
    expect(a.x).toBeCloseTo(b.x, 8);
    expect(a.y).toBeCloseTo(b.y, 8);
    expect(a.z).toBeCloseTo(b.z, 8);
  });

  it("advances by exact world-space texel quanta rather than camera distance", () => {
    const options = {
      focusZ: 0,
      lightOffset: { x: 0, y: 300, z: 0 },
      mapSize: 100,
      extent: 100,
      stepTexels: 2,
    };
    const a = snapDirectionalShadowFocus({ ...options, focusX: 1.1 });
    const b = snapDirectionalShadowFocus({ ...options, focusX: 5.1 });
    expect(Math.abs(b.x - a.x)).toBeCloseTo(4, 8);
    expect(Math.abs(b.z - a.z)).toBeLessThan(1e-8);
  });

  it("projects eye and focus identically because the light offset is perpendicular to the image plane", () => {
    const lightOffset = { x: -120, y: 260, z: 90 };
    const basis = directionalShadowBasis(lightOffset);
    const focus = { x: 20, y: 0, z: -14 };
    const eye = { x: focus.x + lightOffset.x, y: focus.y + lightOffset.y, z: focus.z + lightOffset.z };
    const projectedFocus = projectOntoShadowBasis(focus, basis);
    const projectedEye = projectOntoShadowBasis(eye, basis);
    expect(projectedEye.u).toBeCloseTo(projectedFocus.u, 8);
    expect(projectedEye.v).toBeCloseTo(projectedFocus.v, 8);
  });
});

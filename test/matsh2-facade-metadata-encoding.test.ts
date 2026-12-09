import { describe, expect, it } from "vitest";
import { encodeFacadeShaderColorR } from "../src/game/world/architecture/profiles";
import { stableFacadeShaderEncoding } from "../src/game/world/buildings";

function legacyMeta(fields: {
  opening: number;
  material: number;
  confidence: number;
  roofline: number;
  heightQ: number;
  gridQ: number;
  seed: number;
}): number {
  return fields.opening
    + fields.material * 8
    + fields.confidence * 64
    + fields.roofline * 256
    + fields.heightQ * 2048
    + fields.gridQ * 131072
    + fields.seed * 8388608;
}

function decodeDetailCode(code: number): { opening: number; material: number; confidence: number; roofline: number } {
  const roofline = Math.floor(code / 160);
  let remainder = code - roofline * 160;
  const confidence = Math.floor(remainder / 40);
  remainder -= confidence * 40;
  const material = Math.floor(remainder / 8);
  const opening = remainder - material * 8;
  return { opening, material, confidence, roofline };
}

function decodeRedMeta(meta: number): { heightQ: number; gridQ: number; seed: number } {
  let rest = meta;
  const field = (radix: number) => {
    const value = rest % radix;
    rest = (rest - value) / radix;
    return value;
  };
  const heightQ = field(64);
  const gridQ = field(64);
  return { heightQ, gridQ, seed: rest };
}

function decodeV(encodedV: number): { wallMode: number; detailCode: number; y: number } {
  const wallMode = Math.floor((encodedV + 61440) / 65536);
  const bandedY = encodedV - wallMode * 65536;
  const detailCode = Math.floor((48 - bandedY) / 64);
  return { wallMode, detailCode, y: bandedY + detailCode * 64 };
}

describe("MATSH2 stable facade metadata encoding", () => {
  it("round-trips every opening/material/confidence/roofline combination with red metadata below 2^13", () => {
    let cases = 0;
    for (let opening = 0; opening < 8; opening += 1) {
      for (let material = 0; material < 5; material += 1) {
        for (let confidence = 0; confidence < 4; confidence += 1) {
          for (let roofline = 0; roofline < 6; roofline += 1) {
            for (const heightQ of [1, 35, 63]) {
              for (const gridQ of [0, 47, 63]) {
                for (const seed of [0, 1]) {
                  const encoded = stableFacadeShaderEncoding(legacyMeta({ opening, material, confidence, roofline, heightQ, gridQ, seed }));
                  expect(encoded.redMeta).toBeGreaterThanOrEqual(0);
                  expect(encoded.redMeta).toBeLessThan(2 ** 13);
                  expect(Math.fround(encodeFacadeShaderColorR(encoded.redMeta))).toBe(encodeFacadeShaderColorR(encoded.redMeta));
                  expect(decodeDetailCode(encoded.facadeDetailCode)).toEqual({ opening, material, confidence, roofline });
                  expect(decodeRedMeta(encoded.redMeta)).toEqual({ heightQ, gridQ, seed });
                  cases += 1;
                }
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(17280);
  });

  it("keeps detail bands inside facade wall-mode strides across the shipped height range", () => {
    const worstDetailCode = 959;
    for (const detailCode of [0, 6, 47, worstDetailCode]) {
      for (const y of [-1.6, 0, 17.5, 40.7]) {
        for (const wallMode of [0, 1, 2, 3]) {
          const encodedV = y - detailCode * 64 + wallMode * 65536;
          const decoded = decodeV(encodedV);
          expect(decoded.wallMode).toBe(wallMode);
          expect(decoded.detailCode).toBe(detailCode);
          expect(decoded.y).toBeCloseTo(y, 8);
        }
      }
    }
    expect(worstDetailCode * 64 + 40.7).toBeLessThan(65536);
    expect(-(worstDetailCode * 64) - 1.6 + 61440).toBeGreaterThan(0);
  });
});

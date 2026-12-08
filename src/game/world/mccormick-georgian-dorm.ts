import type { Vec2 } from "@/types/world";

export const MCCORMICK_GEORGIAN_DORM_BUILDING_IDS = Object.freeze([
  "w338429403",
  "w44528132",
  "w44528094",
  "w44528657",
  "w44528229",
  "w44528738",
  "w44528235",
  "w338429291",
  "w338429400",
  "w338429292",
] as const);

const MCCORMICK_GEORGIAN_DORM_ID_SET: ReadonlySet<string> = new Set(MCCORMICK_GEORGIAN_DORM_BUILDING_IDS);

export interface MccormickEntranceAnchor {
  osmNodeId: string;
  position: Vec2;
}

export const MCCORMICK_GEORGIAN_DORM_ENTRANCES: Readonly<Record<string, readonly MccormickEntranceAnchor[]>> = Object.freeze({
  w338429403: Object.freeze([
    Object.freeze({ osmNodeId: "n3455073143", position: Object.freeze([-650.5, 87.5] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488227205", position: Object.freeze([-659.3, 70.7] as Vec2) }),
  ]),
  w44528132: Object.freeze([
    Object.freeze({ osmNodeId: "n3488227218", position: Object.freeze([-659.7, 36.3] as Vec2) }),
    Object.freeze({ osmNodeId: "n3455073154", position: Object.freeze([-682, 17.7] as Vec2) }),
  ]),
  w44528094: Object.freeze([
    Object.freeze({ osmNodeId: "n3455072127", position: Object.freeze([-690.2, -29.3] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488232857", position: Object.freeze([-718.6, -32.6] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488232858", position: Object.freeze([-712, -47] as Vec2) }),
  ]),
  w44528657: Object.freeze([
    Object.freeze({ osmNodeId: "n3488227208", position: Object.freeze([-785.6, 45.9] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488227234", position: Object.freeze([-766.7, 24.4] as Vec2) }),
  ]),
  w44528229: Object.freeze([
    Object.freeze({ osmNodeId: "n3455072129", position: Object.freeze([-674.5, -22.2] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488232853", position: Object.freeze([-652.6, -4] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488232854", position: Object.freeze([-646.8, -19.4] as Vec2) }),
  ]),
  w44528738: Object.freeze([
    Object.freeze({ osmNodeId: "n3488251786", position: Object.freeze([-784.7, 101.4] as Vec2) }),
  ]),
  w44528235: Object.freeze([
    Object.freeze({ osmNodeId: "n3455072136", position: Object.freeze([-711.2, 82.2] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488253170", position: Object.freeze([-692.8, 59.7] as Vec2) }),
  ]),
  w338429291: Object.freeze([
    Object.freeze({ osmNodeId: "n3455072135", position: Object.freeze([-738.9, 69.8] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488253203", position: Object.freeze([-736, 41.5] as Vec2) }),
  ]),
  w338429400: Object.freeze([
    Object.freeze({ osmNodeId: "n3455073151", position: Object.freeze([-714, 4.6] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488232850", position: Object.freeze([-742.3, 0.5] as Vec2) }),
  ]),
  w338429292: Object.freeze([
    Object.freeze({ osmNodeId: "n3488251732", position: Object.freeze([-702.1, 136.1] as Vec2) }),
    Object.freeze({ osmNodeId: "n3488265921", position: Object.freeze([-673.5, 139.6] as Vec2) }),
  ]),
});

export function isMccormickGeorgianDorm(buildingId: string): boolean {
  return MCCORMICK_GEORGIAN_DORM_ID_SET.has(buildingId.split(":")[0] ?? buildingId);
}

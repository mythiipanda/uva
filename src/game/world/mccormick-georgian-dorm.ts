import type { Vec2 } from "@/types/world";

export const MCCORMICK_GEORGIAN_DORM_BUILDING_IDS = Object.freeze([
  "w338429403",
  "w44528132",
  "w44528094",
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
});

export function isMccormickGeorgianDorm(buildingId: string): boolean {
  return MCCORMICK_GEORGIAN_DORM_ID_SET.has(buildingId.split(":")[0] ?? buildingId);
}

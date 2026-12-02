export const UVA_BLUE = 0x232d4b;
export const UVA_ORANGE = 0xe57200;

export const BRICK = 0x9c4a38;
export const BRICK_DARK = 0x7d3a2c;
export const TRIM_WHITE = 0xf2ede0;
export const COLUMN_WHITE = 0xf6f1e3;
export const CONCRETE = 0xa9a497;
export const GLASS = 0x6f95a8;
export const ROOF_SLATE = 0x555b63;
export const ROOF_DARK = 0x3f444b;
export const STONE = 0x8f8a80;
export const BRONZE = 0x4c4237;

export const GRASS = 0x557a3d;
export const GRASS_DARK = 0x46652f;
export const GRASS_DRY = 0x77824b;
export const PLAZA = 0xb3a68e;
export const ROAD = 0x474a50;
export const PATH = 0xc4b291;
export const PATH_EDGE = 0x9b8d72;
export const PARKING = 0x54565c;
export const WATER = 0x39698c;
export const WATER_SHORE = 0x74a3a5;
export const WOOD_AREA = 0x4e3d2b;
export const FOREST_EDGE = 0x3a613e;
export const RIDGE_NEAR = 0x47674f;
export const RIDGE_FAR = 0x6f8790;
export const SPORTS = 0x4d7c46;
export const CONSTRUCTION = 0xa08a5a;

export const TREE_TRUNK = 0x5c4630;
export const TREE_CANOPY = 0x59854a;
export const LAMP_DARK = 0x2c2f36;
export const BENCH_WOOD = 0x8a6a45;

export const SKY_PRESETS = {
  dawn: { sky: 0xd8a37a, fog: 0xcf9d80, sun: 0xffc38b, sunIntensity: 1.35, hemi: 0.85, ambient: 0.22 },
  day: { sky: 0x87b7dd, fog: 0xa9c4d8, sun: 0xfff2dd, sunIntensity: 2.35, hemi: 1.15, ambient: 0.3 },
  sunset: { sky: 0xd98a5c, fog: 0xc98a6a, sun: 0xffb066, sunIntensity: 1.7, hemi: 0.9, ambient: 0.24 },
  night: { sky: 0x101828, fog: 0x141d30, sun: 0x8fa7d6, sunIntensity: 0.12, hemi: 0.28, ambient: 0.1 },
} as const;

export type SkyPresetName = keyof typeof SKY_PRESETS;

export const SEASON_TINTS: Record<"spring" | "summer" | "autumn" | "winter", number> = {
  spring: 0x8fbf6a,
  summer: 0x59854a,
  autumn: 0xc46a32,
  winter: 0x7a6a52,
};

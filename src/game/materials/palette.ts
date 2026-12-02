export const UVA_BLUE = 0x232d4b;
export const UVA_ORANGE = 0xe57200;

export const BRICK = 0x9c4a36;
export const BRICK_DARK = 0x783628;
export const TRIM_WHITE = 0xefe8dc;
export const COLUMN_WHITE = 0xf4eddf;
export const CONCRETE = 0xb0aa9d;
export const GLASS = 0x40586a;
export const ROOF_SLATE = 0x4a5058;
export const ROOF_DARK = 0x363c44;
export const STONE = 0x918b7f;
export const BRONZE = 0x4c4237;

export const GRASS = 0x6f9a4a;
export const GRASS_DARK = 0x527139;
export const GRASS_DRY = 0x89915a;
export const PLAZA = 0xb9b2a4;
export const ROAD = 0x4f555c;
export const PATH = 0xb9b2a4;
export const PATH_EDGE = 0x958b78;
export const PARKING = 0x555b62;
export const WATER = 0x416f88;
export const WATER_SHORE = 0x789fa0;
export const WOOD_AREA = 0x584331;
export const FOREST_EDGE = 0x365f3e;
export const RIDGE_NEAR = 0x4d6f5a;
export const RIDGE_FAR = 0x78909a;
export const SPORTS = 0x5d914f;
export const CONSTRUCTION = 0xa08a5a;

export const TREE_TRUNK = 0x584332;
export const TREE_CANOPY = 0x5f8748;
export const LAMP_DARK = 0x2c2f36;
export const BENCH_WOOD = 0x8a6a45;

export const AUTUMN_FOLIAGE = {
  redMaple: 0x983b2a,
  scarletOak: 0x9f5129,
  russetOak: 0x8f5c2e,
  amberMaple: 0xbd772d,
  goldHickory: 0xc49a42,
  lingeringGreen: 0x687641,
} as const;

export const SKY_PRESETS = {
  night: {
    sky: 0x071222,
    mid: 0x10203a,
    fog: 0x17283f,
    horizonSun: 0x1c304a,
    sun: 0x8fa7d6,
    sunIntensity: 0.08,
    hemi: 0.3,
    ambient: 0.07,
    haze: 0.95,
    fogMax: 0.86,
    night: 1,
  },
  dawn: {
    sky: 0x5f8fbd,
    mid: 0x93b5cf,
    fog: 0xb8b4c0,
    horizonSun: 0xf0b784,
    sun: 0xffbe78,
    sunIntensity: 1.35,
    hemi: 0.72,
    ambient: 0.14,
    haze: 1.08,
    fogMax: 0.84,
    night: 0.22,
  },
  morning: {
    sky: 0x6ca5d7,
    mid: 0x9ec5dd,
    fog: 0xbeced3,
    horizonSun: 0xe4c9a4,
    sun: 0xffe4ba,
    sunIntensity: 1.95,
    hemi: 0.9,
    ambient: 0.16,
    haze: 0.92,
    fogMax: 0.82,
    night: 0,
  },
  day: {
    sky: 0x6fa9d8,
    mid: 0x9cc5df,
    fog: 0xb7c9d2,
    horizonSun: 0xd8c8aa,
    sun: 0xffedd0,
    sunIntensity: 2.15,
    hemi: 0.95,
    ambient: 0.15,
    haze: 0.86,
    fogMax: 0.8,
    night: 0,
  },
  afternoon: {
    sky: 0x6b9ecf,
    mid: 0x9bbdd4,
    fog: 0xbbc5c8,
    horizonSun: 0xe0bd91,
    sun: 0xffdfb0,
    sunIntensity: 1.95,
    hemi: 0.88,
    ambient: 0.15,
    haze: 0.95,
    fogMax: 0.82,
    night: 0,
  },
  sunset: {
    sky: 0x536f9f,
    mid: 0x91849f,
    fog: 0xaa98a4,
    horizonSun: 0xf2a661,
    sun: 0xffa95c,
    sunIntensity: 1.35,
    hemi: 0.68,
    ambient: 0.13,
    haze: 1.12,
    fogMax: 0.86,
    night: 0.16,
  },
  dusk: {
    sky: 0x1c2c52,
    mid: 0x35466d,
    fog: 0x5d627c,
    horizonSun: 0xb97865,
    sun: 0xd99a74,
    sunIntensity: 0.45,
    hemi: 0.42,
    ambient: 0.1,
    haze: 1.05,
    fogMax: 0.88,
    night: 0.68,
  },
} as const;

export type SkyPresetName = keyof typeof SKY_PRESETS;

export const SEASON_TINTS: Record<"spring" | "summer" | "autumn" | "winter", number> = {
  spring: 0x83ad5c,
  summer: 0x5f8748,
  autumn: 0xa65d2c,
  winter: 0x6f604d,
};

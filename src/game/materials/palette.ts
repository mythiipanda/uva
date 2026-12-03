export const UVA_BLUE = 0x232d4b;
export const UVA_ORANGE = 0xe57200;

export const BRICK = 0x8f4936;
export const BRICK_DARK = 0x673229;
export const TRIM_WHITE = 0xe4dccf;
export const COLUMN_WHITE = 0xebe3d4;
export const CONCRETE = 0xa9a69b;
export const GLASS = 0x35596a;
export const ROOF_SLATE = 0x38414b;
export const ROOF_DARK = 0x272e36;
export const STONE = 0x8d887d;
export const BRONZE = 0x463d33;

export const GRASS = 0x68824e;
export const GRASS_DARK = 0x4e663c;
export const GRASS_DRY = 0x818753;
export const PLAZA = 0xb4aca0;
export const ROAD = 0x484e55;
export const ROAD_EDGE = 0x3f464d;
export const PATH = 0xb1a894;
export const PATH_BLEND = 0x7b815f;
export const PATH_EDGE = 0x88836f;
export const PARKING = 0x4e545b;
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
  redMaple: 0xb64a32,
  scarletOak: 0xbb5c2b,
  russetOak: 0xaa6832,
  amberMaple: 0xca812f,
  goldHickory: 0xc99a42,
  lingeringGreen: 0x6d7342,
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
    haze: 0.96,
    fogMax: 0.78,
    night: 1,
  },
  dawn: {
    sky: 0x5f8fbd,
    mid: 0x93b5cf,
    fog: 0xc0bac5,
    horizonSun: 0xf0b784,
    sun: 0xffbe78,
    sunIntensity: 1.35,
    hemi: 0.72,
    ambient: 0.14,
    haze: 1.04,
    fogMax: 0.78,
    night: 0.22,
  },
  morning: {
    sky: 0x6ca5d7,
    mid: 0x9ec5dd,
    fog: 0xc4d2d7,
    horizonSun: 0xe4c9a4,
    sun: 0xffe4ba,
    sunIntensity: 2.0,
    hemi: 0.86,
    ambient: 0.15,
    haze: 1.0,
    fogMax: 0.72,
    night: 0,
  },
  day: {
    sky: 0x6fa9d8,
    mid: 0x9cc5df,
    fog: 0xc0cfd7,
    horizonSun: 0xd8c8aa,
    sun: 0xffedd0,
    sunIntensity: 2.22,
    hemi: 0.89,
    ambient: 0.14,
    haze: 0.95,
    fogMax: 0.7,
    night: 0,
  },
  afternoon: {
    sky: 0x6b9ecf,
    mid: 0x9bbdd4,
    fog: 0xc1cacc,
    horizonSun: 0xe0bd91,
    sun: 0xffdfb0,
    sunIntensity: 2.02,
    hemi: 0.83,
    ambient: 0.14,
    haze: 1.02,
    fogMax: 0.73,
    night: 0,
  },
  sunset: {
    sky: 0x536f9f,
    mid: 0x91849f,
    fog: 0xaa98a4,
    horizonSun: 0xf2a661,
    sun: 0xff9f4e,
    sunIntensity: 1.43,
    hemi: 0.64,
    ambient: 0.12,
    haze: 1.02,
    fogMax: 0.78,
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
    haze: 1.02,
    fogMax: 0.8,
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

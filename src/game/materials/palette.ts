export const UVA_BLUE = 0x232d4b;
export const UVA_ORANGE = 0xe57200;

export const BRICK = 0x955141;
export const BRICK_DARK = 0x6a3c34;
// Exact positive semantic routing keys for measured central unit-paved
// footways. They remain close to the legacy paver family for any unkeyed
// fallback, but the target field itself is replaced by negative-red path-local
// metadata before shading; the mortar key identifies only target joint ribbons.
export const CENTRAL_UNIT_PAVER_FIELD_KEY = 0x874f47;
export const CENTRAL_UNIT_PAVER_MORTAR_KEY = 0x5e3c38;
// Exact-owner routing keys for the two directly evidenced central herringbone
// pilot ways. They are semantic ownership keys only: dimensions and physical
// construction continue to come from the existing runtime lattice, while the
// negative-red metadata subtype below prevents width/lattice coincidences on
// other central ways from activating herringbone.
export const CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY = 0x895048;
export const CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY = 0x633f39;
export const TRIM_WHITE = 0xe4dccf;
export const COLUMN_WHITE = 0xebe3d4;
export const CONCRETE = 0xa29e92;
export const GLASS = 0x415d66;
export const ROOF_SLATE = 0x46515a;
export const ROOF_DARK = 0x323a42;
export const STONE = 0x8d887d;
export const BRONZE = 0x463d33;

export const GRASS = 0x6f9a4a;
export const GRASS_DARK = 0x4f713f;
export const GRASS_DRY = 0x858a55;
// Exact positive semantic keys for the New Cabell courtyard shrub layer.
// These are deliberately darker/olive than the mown-turf family so the shader
// can exclude woody planting from turf compression and apply leaf-cluster
// detail only inside the courtyard envelope.
export const NEW_CABELL_COURTYARD_PLANT_LOW = 0x435635;
export const NEW_CABELL_COURTYARD_PLANT_MID = 0x4c603b;
export const NEW_CABELL_COURTYARD_PLANT_HIGH = 0x576a43;
export const NEW_CABELL_COURTYARD_PLANT_DORMANT = 0x6a633f;
export const PLAZA = 0xaea593;
export const ROAD = 0x484e55;
export const ROAD_EDGE = 0x3f464d;
export const PATH = 0xa69f8c;
export const PATH_BLEND = 0x707a58;
export const PATH_EDGE = 0x81806c;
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
export const TREE_CANOPY = 0x688052;
export const LAMP_DARK = 0x2c2f36;
export const BENCH_WOOD = 0x8a6a45;

export const AUTUMN_FOLIAGE = {
  redMaple: 0xae5038,
  scarletOak: 0xb26135,
  russetOak: 0xa56b38,
  amberMaple: 0xc0863a,
  goldHickory: 0xc29848,
  lingeringGreen: 0x6d7448,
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
    fogMax: 0.74,
    night: 1,
  },
  dawn: {
    sky: 0x5f8fbd,
    mid: 0x93b5cf,
    fog: 0xc6baae,
    horizonSun: 0xf4ac72,
    sun: 0xffbe78,
    sunIntensity: 1.35,
    hemi: 0.82,
    ambient: 0.17,
    haze: 1.04,
    fogMax: 0.73,
    night: 0,
  },
  morning: {
    sky: 0x76a5ca,
    mid: 0xa5c5d6,
    fog: 0xc4d2d7,
    horizonSun: 0xe4c9a4,
    sun: 0xffe4ba,
    sunIntensity: 1.74,
    hemi: 1.04,
    ambient: 0.19,
    haze: 1.0,
    fogMax: 0.72,
    night: 0,
  },
  day: {
    sky: 0x7ca8c9,
    mid: 0xa9c3d3,
    fog: 0xc3cfd2,
    horizonSun: 0xd8c8aa,
    sun: 0xffedd0,
    sunIntensity: 1.72,
    hemi: 1.08,
    ambient: 0.19,
    haze: 0.95,
    fogMax: 0.72,
    night: 0,
  },
  afternoon: {
    sky: 0x789dbc,
    mid: 0xa6bcc9,
    fog: 0xc4c9c8,
    horizonSun: 0xe0bd91,
    sun: 0xffdfb0,
    sunIntensity: 1.68,
    hemi: 1.0,
    ambient: 0.18,
    haze: 1.02,
    fogMax: 0.73,
    night: 0,
  },
  sunset: {
    sky: 0x50668f,
    mid: 0x918d9d,
    fog: 0xb99b8d,
    horizonSun: 0xff8f42,
    sun: 0xff9240,
    sunIntensity: 1.42,
    hemi: 0.84,
    ambient: 0.17,
    haze: 1.02,
    fogMax: 0.74,
    night: 0,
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
    fogMax: 0.74,
    night: 0.68,
  },
} as const;

export type SkyPresetName = keyof typeof SKY_PRESETS;

export const SEASON_TINTS: Record<"spring" | "summer" | "autumn" | "winter", number> = {
  spring: 0x83ad5c,
  summer: 0x688052,
  autumn: 0xa65d2c,
  winter: 0x6f604d,
};

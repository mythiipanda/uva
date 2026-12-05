import type { Vec2 } from "@/types/world";

export const OHILL_FALSE_OBSERVATORY_CANDIDATE_ID = "w44528715";
export const MCCORMICK_OBSERVATORY_OSM_WAY_ID = "w673015937";

/**
 * OpenStreetMap way 673015937 (Leander McCormick Observatory), projected into
 * the production world's Rotunda-centered meter frame and quantized to the
 * same decimeter grid as imported world geometry. The lane-base production snapshot
 * omitted this way; the pinned compiler input now imports it. This constant remains
 * reconstruction evidence and bounds scoping for the authored visual treatment.
 */
export const MCCORMICK_OBSERVATORY_OSM_FOOTPRINT: readonly Vec2[] = [
  [-1662.5, 320.8],
  [-1665.2, 320.4],
  [-1667.5, 318.9],
  [-1669.1, 316.7],
  [-1669.7, 314.0],
  [-1669.3, 311.3],
  [-1667.8, 308.9],
  [-1665.7, 307.4],
  [-1665.7, 306.5],
  [-1665.7, 304.8],
  [-1668.1, 304.8],
  [-1668.1, 296.9],
  [-1670.7, 298.4],
  [-1682.8, 298.4],
  [-1682.8, 291.0],
  [-1670.8, 291.0],
  [-1670.8, 294.8],
  [-1667.9, 294.8],
  [-1667.9, 290.4],
  [-1657.8, 290.4],
  [-1657.8, 305.2],
  [-1659.9, 305.2],
  [-1659.9, 307.3],
  [-1657.8, 308.6],
  [-1656.2, 310.9],
  [-1655.6, 313.6],
  [-1656.1, 316.3],
  [-1657.5, 318.6],
  [-1659.8, 320.2],
] as const;

export const MCCORMICK_DRUM_CENTER: readonly [number, number] = [-1662.65, 314.05];

export type OHillObservatoryEvidenceClass = "measured" | "derived" | "inferred" | "authored-design";

export interface OHillObservatoryEvidenceItem {
  id: string;
  classification: OHillObservatoryEvidenceClass;
  statement: string;
  source: {
    label: string;
    url?: string;
    objectId?: string;
    license?: string;
  };
  limitations: readonly string[];
}

export const MCCORMICK_OBSERVATORY_EVIDENCE: readonly OHillObservatoryEvidenceItem[] = [
  {
    id: "false-candidate-is-omerf",
    classification: "derived",
    statement:
      "OpenStreetMap way w44528715, mismatched as the observatory-hill building candidate at the lane base, is tagged 'Observatory Mountain Engineering Research Facility' at 675 Old Reservoir Road. Its 60.5 m by 44.2 m complex footprint is evidence for that later research facility or an aggregation of its wings, not for the 1884 McCormick Observatory massing.",
    source: {
      label: "OpenStreetMap way 44528715 tags and geometry, cross-checked against the production snapshot",
      objectId: OHILL_FALSE_OBSERVATORY_CANDIDATE_ID,
      url: "https://www.openstreetmap.org/way/44528715",
      license: "Open Database License 1.0",
    },
    limitations: [
      "The way remains a real building in the landscape; this audit rejects only its use as McCormick Observatory evidence.",
      "Its exact height, roof profile, and detailed facade treatment are not measured by this lane.",
    ],
  },
  {
    id: "omerf-concrete-character",
    classification: "measured",
    statement:
      "The Observatory Mountain Engineering Research Facility is the decommissioned 1960 nuclear-reactor building, carved into the hillside and fortified with concrete seven feet thick. The lane therefore renders w44528715 as a restrained concrete utilitarian service mass rather than brick observatory architecture.",
    source: {
      label: "UVA Engineering, 'Reacting To History' (2019)",
      url: "https://engineering.virginia.edu/news-events/news/reacting-history",
    },
    limitations: [
      "The article establishes concrete construction but not exterior color, exact height, roof profile, or current facade openings.",
    ],
  },
  {
    id: "true-observatory-osm-footprint",
    classification: "derived",
    statement:
      "OpenStreetMap way w673015937 is tagged Leander McCormick Observatory, man_made=observatory, operator University of Virginia Department of Astronomy, and wikidata Q947962. Its projected outline is compact (about 27.2 m by 30.4 m) and contains a southern circular drum plus rectangular northern/western additions.",
    source: {
      label: "OpenStreetMap way 673015937 geometry and tags transformed into the production world frame",
      objectId: MCCORMICK_OBSERVATORY_OSM_WAY_ID,
      url: "https://www.openstreetmap.org/way/673015937",
      license: "Open Database License 1.0",
    },
    limitations: [
      "The way is a roof/building outline rather than a measured facade elevation.",
      "The pinned compiler input now imports this way; the runtime reconstruction still carries the transformed outline for authored visual ownership and regression-lane bounds scoping.",
    ],
  },
  {
    id: "dome-diameter-and-apertures",
    classification: "measured",
    statement:
      "The McCormick dome is documented as 45 feet in diameter and as a Warner and Swasey rotating metal dome with three six-foot apertures.",
    source: {
      label: "National Register updated nomination and UVA Department of Astronomy building history",
      url: "https://www.dhr.virginia.gov/wp-content/uploads/2018/04/002-1759_McCormickObservatory_2006_Update_NRHP_final.pdf",
    },
    limitations: [
      "Aperture orientation is not fixed evidence because the dome rotates; rendered slit azimuths are an authored static state.",
    ],
  },
  {
    id: "round-brick-drum-and-romanesque-details",
    classification: "measured",
    statement:
      "The 1884 observatory is a round brick Romanesque Revival dome room with alternating blind and fenestrated round-headed arches separated by large stone-trimmed buttresses; eight double-hung arched windows serve the dome room.",
    source: {
      label: "National Register nomination detailed description",
      url: "https://www.dhr.virginia.gov/wp-content/uploads/2018/04/002-1759_McCormickObservatory_2004_NRHP_final.pdf",
    },
    limitations: [
      "The nomination gives counts and construction character but not a complete exterior bay-by-bay elevation after later additions.",
    ],
  },
  {
    id: "original-plan-dimensions",
    classification: "measured",
    statement:
      "The 1882 Wilson Brothers blueprint labels the circular hall with approximately 40 ft 8 in and 39 ft diameters and radial lines at 18 ft, 19 ft, 19 ft 6 in, and 20 ft 4 in, supporting a masonry drum smaller than the 45 ft metal dome.",
    source: {
      label: "Wilson Brothers 1882 Leander McCormick Observatory plan, University of Virginia Special Collections via Encyclopedia Virginia",
      url: "https://encyclopediavirginia.org/blueprint/",
    },
    limitations: [
      "The scanned handwriting is not a modern dimensioned CAD drawing; small diameter differences are not over-resolved in the model.",
    ],
  },
  {
    id: "brick-material-and-metal-dome",
    classification: "measured",
    statement:
      "Historic and current exterior references show red/common-bond brick masonry, light stone trim at buttress caps and entrance surround, and a light weathered metal dome with radial panel seams.",
    source: {
      label: "DHR exterior photograph, Wikimedia Commons exterior references, and UVA Today dome-construction documentation",
      url: "https://news.virginia.edu/content/observatory-work-showcases-historic-construction-landmark-building",
    },
    limitations: [
      "Low-poly vertex colors do not attempt brick-unit texture, galvanized-metal roughness, or photographic weathering.",
    ],
  },
  {
    id: "vertical-proportions",
    classification: "inferred",
    statement:
      "Drum wall height, dome rise, wing eave heights, and chimney height are proportioned from exterior photographs, the two-level OSM tag, and the documented 45 ft dome diameter. They are not represented as surveyed elevations.",
    source: {
      label: "Visual proportion reading of public exterior references constrained by OSM level=2",
      objectId: MCCORMICK_OBSERVATORY_OSM_WAY_ID,
    },
    limitations: [
      "No laser scan or elevation drawing was available for exact current heights.",
    ],
  },
  {
    id: "rear-and-occluded-surfaces",
    classification: "inferred",
    statement:
      "Northern and western addition surfaces, occluded drum bays, rear roof planes, and the exact current entrance bay are reconstructed only where constrained by the OSM outline and public photographs; unseen faces remain simplified assumptions.",
    source: {
      label: "Open-design assumptions after reference decoding",
    },
    limitations: [
      "No interior, telescope, dome rotation mechanism, or hidden rear facade detail is claimed.",
    ],
  },
  {
    id: "restrained-low-poly-presentation",
    classification: "authored-design",
    statement:
      "The reconstruction uses deterministic low-poly merged geometry: cylindrical drum segments, stepped buttress masses, arched window cards, a segmented metal dome, three slit seams, restrained wing windows, one entrance surround, and one chimney.",
    source: {
      label: "Lane authored design within UVA Simulator material and budget conventions",
    },
    limitations: [
      "Architectural ornament is selectively represented for walking-scale and silhouette legibility rather than copied as noise or fake measured micro-detail.",
    ],
  },
] as const;

export const MCCORMICK_OBSERVATORY_FACT_SUMMARY = {
  measured: ["45 ft dome diameter", "three 6 ft dome apertures", "round brick dome room", "eight arched dome-room windows", "blueprint drum diameters/radii", "OMERF fortified-concrete construction"],
  derived: ["OSM way identity audit", "true observatory compact footprint and placement", "false w44528715/OMERF candidate rejection"],
  inferred: ["unmeasured heights", "current occluded/rear surfaces", "static slit orientation", "simplified entrance placement"],
  authoredDesign: ["low-poly detail reduction", "flat/low-slope addition roof simplification", "selective bay representation"],
} as const;

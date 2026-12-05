import type { LandmarkCategory, RoofKind, Vec2, WorldLandmark } from "../../src/types/world";
import type { OsmElement } from "./osm";
import { elementKey } from "./osm";

export interface LandmarkMatch {
  type?: OsmElement["type"];
  id?: number;
  name?: RegExp;
}

export interface LandmarkSpec {
  id: string;
  name: string;
  category: LandmarkCategory;
  radius: number;
  description: string;
  hidden?: boolean;
  match: LandmarkMatch[];
  fallback?: { lat: number; lon: number };
  preferFallback?: boolean;
  roofOverride?: RoofKind;
  dropDuplicates?: boolean;
  linkBuildings?: boolean;
}

function romanMatcher(roman: string): RegExp {
  return new RegExp(`^pavil{1,2}ion\\s+${roman}$`, "i");
}

export const LANDMARKS: LandmarkSpec[] = [
  {
    id: "rotunda",
    name: "Rotunda",
    category: "core",
    radius: 45,
    description: "Jefferson's domed centerpiece of the Academical Village, crown of the Lawn.",
    match: [{ type: "relation", id: 4809573 }, { name: /^the rotunda$|^rotunda$/i }],
    fallback: { lat: 38.03564, lon: -78.50339 },
    roofOverride: "dome",
    dropDuplicates: true,
  },
  {
    id: "the-lawn",
    name: "The Lawn",
    category: "core",
    radius: 140,
    description: "The terraced green heart of the Academical Village, framed by colonnades.",
    match: [{ name: /^the lawn$/i }],
    fallback: { lat: 38.0339, lon: -78.5035 },
  },
  {
    id: "pavilion-i",
    name: "Pavilion I",
    category: "core",
    radius: 20,
    description: "West Lawn pavilion, first of Jefferson's ten architectural essays.",
    match: [{ name: romanMatcher("I") }],
    fallback: { lat: 38.03554, lon: -78.50393 },
  },
  {
    id: "pavilion-ii",
    name: "Pavilion II",
    category: "core",
    radius: 20,
    description: "East Lawn pavilion facing the garden walls.",
    match: [{ name: romanMatcher("II") }],
    fallback: { lat: 38.03528, lon: -78.50314 },
  },
  {
    id: "pavilion-iii",
    name: "Pavilion III",
    category: "core",
    radius: 20,
    description: "West Lawn pavilion with its own garden behind the serpentine wall.",
    match: [{ name: romanMatcher("III") }],
    fallback: { lat: 38.0353, lon: -78.50403 },
  },
  {
    id: "pavilion-iv",
    name: "Pavilion IV",
    category: "core",
    radius: 20,
    description: "East Lawn pavilion along the colonnade.",
    match: [{ name: romanMatcher("IV") }],
    fallback: { lat: 38.03505, lon: -78.50326 },
  },
  {
    id: "pavilion-v",
    name: "Pavilion V",
    category: "core",
    radius: 20,
    description: "West Lawn pavilion, where Edgar Allan Poe's room sits steps away.",
    match: [{ name: romanMatcher("V") }],
    fallback: { lat: 38.03498, lon: -78.50424 },
  },
  {
    id: "pavilion-vi",
    name: "Pavilion VI",
    category: "core",
    radius: 20,
    description: "East Lawn pavilion with Italianate details.",
    match: [{ name: romanMatcher("VI") }],
    fallback: { lat: 38.03471, lon: -78.50344 },
  },
  {
    id: "pavilion-vii",
    name: "Pavilion VII",
    category: "core",
    radius: 20,
    description: "West Lawn pavilion, the Colonnade Club.",
    match: [{ name: romanMatcher("VII") }],
    fallback: { lat: 38.03465, lon: -78.50452 },
  },
  {
    id: "pavilion-viii",
    name: "Pavilion VIII",
    category: "core",
    radius: 20,
    description: "East Lawn pavilion of brick and white trim.",
    match: [{ name: romanMatcher("VIII") }],
    fallback: { lat: 38.03434, lon: -78.5036 },
  },
  {
    id: "pavilion-ix",
    name: "Pavilion IX",
    category: "core",
    radius: 20,
    description: "West Lawn pavilion near the south end of the Lawn.",
    match: [{ name: romanMatcher("IX") }],
    fallback: { lat: 38.03421, lon: -78.50461 },
  },
  {
    id: "pavilion-x",
    name: "Pavilion X",
    category: "core",
    radius: 20,
    description: "East Lawn pavilion closing the colonnade.",
    match: [{ name: romanMatcher("X") }],
    fallback: { lat: 38.03395, lon: -78.50383 },
  },
  {
    id: "old-cabell-hall",
    name: "Old Cabell Hall",
    category: "academic",
    radius: 45,
    description: "The grand southern terminus of the Lawn.",
    match: [{ name: /^old cabell hall$/i }],
    fallback: { lat: 38.03289, lon: -78.50487 },
  },
  {
    id: "new-cabell-hall",
    name: "New Cabell Hall",
    category: "academic",
    radius: 45,
    description: "Classrooms and lecture halls facing the south Lawn.",
    match: [{ name: /^new cabell hall$/i }],
    fallback: { lat: 38.03265, lon: -78.50504 },
  },
  {
    id: "shannon-library",
    name: "Shannon Library",
    category: "academic",
    radius: 55,
    description: "The University's main library, formerly Alderman, on McCormick Road.",
    match: [{ type: "relation", id: 4866579 }, { name: /^shannon library$|^alderman library$/i }],
    fallback: { lat: 38.0363, lon: -78.5058 },
  },
  {
    id: "memorial-to-enslaved-laborers",
    name: "Memorial to Enslaved Laborers",
    category: "memorial",
    radius: 35,
    description: "A circular stone memorial honoring the enslaved people who built the University.",
    match: [{ name: /memorial to enslaved laborers/i }],
    fallback: { lat: 38.0354, lon: -78.5014 },
  },
  {
    id: "beta-bridge",
    name: "Beta Bridge",
    category: "student-life",
    radius: 35,
    description: "The endlessly repainted railroad bridge on Rugby Road.",
    match: [{ name: /^beta bridge$/i }],
    fallback: { lat: 38.0396, lon: -78.5019 },
  },
  {
    id: "newcomb-hall",
    name: "Newcomb Hall",
    category: "student-life",
    radius: 45,
    description: "The student union at the center of Grounds.",
    match: [{ name: /^newcomb hall$/i }],
    fallback: { lat: 38.0359, lon: -78.5062 },
  },
  {
    id: "mcintire-amphitheatre",
    name: "McIntire Amphitheatre",
    category: "academic",
    radius: 40,
    description: "The open-air amphitheatre tucked beside the Lawn.",
    match: [{ name: /mcintire amphitheatre/i }],
    fallback: { lat: 38.0331, lon: -78.5056 },
  },
  {
    id: "fralin-museum",
    name: "The Fralin Museum of Art",
    category: "academic",
    radius: 35,
    description: "The University's art museum on Rugby Road.",
    match: [{ name: /fralin museum/i }],
    fallback: { lat: 38.0377, lon: -78.5029 },
  },
  {
    id: "memorial-gymnasium",
    name: "Memorial Gymnasium",
    category: "athletics",
    radius: 40,
    description: "Historic gymnasium on Emmet Street, built as a war memorial.",
    match: [{ name: /memorial gymnasium/i }],
    fallback: { lat: 38.0359, lon: -78.5068 },
  },
  {
    id: "rice-hall",
    name: "Rice Hall",
    category: "academic",
    radius: 35,
    description: "Home of the School of Engineering's information technology programs.",
    match: [{ name: /^rice hall$/i }],
    fallback: { lat: 38.0312, lon: -78.5107 },
  },
  {
    id: "scott-stadium",
    name: "Scott Stadium",
    category: "athletics",
    radius: 140,
    description: "The Carl Smith Center football stadium, home of the Cavaliers.",
    match: [{ name: /scott stadium/i }],
    fallback: { lat: 38.0313, lon: -78.5138 },
  },
  {
    id: "john-paul-jones-arena",
    name: "John Paul Jones Arena",
    category: "athletics",
    radius: 120,
    description: "The big concrete bowl for Cavalier basketball and concerts.",
    match: [{ name: /john paul jones arena/i }],
    fallback: { lat: 38.0458, lon: -78.5069 },
  },
  {
    id: "davenport-field",
    name: "Davenport Field",
    category: "athletics",
    radius: 90,
    description: "Baseball at Disharoon Park on the western edge of Grounds.",
    match: [{ name: /davenport field/i }],
    fallback: { lat: 38.0327, lon: -78.5185 },
  },
  {
    id: "aquatic-fitness-center",
    name: "Aquatic and Fitness Center",
    category: "athletics",
    radius: 60,
    description: "The gleaming AFC pool and fitness complex on Whitehead Road.",
    match: [{ name: /^aquatic and fitness center$/i }],
    fallback: { lat: 38.0329, lon: -78.5135 },
  },
  {
    id: "the-corner",
    name: "The Corner",
    category: "student-life",
    radius: 90,
    description: "The strip of shops and restaurants along University Avenue.",
    match: [{ name: /^the corner$/i }],
    fallback: { lat: 38.0378, lon: -78.5003 },
  },
  {
    id: "madison-bowl",
    name: "Madison Bowl",
    category: "nature",
    radius: 80,
    description: "The sunken lawn behind Madison Hall, a favorite sledding hill.",
    match: [{ name: /^madison bowl$/i }],
    fallback: { lat: 38.0386, lon: -78.5028 },
  },
  {
    id: "observatory-hill",
    name: "Observatory Hill",
    category: "nature",
    radius: 130,
    description: "O-Hill, crowned by McCormick Observatory west of central Grounds.",
    match: [{ type: "way", id: 673015937 }],
    fallback: { lat: 38.03281885375494, lon: -78.5223529845764 },
    preferFallback: true,
    linkBuildings: false,
  },
];

export const REQUIRED_LANDMARK_IDS: readonly string[] = LANDMARKS.map((spec) => spec.id);

export interface LandmarkResolution {
  id: string;
  source: "osm" | "fallback" | "missing";
  detail: string;
}

export interface ResolvedLandmarks {
  landmarks: WorldLandmark[];
  buildingLinks: Map<string, string>;
  dropElements: Set<string>;
  resolutions: LandmarkResolution[];
}

export interface LatLonCentroidIndex {
  centroidOf(key: string): { lat: number; lon: number } | undefined;
}

export function matchElements(spec: LandmarkSpec, elements: Iterable<OsmElement>): OsmElement[] {
  const matched: OsmElement[] = [];
  const seen = new Set<OsmElement>();
  const list = [...elements];
  for (const rule of spec.match) {
    for (const element of list) {
      if (seen.has(element)) continue;
      if (rule.type !== undefined && element.type !== rule.type) continue;
      if (rule.id !== undefined && element.id !== rule.id) continue;
      if (rule.name !== undefined && !rule.name.test(element.tags?.["name"] ?? "")) continue;
      matched.push(element);
      seen.add(element);
    }
  }
  return matched;
}

export function resolveLandmarks(
  specs: LandmarkSpec[],
  elements: OsmElement[],
  centroidOf: (key: string) => { lat: number; lon: number } | undefined,
  project: (lat: number, lon: number) => Vec2,
): ResolvedLandmarks {
  const landmarks: WorldLandmark[] = [];
  const buildingLinks = new Map<string, string>();
  const dropElements = new Set<string>();
  const resolutions: LandmarkResolution[] = [];

  for (const spec of specs) {
    const matched = matchElements(spec, elements);
    const withCentroid = matched
      .map((element) => ({ element, centroid: centroidOf(elementKey(element)) }))
      .filter((entry): entry is { element: OsmElement; centroid: { lat: number; lon: number } } => entry.centroid !== undefined);

    let position: Vec2 | undefined;
    let source: LandmarkResolution["source"] = "missing";
    let detail = "no OSM match and no fallback";

    if (spec.preferFallback && spec.fallback) {
      position = project(spec.fallback.lat, spec.fallback.lon);
      source = "fallback";
      detail = `curated coordinate ${spec.fallback.lat},${spec.fallback.lon}`;
    }
    if (position === undefined && withCentroid.length > 0) {
      const best = withCentroid[0];
      if (best) {
        position = project(best.centroid.lat, best.centroid.lon);
        source = "osm";
        detail = `${best.element.type}/${best.element.id}${withCentroid.length > 1 ? ` (+${withCentroid.length - 1} more matches)` : ""}`;
      }
    }
    if (position === undefined && spec.fallback) {
      position = project(spec.fallback.lat, spec.fallback.lon);
      source = "fallback";
      detail = `curated coordinate ${spec.fallback.lat},${spec.fallback.lon}`;
    }
    if (position === undefined) {
      resolutions.push({ id: spec.id, source, detail });
      continue;
    }

    const buildingCandidates = matched.filter(
      (element) => element.type !== "node" && element.tags?.["building"] !== undefined,
    );
    let keep = buildingCandidates[0];
    for (const candidate of buildingCandidates) {
      const keepScore = keep?.type === "relation" ? 1 : 0;
      const candidateScore = candidate.type === "relation" ? 1 : 0;
      if (!keep || candidateScore > keepScore || (candidateScore === keepScore && (candidate.geometry?.length ?? 0) > (keep.geometry?.length ?? 0))) {
        keep = candidate;
      }
    }
    if (keep && spec.linkBuildings !== false) {
      buildingLinks.set(elementKey(keep), spec.id);
      if (spec.dropDuplicates) {
        for (const candidate of buildingCandidates) {
          if (candidate !== keep) dropElements.add(elementKey(candidate));
        }
      }
    }

    const landmark: WorldLandmark = {
      id: spec.id,
      name: spec.name,
      position,
      radius: spec.radius,
      category: spec.category,
      description: spec.description,
    };
    if (spec.hidden) landmark.hidden = true;
    landmarks.push(landmark);
    resolutions.push({ id: spec.id, source, detail });
  }

  return { landmarks, buildingLinks, dropElements, resolutions };
}

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OsmElement, OverpassResult } from "./osm";

export const WORLD_BBOX = { south: 38.02, west: -78.522, north: 38.052, east: -78.49 } as const;
export const BBOX_QUERY = `${WORLD_BBOX.south},${WORLD_BBOX.west},${WORLD_BBOX.north},${WORLD_BBOX.east}`;

export const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
] as const;

export interface Dataset {
  name: string;
  file: string;
  selectors: string[];
}

const DATASET_SELECTORS: Record<string, string[]> = {
  buildings: ['way["building"]', 'relation["building"]', 'way["building:part"]', 'relation["building:part"]'],
  roads: [
    'way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|road|service)$"]',
  ],
  paths: ['way["highway"~"^(footway|path|cycleway|pedestrian|steps|track|bridleway|corridor|sidewalk|crossing)$"]'],
  "landuse-leisure-natural": [
    'way["landuse"]',
    'relation["landuse"]',
    'way["leisure"]',
    'relation["leisure"]',
    'way["natural"]',
    'relation["natural"]',
    'node["natural"~"^(peak|tree|wood|scrub)$"]',
  ],
  water: ['way["waterway"]', 'relation["waterway"]', 'way["water"]', 'relation["water"]', 'node["natural"="water"]'],
  trees: ['node["natural"="tree"]', 'way["natural"="tree"]', 'node["natural"="tree_row"]', 'way["natural"="tree_row"]'],
  barriers: ['way["barrier"]', 'node["barrier"]', 'relation["barrier"]', 'way["railway"="rail"]'],
  "transit-stops": [
    'node["highway"="bus_stop"]',
    'node["public_transport"]',
    'way["public_transport"]',
    'node["railway"~"^(station|halt|tram_stop)$"]',
  ],
  entrances: ['node["entrance"]', 'way["entrance"]'],
  pois: ['node["amenity"]', 'way["amenity"]', 'node["shop"]', 'way["shop"]', 'node["tourism"]', 'way["tourism"]', 'node["office"]', 'way["office"]', 'node["craft"]', 'way["craft"]'],
  "memorials-art": [
    'node["historic"]',
    'way["historic"]',
    'relation["historic"]',
    'node["artwork_type"]',
    'way["artwork_type"]',
    'node["memorial"]',
    'way["memorial"]',
    'node["man_made"~"^(statue|sculpture|obelisk|plaque|cross|cannon)$"]',
    'way["man_made"~"^(statue|sculpture|obelisk|plaque|cross|cannon|bridge)$"]',
  ],
  "play-sport": [
    'way["sport"]',
    'node["sport"]',
    'way["leisure"~"^(playground|sports_centre|pitch|stadium|swimming_pool|track|fitness_station|golf_course)$"]',
    'node["leisure"="playground"]',
  ],
  "parking-misc": [
    'way["amenity"~"^(parking|parking_space)$"]',
    'node["amenity"~"^(bicycle_parking|bench|drinking_water|fountain|waste_basket|recycling|charging_station)$"]',
    'node["highway"="street_lamp"]',
    'node["emergency"]',
  ],
  "named-landmarks": [
    'nwr["name"~"Rotunda|Cabell|Shannon|Alderman|Scott Stadium|John Paul Jones|Observatory|Beta|Memorial to Enslaved|The Lawn|Corner|Newcomb|Amphitheatre|Fralin|Memorial Gymnasium|Davenport|Madison|McIntire|Rice Hall|Aquatic",i]',
  ],
};

export const DATASETS: Dataset[] = Object.entries(DATASET_SELECTORS).map(([name, selectors]) => ({
  name,
  file: `osm-${name}.json`,
  selectors,
}));

export interface FetchOptions {
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  endpoints?: readonly string[];
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function bboxTiles(tilesPerAxis = 2): string[] {
  const { south, west, north, east } = WORLD_BBOX;
  const latStep = (north - south) / tilesPerAxis;
  const lonStep = (east - west) / tilesPerAxis;
  const tiles: string[] = [];
  for (let row = 0; row < tilesPerAxis; row += 1) {
    for (let col = 0; col < tilesPerAxis; col += 1) {
      const s = south + row * latStep;
      const w = west + col * lonStep;
      tiles.push(`${s},${w},${s + latStep},${w + lonStep}`);
    }
  }
  return tiles;
}

export function buildQuery(selectors: string[], bbox = BBOX_QUERY): string {
  const body = selectors.map((selector) => `  ${selector};`).join("\n");
  return `[out:json][timeout:120][bbox:${bbox}];\n(\n${body}\n);\nout geom;\n`;
}

export async function fetchOverpass(query: string, options: FetchOptions = {}): Promise<OverpassResult> {
  const endpoints = options.endpoints ?? OVERPASS_ENDPOINTS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? 150_000;
  const maxAttempts = options.maxAttempts ?? Math.max(6, endpoints.length * 2);
  const baseDelayMs = options.baseDelayMs ?? 1500;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const endpoint = endpoints[attempt % endpoints.length];
    if (!endpoint) break;
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) {
        return (await response.json()) as OverpassResult;
      }
      if (response.status === 429 || response.status === 504 || response.status >= 500) {
        lastError = new Error(`${endpoint} -> HTTP ${response.status}`);
      } else {
        throw new Error(`${endpoint} -> HTTP ${response.status} (non-retryable)`);
      }
    } catch (error) {
      lastError = error;
    }
    const delay = baseDelayMs * 2 ** attempt + Math.random() * baseDelayMs;
    await sleep(delay);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function mergeResults(results: OverpassResult[]): OverpassResult {
  const seen = new Map<string, OsmElement>();
  for (const result of results) {
    for (const element of result.elements ?? []) {
      const key = `${element.type}/${element.id}`;
      if (!seen.has(key)) seen.set(key, element);
    }
  }
  return { elements: [...seen.values()] };
}

export async function loadDataset(
  cacheDir: string,
  dataset: Dataset,
  options: { forceFetch?: boolean; tilesPerAxis?: number; fetch?: FetchOptions; interChunkDelayMs?: number } = {},
): Promise<{ result: OverpassResult; source: "cache" | "fetch"; file: string }> {
  const file = path.join(cacheDir, dataset.file);
  if (!options.forceFetch) {
    try {
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw) as OverpassResult;
      if (Array.isArray(parsed.elements)) {
        return { result: parsed, source: "cache", file };
      }
    } catch {
      // fall through to fetch
    }
  }

  const tiles = bboxTiles(options.tilesPerAxis ?? 2);
  const results: OverpassResult[] = [];
  for (const [index, bbox] of tiles.entries()) {
    if (index > 0) await defaultSleep(options.interChunkDelayMs ?? 1500);
    results.push(await fetchOverpass(buildQuery(dataset.selectors, bbox), options.fetch));
  }
  const merged = mergeResults(results);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify(merged), "utf8");
  return { result: merged, source: "fetch", file };
}

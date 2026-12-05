import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { OsmElement, OverpassResult } from "./osm";

export const OHILL_OBSERVATORY_PINNED_SOURCE_ID = "UVA_OHILL_MCCORMICK_OBSERVATORY_PINNED_OSM_V1";
export const OHILL_OBSERVATORY_INPUT_DIR = path.join("data", "evidence", "ohill-observatory");
export const OHILL_OBSERVATORY_MANIFEST_PATH = path.join(OHILL_OBSERVATORY_INPUT_DIR, "manifest.v1.json");

interface PinnedManifest {
  schemaVersion?: number;
  id?: string;
  artifact?: {
    path?: string;
    sha256?: string;
    bytes?: number;
  };
  expectations?: {
    nodeCount?: number;
    wayCount?: number;
    wayId?: number;
    requiredTags?: Record<string, string>;
  };
}

export interface PinnedOsmInput {
  elements: OsmElement[];
  manifestPath: string;
  artifactPath: string;
  sha256: string;
}

function elementKey(element: OsmElement): string {
  return `${element.type}/${element.id}`;
}

export async function loadOHillObservatoryPinnedInput(rootDir = process.cwd()): Promise<PinnedOsmInput> {
  const manifestPath = path.join(rootDir, OHILL_OBSERVATORY_MANIFEST_PATH);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as PinnedManifest;
  if (manifest.schemaVersion !== 1 || manifest.id !== "ohill-mccormick-observatory-pinned-osm-v1") {
    throw new Error(`${OHILL_OBSERVATORY_MANIFEST_PATH} is not the schema-v1 McCormick Observatory pinned-input manifest`);
  }
  const artifactRelativePath = manifest.artifact?.path;
  const expectedSha256 = manifest.artifact?.sha256;
  if (!artifactRelativePath || !expectedSha256) throw new Error("observatory pinned-input manifest is missing artifact path or sha256");
  const artifactPath = path.join(rootDir, artifactRelativePath);
  const bytes = await readFile(artifactPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== expectedSha256) {
    throw new Error(`observatory pinned input sha256 mismatch: expected ${expectedSha256}, got ${sha256}`);
  }
  if (manifest.artifact?.bytes !== undefined && manifest.artifact.bytes !== bytes.byteLength) {
    throw new Error(`observatory pinned input byte count mismatch: expected ${manifest.artifact.bytes}, got ${bytes.byteLength}`);
  }

  const parsed = JSON.parse(bytes.toString("utf8")) as OverpassResult;
  const elements = parsed.elements ?? [];
  const ways = elements.filter((element) => element.type === "way");
  const nodes = elements.filter((element) => element.type === "node");
  const expectations = manifest.expectations;
  if (expectations?.wayCount !== undefined && ways.length !== expectations.wayCount) {
    throw new Error(`observatory pinned input way count mismatch: expected ${expectations.wayCount}, got ${ways.length}`);
  }
  if (expectations?.nodeCount !== undefined && nodes.length !== expectations.nodeCount) {
    throw new Error(`observatory pinned input node count mismatch: expected ${expectations.nodeCount}, got ${nodes.length}`);
  }
  const way = expectations?.wayId === undefined ? ways[0] : ways.find((element) => element.id === expectations.wayId);
  if (!way) throw new Error(`observatory pinned input is missing way/${expectations?.wayId ?? "<unspecified>"}`);
  for (const [key, value] of Object.entries(expectations?.requiredTags ?? {})) {
    if (way.tags?.[key] !== value) throw new Error(`observatory pinned input way tag ${key} expected ${value}, got ${way.tags?.[key] ?? "<missing>"}`);
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const missingNodes = (way.nodes ?? []).filter((id) => !nodeIds.has(id));
  if (missingNodes.length > 0) throw new Error(`observatory pinned input is missing way nodes: ${missingNodes.join(",")}`);
  const unique = new Set(elements.map(elementKey));
  if (unique.size !== elements.length) throw new Error("observatory pinned input contains duplicate element keys");
  return { elements, manifestPath, artifactPath, sha256 };
}

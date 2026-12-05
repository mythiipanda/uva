import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { MEASURED_BUILDING_EVIDENCE_PROVENANCE } from "../src/game/world/measured-building-evidence";
import { MEASURED_CANOPY_EVIDENCE_PROVENANCE } from "../src/game/world/measured-canopy-evidence";
import { USGS_3DEP_ATTRIBUTION, USGS_3DEP_EXPORT_IMAGE } from "../scripts/lib/elevation";
import { D24_ATTRIBUTION } from "../scripts/lib/inner-terrain";
import { CENTRAL_LIDAR_TILES, lazProductDescriptors, lidarProductDescriptors, requireLidarTileId } from "../scripts/lib/lidar-cache";
import { LIDAR_ATTRIBUTION } from "../scripts/lib/lidar-objects";
import {
  NAIP_ATTRIBUTION,
  NAIP_ORTHO_EVIDENCE_ATTRIBUTION,
  NAIP_SERVICE_ENDPOINT,
  NAIP_SERVICE_EXPORT_ENDPOINT,
  NAIP_TILE_IMAGE_URL,
} from "../scripts/lib/naip-ortho";
import { ROOF_FORM_ATTRIBUTION } from "../scripts/lib/roof-form";
import { OVERPASS_ENDPOINTS } from "../scripts/lib/overpass";
import {
  CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID,
  FACADE_ENTRANCE_EVIDENCE_SOURCE_ID,
  LIDAR_OBJECT_MEASUREMENTS_SOURCE_ID,
  loadSourceRegistry,
  MEASURED_BUILDING_EVIDENCE_SOURCE_ID,
  MEASURED_CANOPY_EVIDENCE_SOURCE_ID,
  MEASURED_CANOPY_EXPANSION_SOURCE_ID,
  NAIP_ORTHO_EVIDENCE_SOURCE_ID,
  NAIP_ORTHO_SOURCE_ID,
  OSM_SOURCE_ID,
  requireSourceRegistryEntry,
  ROOF_FORM_EVIDENCE_SOURCE_ID,
  USGS_D24_LAZ_SOURCE_ID,
  USGS_D24_MSHR_SOURCE_ID,
  USGS_D24_OPR_SOURCE_ID,
  USGS_OUTER_TERRAIN_SOURCE_ID,
  validateSourceRegistry,
  validateWorldSourceRegistryLinkage,
  type SourceRegistry,
} from "../scripts/lib/source-registry";
import { ATTRIBUTION } from "../scripts/lib/world-schema";

function cloneRegistry(registry: SourceRegistry): SourceRegistry {
  return JSON.parse(JSON.stringify(registry)) as SourceRegistry;
}

describe("machine-readable source registry", () => {
  it("loads the committed registry with complete typed provenance records", async () => {
    const registry = await loadSourceRegistry();
    expect(registry.registryVersion).toBe(1);
    expect(registry.entries.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        OSM_SOURCE_ID,
        USGS_OUTER_TERRAIN_SOURCE_ID,
        USGS_D24_OPR_SOURCE_ID,
        USGS_D24_MSHR_SOURCE_ID,
        LIDAR_OBJECT_MEASUREMENTS_SOURCE_ID,
        MEASURED_CANOPY_EVIDENCE_SOURCE_ID,
        MEASURED_BUILDING_EVIDENCE_SOURCE_ID,
        FACADE_ENTRANCE_EVIDENCE_SOURCE_ID,
        MEASURED_CANOPY_EXPANSION_SOURCE_ID,
        NAIP_ORTHO_SOURCE_ID,
        NAIP_ORTHO_EVIDENCE_SOURCE_ID,
        USGS_D24_LAZ_SOURCE_ID,
        ROOF_FORM_EVIDENCE_SOURCE_ID,
      ]),
    );
    for (const entry of registry.entries) {
      expect(entry.publisher.length).toBeGreaterThan(0);
      expect(entry.product.length).toBeGreaterThan(0);
      expect(entry.license.terms.length).toBeGreaterThan(0);
      expect(entry.attributionText.length).toBeGreaterThan(0);
      expect(entry.redistributionConstraints.length).toBeGreaterThan(0);
      expect(entry.coveredDataLayers.length).toBeGreaterThan(0);
      expect(entry.generatedArtifacts.length).toBeGreaterThan(0);
      expect(entry.confidence.notes.length).toBeGreaterThan(0);
    }
  });

  it("rejects malformed ids, dangling lineage, invalid endpoints, and unsafe artifact paths", async () => {
    const registry = cloneRegistry(await loadSourceRegistry());
    registry.entries[0]!.id = "not a valid id";
    registry.entries[1]!.endpoints = [];
    registry.entries[1]!.license.url = "http://insecure.example.com/license";
    registry.entries[4]!.derivedFromSourceIds = ["MISSING_SOURCE", MEASURED_CANOPY_EVIDENCE_SOURCE_ID];
    registry.entries[5]!.derivedFromSourceIds = [LIDAR_OBJECT_MEASUREMENTS_SOURCE_ID];
    registry.entries[0]!.generatedArtifacts[0]!.path = "../outside-repo.json";

    const errors = validateSourceRegistry(registry).join("\n");
    expect(errors).toContain("entries[0].id");
    expect(errors).toContain("entries[1].endpoints must name at least one upstream URL or endpoint");
    expect(errors).toContain("entries[1].license.url must use https");
    expect(errors).toContain("references unknown source id MISSING_SOURCE");
    expect(errors).toContain("derived source lineage cycle");
    expect(errors).toContain("entries[0].generatedArtifacts[0].path");
  });

  it("keeps registry attribution aligned with existing pipeline attribution constants", async () => {
    const registry = await loadSourceRegistry();
    expect(requireSourceRegistryEntry(registry, OSM_SOURCE_ID).attributionText).toBe(ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, USGS_OUTER_TERRAIN_SOURCE_ID).attributionText).toBe(USGS_3DEP_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, USGS_D24_OPR_SOURCE_ID).attributionText).toBe(D24_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, USGS_D24_MSHR_SOURCE_ID).attributionText).toBe(LIDAR_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, LIDAR_OBJECT_MEASUREMENTS_SOURCE_ID).attributionText).toBe(LIDAR_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, NAIP_ORTHO_SOURCE_ID).attributionText).toBe(NAIP_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, NAIP_ORTHO_EVIDENCE_SOURCE_ID).attributionText).toBe(NAIP_ORTHO_EVIDENCE_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, USGS_D24_LAZ_SOURCE_ID).attributionText).toBe(ROOF_FORM_ATTRIBUTION);
    expect(requireSourceRegistryEntry(registry, ROOF_FORM_EVIDENCE_SOURCE_ID).attributionText).toBe(ROOF_FORM_ATTRIBUTION);
  });

  it("matches the acquisition endpoints used by the data pipeline", async () => {
    const registry = await loadSourceRegistry();
    const endpointUrls = (id: string) => requireSourceRegistryEntry(registry, id).endpoints.map((endpoint) => endpoint.url);
    expect(endpointUrls(OSM_SOURCE_ID)).toEqual(expect.arrayContaining([...OVERPASS_ENDPOINTS]));
    expect(endpointUrls(USGS_OUTER_TERRAIN_SOURCE_ID)).toContain(USGS_3DEP_EXPORT_IMAGE);

    const descriptors = lidarProductDescriptors(CENTRAL_LIDAR_TILES);
    expect(endpointUrls(USGS_D24_OPR_SOURCE_ID)).toEqual(
      expect.arrayContaining(descriptors.filter((descriptor) => descriptor.kind === "opr-dem").map((descriptor) => descriptor.url)),
    );
    expect(endpointUrls(USGS_D24_MSHR_SOURCE_ID)).toEqual(
      expect.arrayContaining(descriptors.filter((descriptor) => descriptor.kind === "mshr").map((descriptor) => descriptor.url)),
    );
    expect(endpointUrls(NAIP_ORTHO_SOURCE_ID)).toEqual(
      expect.arrayContaining([
        NAIP_SERVICE_ENDPOINT,
        NAIP_SERVICE_EXPORT_ENDPOINT,
        NAIP_TILE_IMAGE_URL,
        "https://www.fsa.usda.gov/Internet/FSA_Notice/ap_26.pdf",
      ]),
    );
    expect(requireSourceRegistryEntry(registry, NAIP_ORTHO_SOURCE_ID).license.name).toBe("US Government public domain");
    expect(requireSourceRegistryEntry(registry, NAIP_ORTHO_EVIDENCE_SOURCE_ID).derivedFromSourceIds).toEqual(
      expect.arrayContaining([NAIP_ORTHO_SOURCE_ID, OSM_SOURCE_ID]),
    );

    const roofTiles = [requireLidarTileId("17SQC180120"), requireLidarTileId("17SQC190120")];
    expect(endpointUrls(USGS_D24_LAZ_SOURCE_ID)).toEqual(
      expect.arrayContaining(lazProductDescriptors(roofTiles).map((descriptor) => descriptor.url)),
    );
  });

  it("links the shipped world payload to registry source ids without changing runtime payloads", async () => {
    const registry = await loadSourceRegistry();
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    expect(validateWorldSourceRegistryLinkage(world, registry)).toEqual([]);
    const driftedWorld = JSON.parse(JSON.stringify(world)) as WorldSnapshot;
    driftedWorld.terrain!.provenance!.inner!.acquisitionEnd = "2025-05-12";
    driftedWorld.terrain!.provenance!.inner!.tiles[0]!.downloadUrl = "https://example.test/unregistered.tif";
    const linkageErrors = validateWorldSourceRegistryLinkage(driftedWorld, registry);
    expect(linkageErrors.some((error) => error.includes("acquisition end does not match"))).toBe(true);
    expect(linkageErrors.some((error) => error.includes("download URL is not registered"))).toBe(true);
    expect(world.attribution).toBe(
      [OSM_SOURCE_ID, USGS_OUTER_TERRAIN_SOURCE_ID, USGS_D24_OPR_SOURCE_ID, CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID]
        .map((id) => requireSourceRegistryEntry(registry, id).attributionText)
        .join("; "),
    );

    const artifactPaths = new Set(registry.entries.flatMap((entry) => entry.generatedArtifacts.map((artifact) => artifact.path)));
    expect(artifactPaths).toContain("public/data/world.json");
    expect(artifactPaths).toContain("public/data/world.bin");
    expect(artifactPaths).toContain(".artifacts/lidar-object-measurements.v1.json");
    expect(artifactPaths).toContain("src/game/world/measured-canopy-evidence.ts");
    expect(artifactPaths).toContain("src/game/world/measured-building-evidence.ts");
    expect(artifactPaths).toContain("data/evidence/facade-entrance/corner-bootstrap.v1.json");
    expect(artifactPaths).toContain("data/evidence/tree-canopy-measurements.v1.json");
    expect(artifactPaths).toContain("data/reports/measured-canopy-expansion-v1.md");
    expect(artifactPaths).toContain("data/reports/naip-ortho-evidence.v1.json");
    expect(artifactPaths).toContain("data/reports/naip-ortho-alignment-v1.png");
    expect(artifactPaths).toContain(".artifacts/cache/naip/manifest.v1.json");
    expect(artifactPaths).toContain("data/roof-form-evidence.v1.json");
    expect(artifactPaths).toContain("data/roof-form-validation-v1.md");
    expect(artifactPaths).toContain(".artifacts/cache/usgs-va-central-d24-laz/manifest.v1.json");
    expect(artifactPaths).toContain("data/evidence/facade-entrance/corner-storefront-row.v1.json");
  });

  it("pins committed artifact existence, freshness hashes, and evidence-module provenance linkage", async () => {
    const registry = await loadSourceRegistry();
    for (const entry of registry.entries) {
      for (const artifact of entry.generatedArtifacts) {
        if (artifact.committed) expect(existsSync(artifact.path), `${entry.id} committed artifact ${artifact.path}`).toBe(true);
      }
    }

    const canopy = requireSourceRegistryEntry(registry, MEASURED_CANOPY_EVIDENCE_SOURCE_ID);
    expect(canopy.acquisition.version).toContain(`sourceArtifactSha256 ${MEASURED_CANOPY_EVIDENCE_PROVENANCE.sourceArtifactSha256}`);
    expect(canopy.acquisition.version).toContain(`artifactInputWorldSha256 ${MEASURED_CANOPY_EVIDENCE_PROVENANCE.artifactInputWorldSha256}`);

    const buildings = requireSourceRegistryEntry(registry, MEASURED_BUILDING_EVIDENCE_SOURCE_ID);
    expect(buildings.acquisition.version).toContain(`sourceArtifactSha256 ${MEASURED_BUILDING_EVIDENCE_PROVENANCE.sourceArtifactSha256}`);
    expect(buildings.acquisition.version).toContain(`artifactInputWorldSha256 ${MEASURED_BUILDING_EVIDENCE_PROVENANCE.artifactInputWorldSha256}`);
    expect(buildings.acquisition.version).toContain(`evidenceVersion ${MEASURED_BUILDING_EVIDENCE_PROVENANCE.evidenceVersion}`);

    const expansion = requireSourceRegistryEntry(registry, MEASURED_CANOPY_EXPANSION_SOURCE_ID);
    const expansionBytes = readFileSync("data/evidence/tree-canopy-measurements.v1.json");
    const expansionHash = createHash("sha256").update(expansionBytes).digest("hex");
    expect(expansion.acquisition.version).toContain(`evidence SHA-256 ${expansionHash}`);

    interface ExpansionInputs {
      inputs: {
        measurementArtifact: {
          sha256: string;
          inputWorld: { sha256: string };
        };
      };
    }
    const expansionArtifact = JSON.parse(expansionBytes.toString("utf8")) as ExpansionInputs;
    expect(expansionArtifact.inputs.measurementArtifact.sha256).toBe(MEASURED_CANOPY_EVIDENCE_PROVENANCE.sourceArtifactSha256);
    expect(expansionArtifact.inputs.measurementArtifact.inputWorld.sha256).toBe(MEASURED_CANOPY_EVIDENCE_PROVENANCE.artifactInputWorldSha256);
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.sourceArtifactSha256).toBe(MEASURED_CANOPY_EVIDENCE_PROVENANCE.sourceArtifactSha256);
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.artifactInputWorldSha256).toBe(MEASURED_CANOPY_EVIDENCE_PROVENANCE.artifactInputWorldSha256);
  });
});

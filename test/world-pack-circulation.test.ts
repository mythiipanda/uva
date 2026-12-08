import { describe, expect, it } from "vitest";
import { compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import { semanticCirculationHash, validateWorldCirculation } from "../scripts/lib/circulation-schema";
import { encodeWorldPack } from "../scripts/lib/world-pack";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";
import { decodeWorldPack } from "../src/game/world/pack";
import { PackReader, PackWriter, readWorldCirculationSection } from "../src/game/world/pack-format";
import type { WorldSnapshot } from "../src/types/world";

async function circulationFixtureWorld(): Promise<WorldSnapshot> {
  const world = emptyWorldSnapshot();
  world.schemaVersion = 3;
  world.circulation = await compilePinnedCirculationV2(process.cwd());
  return world;
}

describe("world pack v7 circulation section", () => {
  it("round-trips the pinned circulation payload without semantic loss", async () => {
    const source = await circulationFixtureWorld();
    const decoded = decodeWorldPack(encodeWorldPack(source));
    expect(decoded.schemaVersion).toBe(3);
    expect(decoded.circulation).toEqual(source.circulation);
    expect(semanticCirculationHash(decoded.circulation!)).toBe(semanticCirculationHash(source.circulation!));
    expect(semanticCirculationHash(decoded.circulation!)).toBe("9e4c3409f21cd50a13fc9d37481e9111bf6cefcdec0509d9db6f671a48e3af2d");
    expect(validateWorldCirculation(decoded.circulation!)).toEqual([]);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("keeps horizontal and dimensional transport within declared centimeter quantization", async () => {
    const source = await circulationFixtureWorld();
    const station = source.circulation!.assemblies[0]!.stations[0]!;
    station.center[0] += 0.006;
    station.carriageway.widthMeters.valueMeters += 0.004;
    const decoded = decodeWorldPack(encodeWorldPack(source));
    const decodedStation = decoded.circulation!.assemblies[0]!.stations[0]!;
    expect(decodedStation.center[0]).toBe(Math.round(station.center[0] * 100) / 100);
    expect(Math.abs(decodedStation.center[0] - station.center[0])).toBeLessThanOrEqual(0.005);
    expect(decodedStation.carriageway.widthMeters.valueMeters).toBe(Math.round(station.carriageway.widthMeters.valueMeters * 100) / 100);
    expect(Math.abs(decodedStation.carriageway.widthMeters.valueMeters - station.carriageway.widthMeters.valueMeters)).toBeLessThanOrEqual(0.005);
  });

  it("adds less than 32 KiB to the binary pack for the sparse first slice", async () => {
    const base = emptyWorldSnapshot();
    const withCirculation = await circulationFixtureWorld();
    withCirculation.generatedAt = base.generatedAt;
    const delta = encodeWorldPack(withCirculation).byteLength - encodeWorldPack(base).byteLength;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThanOrEqual(32 * 1024);
  });

  it("rejects trailing bytes after the circulation section", async () => {
    const source = await circulationFixtureWorld();
    const encoded = encodeWorldPack(source);
    const corrupted = new Uint8Array(encoded.byteLength + 1);
    corrupted.set(encoded);
    corrupted[corrupted.length - 1] = 0;
    expect(() => decodeWorldPack(corrupted)).toThrow(/trailing byte/);
  });

  it("rejects malformed circulation string references", () => {
    const writer = new PackWriter();
    writer.writeU8(1);
    writer.writeVarint(1);
    writer.writeVarint(99);
    const reader = new PackReader(writer.finish());
    expect(() => readWorldCirculationSection(reader, [])).toThrow(/string index 99/);
  });
});

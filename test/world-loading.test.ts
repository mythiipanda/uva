import { beforeEach, describe, expect, it } from "vitest";
import {
  getWorldLoadingState,
  reportWorldDataError,
  reportWorldDataFetchProgress,
  reportWorldDataFetching,
  reportWorldDataParsing,
  reportWorldDataReady,
  reportWorldRuntimeBuilding,
  reportWorldRuntimeError,
  reportWorldRuntimeReady,
  resetWorldLoadingForRetry,
  subscribeWorldLoading,
} from "../src/lib/world-loading";

function reportReadyData() {
  reportWorldDataFetching();
  reportWorldDataFetchProgress(1_250_000);
  reportWorldDataParsing(1_250_000);
  reportWorldDataReady({
    bytesReceived: 1_250_000,
    parseMs: 12.4,
    loadMs: 420.8,
    buildings: 134,
    landmarks: 42,
  });
}

describe("world loading state", () => {
  beforeEach(() => {
    resetWorldLoadingForRetry();
  });

  it("reports measured fetching and parsing phases without a percentage", () => {
    reportWorldDataFetching();
    expect(getWorldLoadingState()).toEqual({ phase: "fetching", bytesReceived: 0 });

    reportWorldDataFetchProgress(512);
    expect(getWorldLoadingState()).toEqual({ phase: "fetching", bytesReceived: 512 });

    reportWorldDataParsing(1024);
    expect(getWorldLoadingState()).toEqual({ phase: "parsing", bytesReceived: 1024 });
  });

  it("distinguishes data-ready, building, and fully ready runtime states", () => {
    reportReadyData();
    expect(getWorldLoadingState()).toEqual({
      phase: "data-ready",
      bytesReceived: 1_250_000,
      parseMs: 12.4,
      loadMs: 420.8,
      buildings: 134,
      landmarks: 42,
    });

    reportWorldRuntimeBuilding();
    expect(getWorldLoadingState().phase).toBe("building");

    reportWorldRuntimeReady();
    expect(getWorldLoadingState()).toEqual({
      phase: "ready",
      bytesReceived: 1_250_000,
      parseMs: 12.4,
      loadMs: 420.8,
      buildings: 134,
      landmarks: 42,
    });
  });

  it("keeps data and runtime error sources distinct", () => {
    reportWorldDataFetching();
    reportWorldDataError(new Error("world fetch failed: 404"));
    expect(getWorldLoadingState()).toMatchObject({
      phase: "error",
      errorSource: "data",
      errorMessage: "world fetch failed: 404",
    });

    resetWorldLoadingForRetry();
    reportReadyData();
    reportWorldRuntimeBuilding();
    reportWorldRuntimeError(new Error("renderer exploded"));
    expect(getWorldLoadingState()).toMatchObject({
      phase: "error",
      errorSource: "runtime",
      errorMessage: "renderer exploded",
      bytesReceived: 1_250_000,
    });
  });

  it("preserves ready data facts while clearing a stale runtime error for retry", () => {
    reportReadyData();
    reportWorldRuntimeError(new Error("renderer exploded"));
    expect(getWorldLoadingState().phase).toBe("error");

    resetWorldLoadingForRetry();
    expect(getWorldLoadingState()).toMatchObject({ phase: "data-ready", bytesReceived: 1_250_000 });
  });

  it("clears incomplete data facts when retrying a failed fetch", () => {
    reportWorldDataFetching();
    reportWorldDataFetchProgress(512);
    reportWorldDataError(new Error("offline"));

    resetWorldLoadingForRetry();
    expect(getWorldLoadingState()).toEqual({ phase: "idle" });
  });

  it("notifies subscribers with the current state first and every transition after", () => {
    const seen: string[] = [];
    const stop = subscribeWorldLoading((state) => seen.push(state.phase));
    reportWorldDataFetching();
    reportWorldDataParsing(100);
    stop();
    reportWorldRuntimeBuilding();
    expect(seen).toEqual(["idle", "fetching", "parsing"]);
  });
});

import type { WorldLoadingState } from "@/types/game";

type WorldDataPhase = "idle" | "fetching" | "parsing" | "ready" | "error";
type WorldRuntimePhase = "idle" | "building" | "ready" | "error";

interface WorldDataStatus {
  phase: WorldDataPhase;
  bytesReceived?: number;
  parseMs?: number;
  loadMs?: number;
  buildings?: number;
  landmarks?: number;
  errorMessage?: string;
}

interface WorldRuntimeStatus {
  phase: WorldRuntimePhase;
  errorMessage?: string;
}

let dataStatus: WorldDataStatus = { phase: "idle" };
let runtimeStatus: WorldRuntimeStatus = { phase: "idle" };
let current: WorldLoadingState = { phase: "idle" };

const listeners = new Set<(state: WorldLoadingState) => void>();

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function measuredFacts(): Omit<WorldLoadingState, "phase" | "errorSource" | "errorMessage"> {
  const facts: Omit<WorldLoadingState, "phase" | "errorSource" | "errorMessage"> = {};
  if (dataStatus.bytesReceived !== undefined) facts.bytesReceived = dataStatus.bytesReceived;
  if (dataStatus.parseMs !== undefined) facts.parseMs = dataStatus.parseMs;
  if (dataStatus.loadMs !== undefined) facts.loadMs = dataStatus.loadMs;
  if (dataStatus.buildings !== undefined) facts.buildings = dataStatus.buildings;
  if (dataStatus.landmarks !== undefined) facts.landmarks = dataStatus.landmarks;
  return facts;
}

function deriveWorldLoadingState(): WorldLoadingState {
  const facts = measuredFacts();
  if (runtimeStatus.phase === "error") {
    return {
      ...facts,
      phase: "error",
      errorSource: "runtime",
      ...(runtimeStatus.errorMessage !== undefined ? { errorMessage: runtimeStatus.errorMessage } : {}),
    };
  }
  if (dataStatus.phase === "error") {
    return {
      ...facts,
      phase: "error",
      errorSource: "data",
      ...(dataStatus.errorMessage !== undefined ? { errorMessage: dataStatus.errorMessage } : {}),
    };
  }
  if (runtimeStatus.phase === "ready") return { ...facts, phase: "ready" };
  if (runtimeStatus.phase === "building" && dataStatus.phase === "ready") {
    return { ...facts, phase: "building" };
  }
  if (dataStatus.phase === "ready") return { ...facts, phase: "data-ready" };
  if (dataStatus.phase === "parsing") return { ...facts, phase: "parsing" };
  if (dataStatus.phase === "fetching") return { ...facts, phase: "fetching" };
  return { phase: "idle" };
}

function publish(): void {
  current = deriveWorldLoadingState();
  for (const listener of listeners) listener(current);
}

export function getWorldLoadingState(): WorldLoadingState {
  return current;
}

export function subscribeWorldLoading(listener: (state: WorldLoadingState) => void): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

export function resetWorldLoadingForRetry(): void {
  dataStatus = dataStatus.phase === "ready" ? dataStatus : { phase: "idle" };
  runtimeStatus = { phase: "idle" };
  publish();
}

export function reportWorldDataFetching(): void {
  dataStatus = { phase: "fetching", bytesReceived: 0 };
  publish();
}

export function reportWorldDataFetchProgress(bytesReceived: number): void {
  if (dataStatus.phase !== "fetching") return;
  dataStatus = { ...dataStatus, bytesReceived: Math.max(0, Math.floor(bytesReceived)) };
  publish();
}

export function reportWorldDataParsing(bytesReceived: number): void {
  dataStatus = { ...dataStatus, phase: "parsing", bytesReceived: Math.max(0, Math.floor(bytesReceived)) };
  publish();
}

export function reportWorldDataReady(info: {
  bytesReceived: number;
  parseMs: number;
  loadMs: number;
  buildings: number;
  landmarks: number;
}): void {
  dataStatus = {
    phase: "ready",
    bytesReceived: Math.max(0, Math.floor(info.bytesReceived)),
    parseMs: info.parseMs,
    loadMs: info.loadMs,
    buildings: info.buildings,
    landmarks: info.landmarks,
  };
  publish();
}

export function reportWorldDataError(error: unknown): void {
  dataStatus = { ...dataStatus, phase: "error", errorMessage: errorText(error) };
  publish();
}

export function reportWorldRuntimeBuilding(): void {
  runtimeStatus = { phase: "building" };
  publish();
}

export function reportWorldRuntimeReady(): void {
  runtimeStatus = { phase: "ready" };
  publish();
}

export function reportWorldRuntimeError(error: unknown): void {
  runtimeStatus = { phase: "error", errorMessage: errorText(error) };
  publish();
}

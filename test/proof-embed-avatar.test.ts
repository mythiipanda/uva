import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { GameEngine } from "../src/game/core/GameEngine";
import { createAvatar } from "../src/game/player/Avatar";
import {
  proofEmbedOptionsFromSearch,
  UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
  UVA_PROOF_HIDE_NPCS_QUERY_PARAM,
} from "../src/lib/interface";

interface EngineInternals {
  installPerfHooks(): void;
  syncNpcObjects(elapsed: number): void;
  gameplay: { npcStates(): unknown[]; discStates(): unknown[] };
  npcGroup: THREE.Group;
  npcObjects: Map<string, THREE.Group>;
}

interface PerfHookWindow {
  __UVA_PERF__?: {
    getProofCaptureState(): {
      proofHideLocalAvatar: boolean;
      localAvatarGroupVisible: boolean | null;
      proofHideNpcs: boolean;
      npcGroupVisible: boolean | null;
    };
  };
}

describe("proof embed avatar option", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses only the explicit discoverable query parameter", () => {
    expect(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM).toBe("uvaProofHideLocalAvatar");
    expect(UVA_PROOF_HIDE_NPCS_QUERY_PARAM).toBe("uvaProofHideNpcs");
    expect(proofEmbedOptionsFromSearch("")).toEqual({});
    expect(proofEmbedOptionsFromSearch("?unrelated=1")).toEqual({});
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=1")).toEqual({ proofHideLocalAvatar: true });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideNpcs=1")).toEqual({ proofHideNpcs: true });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideNpcs=0")).toEqual({ proofHideNpcs: false });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideNpcs=unexpected")).toEqual({});
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=true")).toEqual({ proofHideLocalAvatar: true });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar")).toEqual({ proofHideLocalAvatar: true });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=0")).toEqual({ proofHideLocalAvatar: false });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=false")).toEqual({ proofHideLocalAvatar: false });
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=unexpected")).toEqual({});
  });

  it("hides and restores only the local avatar visual group", () => {
    const avatar = createAvatar({ shirtColor: "#E57200" });
    expect(avatar.group.visible).toBe(true);
    avatar.setProofHidden(true);
    expect(avatar.group.visible).toBe(false);
    avatar.setProofHidden(false);
    expect(avatar.group.visible).toBe(true);
    avatar.dispose();
  });

  it("exposes proof capture state through the perf hook without requiring world systems", () => {
    vi.stubGlobal("window", {});
    const engine = new GameEngine({} as HTMLElement, vi.fn(), { proofHideLocalAvatar: true });
    (engine as unknown as EngineInternals).installPerfHooks();
    const state = (window as unknown as PerfHookWindow).__UVA_PERF__?.getProofCaptureState();
    expect(state).toEqual({ proofHideLocalAvatar: true, localAvatarGroupVisible: null, proofHideNpcs: false, npcGroupVisible: null });
  });

  it("keeps normal engine mode visibly unchanged", () => {
    vi.stubGlobal("window", {});
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    (engine as unknown as EngineInternals).installPerfHooks();
    const state = (window as unknown as PerfHookWindow).__UVA_PERF__?.getProofCaptureState();
    expect(state).toEqual({ proofHideLocalAvatar: false, localAvatarGroupVisible: null, proofHideNpcs: false, npcGroupVisible: null });
  });

  it("hides dynamic NPC visual objects for deterministic proof captures", () => {
    vi.stubGlobal("window", {});
    const engine = new GameEngine({} as HTMLElement, vi.fn(), { proofHideNpcs: true });
    const internals = engine as unknown as EngineInternals;
    internals.npcGroup = new THREE.Group();
    internals.gameplay = { npcStates: () => [{ id: "npc-proof" }], discStates: () => [] };
    internals.installPerfHooks();
    internals.syncNpcObjects(0);
    expect(internals.npcGroup.visible).toBe(false);
    expect(internals.npcObjects.size).toBe(0);
    const state = (window as unknown as PerfHookWindow).__UVA_PERF__?.getProofCaptureState();
    expect(state?.proofHideNpcs).toBe(true);
    expect(state?.npcGroupVisible).toBe(false);
  });
});

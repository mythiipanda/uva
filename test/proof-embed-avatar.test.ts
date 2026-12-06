import { afterEach, describe, expect, it, vi } from "vitest";
import { GameEngine } from "../src/game/core/GameEngine";
import { createAvatar } from "../src/game/player/Avatar";
import {
  proofEmbedOptionsFromSearch,
  UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
} from "../src/lib/interface";

interface EngineInternals {
  installPerfHooks(): void;
}

interface PerfHookWindow {
  __UVA_PERF__?: {
    getProofCaptureState(): {
      proofHideLocalAvatar: boolean;
      localAvatarGroupVisible: boolean | null;
    };
  };
}

describe("proof embed avatar option", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses only the explicit discoverable query parameter", () => {
    expect(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM).toBe("uvaProofHideLocalAvatar");
    expect(proofEmbedOptionsFromSearch("")).toEqual({});
    expect(proofEmbedOptionsFromSearch("?unrelated=1")).toEqual({});
    expect(proofEmbedOptionsFromSearch("?uvaProofHideLocalAvatar=1")).toEqual({ proofHideLocalAvatar: true });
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
    expect(state).toEqual({ proofHideLocalAvatar: true, localAvatarGroupVisible: null });
  });

  it("keeps normal engine mode visibly unchanged", () => {
    vi.stubGlobal("window", {});
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    (engine as unknown as EngineInternals).installPerfHooks();
    const state = (window as unknown as PerfHookWindow).__UVA_PERF__?.getProofCaptureState();
    expect(state).toEqual({ proofHideLocalAvatar: false, localAvatarGroupVisible: null });
  });
});

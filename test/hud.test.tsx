import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InterfaceProvider } from "../src/lib/context";
import type { InterfaceCommand } from "../src/lib/interface";
import { Hud } from "../src/ui/Hud";

const shellState = vi.hoisted(() => ({
  phase: "game",
  world: {
    bounds: { minX: -100, minZ: -100, maxX: 100, maxZ: 100 },
    names: [],
    areas: [],
    lines: [],
    buildings: [],
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 40, category: "core" },
      { id: "lawn", name: "The Lawn", position: [20, 20], radius: 40, category: "core" },
      { id: "shannon", name: "Shannon Library", position: [-20, 20], radius: 40, category: "core" },
      { id: "hidden-garden", name: "Hidden Garden", position: [-20, -20], radius: 40, category: "hidden", hidden: true },
    ],
  },
  worldLoading: { phase: "ready" },
  placeName: "The Lawn",
  place: null,
  playerPos: null,
  discoveredLandmarks: ["rotunda"],
  onlineCount: 0,
  network: "offline",
  prompt: { id: "beta-bridge", label: "Repaint Beta Bridge" },
  chatOpen: false,
  settings: {
    season: "autumn",
    timeOfDay: "day",
    sound: true,
  },
  updateSettings: vi.fn(),
  openOverlay: vi.fn(),
}));

const mediaState = vi.hoisted(() => ({ coarse: false }));

vi.mock("@/hooks/use-media", () => ({
  useCoarsePointer: () => mediaState.coarse,
}));

vi.mock("@/lib/store", () => ({
  useInterfaceStore: <T,>(selector: (state: typeof shellState) => T) => selector(shellState),
}));

function renderHud() {
  const commands: InterfaceCommand[] = [];
  const markup = renderToStaticMarkup(
    <InterfaceProvider
      value={{
        send: (command) => commands.push(command),
        snapshot: () => {
          throw new Error("snapshot is not used by Hud");
        },
      }}
    >
      <Hud />
    </InterfaceProvider>,
  );
  return { commands, markup };
}

describe("Hud", () => {
  beforeEach(() => {
    mediaState.coarse = false;
    shellState.prompt = { id: "beta-bridge", label: "Repaint Beta Bridge" };
    shellState.chatOpen = false;
    shellState.network = "offline";
    shellState.onlineCount = 0;
    shellState.worldLoading = { phase: "ready" };
    shellState.discoveredLandmarks = ["rotunda"];
  });

  it("composes place, presence, atmosphere, and visible-register count into one compact status", () => {
    const { markup } = renderHud();
    expect(markup).toContain('aria-label="Grounds status"');
    expect(markup).toContain("The Lawn");
    expect(markup).toContain("Offline");
    expect(markup).toContain("Autumn · Day");
    expect(markup).toContain(">1<span");
    expect(markup).toContain("/3</span>");
  });

  it("keeps the minimap and pause action reachable as quiet peripheral instruments", () => {
    const { markup } = renderHud();
    expect(markup).toContain('aria-label="Open Grounds map"');
    expect(markup).toContain(">Pause</");
  });

  it("shows the keyboard affordance for prompts on fine pointers", () => {
    const { markup } = renderHud();
    expect(markup).toContain("Repaint Beta Bridge");
    expect(markup).toContain("<kbd");
    expect(markup).toContain(">E</kbd>");
  });

  it("uses a touch affordance instead of a keyboard keycap on coarse pointers", () => {
    mediaState.coarse = true;
    const { markup } = renderHud();
    expect(markup).toContain("Repaint Beta Bridge");
    expect(markup).not.toContain("<kbd");
  });

  it("keeps degraded presence and completed registration copy compact", () => {
    shellState.network = "degraded";
    shellState.discoveredLandmarks = ["rotunda", "lawn", "shannon"];
    const { markup } = renderHud();
    expect(markup).toContain("Degraded");
    expect(markup).toContain("Complete");
    expect(markup).toContain("The Grounds are yours");
  });

  it("keeps world loading and world failure visible while in play", () => {
    shellState.worldLoading = { phase: "building" };
    expect(renderHud().markup).toContain("World loading — navigation may not be ready");

    shellState.worldLoading = { phase: "error" };
    expect(renderHud().markup).toContain("World unavailable — navigation limited");
  });
});

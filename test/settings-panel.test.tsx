import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InterfaceProvider } from "../src/lib/context";
import { SettingsPanel } from "../src/ui/SettingsPanel";

const shellState = vi.hoisted(() => ({
  settings: {
    qualityPreference: "auto",
    season: "autumn",
    timeOfDay: "sunset",
    sound: true,
    reducedMotion: false,
    firstPerson: false,
  },
  updateSettings: vi.fn(),
  closeOverlay: vi.fn(),
}));

vi.mock("@/lib/store", () => ({
  useInterfaceStore: <T,>(selector: (state: typeof shellState) => T) => selector(shellState),
}));

describe("SettingsPanel sound copy", () => {
  it("describes interface and environmental sound truthfully", () => {
    const markup = renderToStaticMarkup(
      <InterfaceProvider
        value={{
          send: () => undefined,
          snapshot: () => {
            throw new Error("snapshot is not used by SettingsPanel");
          },
        }}
      >
        <SettingsPanel />
      </InterfaceProvider>,
    );

    expect(markup).toContain("Interface cues and quiet Grounds ambience");
    expect(markup).not.toContain("Interface sounds only");
  });
});

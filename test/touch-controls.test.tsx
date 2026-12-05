import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InterfaceProvider } from "../src/lib/context";
import type { InterfaceCommand } from "../src/lib/interface";
import {
  createTouchHoldHandlers,
  createTouchInteractHandler,
  createTouchJoystickOwner,
} from "../src/ui/touch-control-utils";
import { TouchControls } from "../src/ui/TouchControls";

const shellState = vi.hoisted(() => ({
  phase: "game",
  overlay: null as string | null,
  prompt: null as { id: string; label: string } | null,
}));

vi.mock("@/hooks/use-media", () => ({
  useCoarsePointer: () => true,
}));

vi.mock("@/lib/store", () => ({
  useInterfaceStore: <T,>(selector: (state: typeof shellState) => T) => selector(shellState),
}));

function renderTouchControls() {
  const commands: InterfaceCommand[] = [];
  const markup = renderToStaticMarkup(
    <InterfaceProvider
      value={{
        send: (command) => commands.push(command),
        snapshot: () => {
          throw new Error("snapshot is not used by TouchControls");
        },
      }}
    >
      <TouchControls />
    </InterfaceProvider>,
  );
  return { commands, markup };
}

describe("touch controls", () => {
  beforeEach(() => {
    shellState.phase = "game";
    shellState.overlay = null;
    shellState.prompt = null;
  });

  it("enumerates joystick, sprint, and jump affordances for coarse pointers", () => {
    const { markup } = renderTouchControls();
    expect(markup).toContain('aria-label="Movement joystick"');
    expect(markup).toContain('aria-label="Sprint"');
    expect(markup).toContain('aria-label="Jump"');
    expect(markup).toContain(">Sprint</span>");
    expect(markup).toContain(">Jump</span>");
  });

  it("keeps the contextual interact affordance alongside sprint and jump", () => {
    shellState.prompt = { id: "beta-bridge", label: "Repaint Beta Bridge" };
    const { markup } = renderTouchControls();
    expect(markup).toContain('aria-label="Repaint Beta Bridge"');
    expect(markup).toContain(">Use</span>");
    expect(markup).toContain('aria-label="Sprint"');
    expect(markup).toContain('aria-label="Jump"');
  });

  it("sets and clears sprint state as a deliberate hold", () => {
    const commands: InterfaceCommand[] = [];
    const handlers = createTouchHoldHandlers((command) => commands.push(command), "sprint");
    handlers.onPointerDown();
    handlers.onPointerUp();
    expect(commands).toEqual([
      { type: "touch-button", button: "sprint", pressed: true },
      { type: "touch-button", button: "sprint", pressed: false },
    ]);
  });

  it("preserves jump hold and interact press commands", () => {
    const commands: InterfaceCommand[] = [];
    const send = (command: InterfaceCommand) => commands.push(command);
    const jump = createTouchHoldHandlers(send, "jump");
    jump.onPointerDown();
    jump.onPointerCancel();
    createTouchInteractHandler(send)();
    expect(commands).toEqual([
      { type: "touch-button", button: "jump", pressed: true },
      { type: "touch-button", button: "jump", pressed: false },
      { type: "interact" },
    ]);
  });
});

describe("touch joystick pointer ownership", () => {
  it("ignores secondary pointer takeover while the first pointer is active", () => {
    const owner = createTouchJoystickOwner();
    expect(owner.claim(1)).toBe(true);
    expect(owner.claim(2)).toBe(false);
    expect(owner.activePointerId).toBe(1);
    expect(owner.owns(1)).toBe(true);
    expect(owner.owns(2)).toBe(false);
  });

  it("does not clear the first pointer when a secondary pointer releases", () => {
    const owner = createTouchJoystickOwner();
    owner.claim(1);
    owner.claim(2);
    expect(owner.release(2)).toBe(false);
    expect(owner.activePointerId).toBe(1);
    expect(owner.owns(1)).toBe(true);
  });

  it("releases only for the owning pointer and then accepts a new pointer", () => {
    const owner = createTouchJoystickOwner();
    owner.claim(1);
    expect(owner.release(1)).toBe(true);
    expect(owner.activePointerId).toBeNull();
    expect(owner.claim(2)).toBe(true);
    expect(owner.activePointerId).toBe(2);
  });
});

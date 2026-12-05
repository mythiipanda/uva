import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REALTIME_MAX_CHAT_LENGTH,
  REALTIME_MAX_DISPLAY_NAME_LENGTH,
} from "../src/game/net/protocol";
import { InterfaceProvider } from "../src/lib/context";
import type { InterfaceCommand } from "../src/lib/interface";
import {
  chatOpenLabel,
  chatScrollBehavior,
  formatChatUnreadCount,
  scrollChatLogToEnd,
} from "../src/ui/chat-utils";
import { ChatDock } from "../src/ui/ChatDock";
import { ChatMessageRow } from "../src/ui/ChatMessageRow";

const shellState = vi.hoisted(() => ({
  phase: "game",
  chatOpen: false,
  chatUnread: 2,
  chatLog: [
    { id: "remote-1", name: "Hoo", text: "meet at the Rotunda", at: 1_700_000_000_000 },
  ],
  setChatOpen: vi.fn(),
  appendChat: vi.fn(),
  customization: { displayName: "Wahoo" },
  overlay: null,
  settings: { reducedMotion: false },
}));

vi.mock("@/hooks/use-media", () => ({
  usePrefersReducedMotion: () => false,
}));

vi.mock("@/lib/store", () => ({
  useInterfaceStore: <T,>(selector: (state: typeof shellState) => T) => selector(shellState),
}));

function renderChatDock() {
  const commands: InterfaceCommand[] = [];
  const markup = renderToStaticMarkup(
    <InterfaceProvider
      value={{
        send: (command) => commands.push(command),
        snapshot: () => {
          throw new Error("snapshot is not used by ChatDock");
        },
      }}
    >
      <ChatDock />
    </InterfaceProvider>,
  );
  return { commands, markup };
}

describe("chat message containment", () => {
  it("wraps schema-maximum unbroken remote names and messages inside the row", () => {
    const name = "N".repeat(REALTIME_MAX_DISPLAY_NAME_LENGTH);
    const text = "x".repeat(REALTIME_MAX_CHAT_LENGTH);

    const markup = renderToStaticMarkup(
      <ChatMessageRow entry={{ id: "remote-max", name, text, at: 1_700_000_000_000 }} />,
    );

    expect(markup).toContain(name);
    expect(markup).toContain(text);
    expect(markup).toContain("min-w-0 max-w-full wrap-anywhere");
  });

  it("preserves long mixed Latin, non-Latin, and emoji content in wrapping rows", () => {
    const emoji = String.fromCodePoint(0x1f600);
    const nonLatin = String.fromCharCode(0x6f22, 0x5b57);
    const text = `mix${nonLatin}${emoji}`.repeat(40);
    expect(text).toHaveLength(REALTIME_MAX_CHAT_LENGTH);

    const markup = renderToStaticMarkup(
      <ChatMessageRow entry={{ id: "remote-mixed", name: "Hoo", text, at: 1_700_000_000_000 }} />,
    );

    expect(markup).toContain(text);
    expect(markup).toContain("wrap-anywhere");
  });
});

describe("chat dock presentation", () => {
  beforeEach(() => {
    shellState.phase = "game";
    shellState.chatOpen = false;
    shellState.chatUnread = 2;
    shellState.overlay = null;
  });

  it("keeps the collapsed state compact while preserving preview and unread hierarchy", () => {
    const { markup } = renderChatDock();
    expect(markup).toContain('aria-label="Open chat, 2 unread"');
    expect(markup).toContain("Grounds chat");
    expect(markup).toContain("Hoo: meet at the Rotunda");
    expect(markup).toContain(">2</span>");
  });

  it("opens into a quiet log with inline emotes and a place-aware input affordance", () => {
    shellState.chatOpen = true;
    const { markup } = renderChatDock();
    expect(markup).toContain('aria-label="Chat messages"');
    expect(markup).toContain('aria-label="Emotes"');
    expect(markup).toContain('aria-label="Wave emote"');
    expect(markup).toContain('aria-label="Cheer emote"');
    expect(markup).toContain('placeholder="Message the Grounds…"');
    expect(markup).toContain('aria-label="Send message"');
    expect(markup).toContain('aria-label="Close chat"');
  });
});

describe("chat dock helpers", () => {
  it("formats unread counts with a compact bounded cap", () => {
    expect(formatChatUnreadCount(0)).toBe("0");
    expect(formatChatUnreadCount(99)).toBe("99");
    expect(formatChatUnreadCount(100)).toBe("99+");
    expect(formatChatUnreadCount(240)).toBe("99+");
  });

  it("keeps the exact unread count in the accessible open label", () => {
    expect(chatOpenLabel(0)).toBe("Open chat");
    expect(chatOpenLabel(120)).toBe("Open chat, 120 unread");
  });

  it("uses instant scrolling when app or OS reduced motion is enabled", () => {
    expect(chatScrollBehavior(false, false)).toBe("smooth");
    expect(chatScrollBehavior(true, false)).toBe("auto");
    expect(chatScrollBehavior(false, true)).toBe("auto");
    expect(chatScrollBehavior(true, true)).toBe("auto");
  });

  it("passes the selected behavior through the new-message scroll path", () => {
    const calls: ScrollToOptions[] = [];
    const log = {
      scrollHeight: 480,
      scrollTo: (options: ScrollToOptions) => {
        calls.push(options);
      },
    };

    scrollChatLogToEnd(log, chatScrollBehavior(true, false));
    scrollChatLogToEnd(log, chatScrollBehavior(false, false));

    expect(calls).toEqual([
      { top: 480, behavior: "auto" },
      { top: 480, behavior: "smooth" },
    ]);
  });
});

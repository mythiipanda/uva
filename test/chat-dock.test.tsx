import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  REALTIME_MAX_CHAT_LENGTH,
  REALTIME_MAX_DISPLAY_NAME_LENGTH,
} from "../src/game/net/protocol";
import {
  chatOpenLabel,
  chatScrollBehavior,
  formatChatUnreadCount,
  scrollChatLogToEnd,
} from "../src/ui/chat-utils";
import { ChatMessageRow } from "../src/ui/ChatMessageRow";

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

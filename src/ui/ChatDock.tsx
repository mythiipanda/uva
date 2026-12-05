import {
  CornerUpRight,
  Hand,
  MessageCircle,
  Music2,
  PartyPopper,
  Send,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/motion/button";
import { usePrefersReducedMotion } from "@/hooks/use-media";
import { useInterface } from "@/lib/context";
import { SPRING_PANEL } from "@/lib/ease";
import type { EmoteKind } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import {
  chatOpenLabel,
  chatScrollBehavior,
  formatChatUnreadCount,
  scrollChatLogToEnd,
} from "./chat-utils";
import { ChatMessageRow } from "./ChatMessageRow";
import { TextInput } from "./controls";

const EMOTE_ITEMS = [
  { label: "Wave", icon: Hand },
  { label: "Cheer", icon: PartyPopper },
  { label: "Dance", icon: Music2 },
  { label: "Point", icon: CornerUpRight },
];

/** Bottom-left chat surface: collapsed preview, open log, emotes, input. */
export function ChatDock() {
  const { send } = useInterface();
  const phase = useInterfaceStore((s) => s.phase);
  const chatOpen = useInterfaceStore((s) => s.chatOpen);
  const chatUnread = useInterfaceStore((s) => s.chatUnread);
  const chatLog = useInterfaceStore((s) => s.chatLog);
  const setChatOpen = useInterfaceStore((s) => s.setChatOpen);
  const appendChat = useInterfaceStore((s) => s.appendChat);
  const displayName = useInterfaceStore((s) => s.customization.displayName);
  const overlay = useInterfaceStore((s) => s.overlay);
  const appReducedMotion = useInterfaceStore((s) => s.settings.reducedMotion);
  const osReducedMotion = usePrefersReducedMotion();
  const scrollBehavior = chatScrollBehavior(appReducedMotion, osReducedMotion);

  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (chatOpen) {
      inputRef.current?.focus({ preventScroll: true });
      if (logRef.current) scrollChatLogToEnd(logRef.current, "auto");
    }
  }, [chatOpen]);

  useEffect(() => {
    if (chatOpen && logRef.current) {
      scrollChatLogToEnd(logRef.current, scrollBehavior);
    }
  }, [chatLog.length, chatOpen, scrollBehavior]);

  const last = chatLog[chatLog.length - 1];
  const preview = last ? `${last.system ? "" : `${last.name}: `}${last.text}` : "Quiet on the Lawn";

  const submit = useCallback(() => {
    const text = draft.trim();
    if (!text) return;
    const at = Date.now();
    send({ type: "chat", text });
    appendChat({ id: `self-${at}`, name: displayName || "You", text, at, self: true });
    setDraft("");
  }, [appendChat, displayName, draft, send]);

  const emote = useCallback(
    (label: string) => {
      const kind = label.toLowerCase() as EmoteKind;
      const at = Date.now();
      send({ type: "emote", emote: kind });
      appendChat({
        id: `emote-${at}`,
        name: displayName || "You",
        text: `*${label.toLowerCase()}s*`,
        at,
        self: true,
      });
    },
    [appendChat, displayName, send],
  );

  if (phase !== "game" || overlay === "pause") return null;

  return (
    <div className="pointer-events-auto absolute bottom-[calc(9rem+env(safe-area-inset-bottom,0px))] left-[calc(0.75rem+env(safe-area-inset-left,0px))] z-20 sm:bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:left-[calc(1rem+env(safe-area-inset-left,0px))]">
      <AnimatePresence mode="wait">
        {chatOpen ? (
          <motion.section
            key="open"
            aria-label="Grounds chat"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={SPRING_PANEL}
            className="plaque flex w-[min(20rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-panel"
          >
            <div className="flex items-center justify-between gap-3 px-3 pb-1 pt-2.5">
              <p className="text-sm font-semibold text-foreground">Grounds chat</p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setChatOpen(false)}
                aria-label="Close chat"
                className="h-10 w-10"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>

            <div
              ref={logRef}
              className="scroll-gutter max-h-48 min-h-24 space-y-2 overflow-x-hidden px-3 py-2"
              aria-live="polite"
              aria-label="Chat messages"
            >
              {chatLog.length === 0 ? (
                <p className="flex items-center gap-2 py-2 text-xs italic text-muted-foreground/75">
                  <span className="h-1.5 w-1.5 rotate-45 bg-primary/70" aria-hidden="true" />
                  Quiet on the Lawn. Say hello.
                </p>
              ) : (
                chatLog.map((entry) => <ChatMessageRow key={entry.id} entry={entry} />)
              )}
            </div>

            <div className="grid grid-cols-4 border-t border-border/60" role="group" aria-label="Emotes">
              {EMOTE_ITEMS.map(({ label, icon: Icon }) => (
                <Button
                  key={label}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => emote(label)}
                  aria-label={`${label} emote`}
                  className="h-9 rounded-none px-1 text-xs font-medium"
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </Button>
              ))}
            </div>

            <form
              className="flex items-center gap-2 p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <TextInput
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setChatOpen(false);
                  }
                }}
                maxLength={160}
                enterKeyHint="send"
                autoCapitalize="sentences"
                autoComplete="off"
                placeholder="Message the Grounds…"
                aria-label="Chat message"
                aria-describedby="chat-input-hint"
                className="min-w-0 flex-1"
              />
              <span id="chat-input-hint" className="sr-only">
                Enter sends the message. Escape closes chat.
              </span>
              <Button
                type="submit"
                size="icon"
                aria-label="Send message"
                disabled={!draft.trim()}
                className="shrink-0"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </motion.section>
        ) : (
          <Button
            key="closed"
            type="button"
            variant="ghost"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={SPRING_PANEL}
            onClick={() => setChatOpen(true)}
            aria-label={chatOpenLabel(chatUnread)}
            className="plaque hover-lift h-11 w-11 rounded-hud p-0 text-left sm:h-12 sm:w-auto sm:max-w-64 sm:justify-start sm:gap-3 sm:px-3"
          >
            <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-hud text-primary">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              {chatUnread > 0 ? (
                <span className="absolute -right-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs font-bold leading-none text-primary-foreground">
                  {formatChatUnreadCount(chatUnread)}
                </span>
              ) : null}
            </span>
            <span className="hidden min-w-0 sm:block">
              <span className="block text-xs font-semibold leading-4 text-foreground">Grounds chat</span>
              <span className="block max-w-40 truncate text-xs leading-4 text-muted-foreground">{preview}</span>
            </span>
          </Button>
        )}
      </AnimatePresence>
    </div>
  );
}

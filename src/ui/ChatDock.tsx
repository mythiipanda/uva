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
import { useEffect, useRef, useState } from "react";
import { BloomMenu } from "@/components/motion/bloom-menu";
import { useInterface } from "@/lib/context";
import type { EmoteKind } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const EMOTE_ITEMS = [
  { label: "Wave", icon: Hand },
  { label: "Cheer", icon: PartyPopper },
  { label: "Dance", icon: Music2 },
  { label: "Point", icon: CornerUpRight },
];

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Bottom-left chat surface: collapsed pill, open log, emotes, input. */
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

  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (chatOpen) {
      inputRef.current?.focus({ preventScroll: true });
      logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
    }
  }, [chatOpen]);

  useEffect(() => {
    if (chatOpen && logRef.current) {
      logRef.current.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [chatLog.length, chatOpen]);

  if (phase !== "game" || overlay === "pause") return null;

  const last = chatLog[chatLog.length - 1];

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    send({ type: "chat", text });
    appendChat({ id: `self-${Date.now()}`, name: displayName || "You", text, at: Date.now(), self: true });
    setDraft("");
  };

  const emote = (label: string) => {
    const kind = label.toLowerCase() as EmoteKind;
    send({ type: "emote", emote: kind });
    appendChat({
      id: `emote-${Date.now()}`,
      name: displayName || "You",
      text: `*${label.toLowerCase()}s*`,
      at: Date.now(),
      self: true,
    });
  };

  return (
    <div className="safe-pl safe-pb pointer-events-auto absolute bottom-36 left-3 z-20 sm:bottom-4 sm:left-4">
      <AnimatePresence mode="wait">
        {chatOpen ? (
          <motion.div
            key="open"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="plaque flex w-[min(21rem,calc(100vw-6rem))] flex-col rounded-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3.5 py-2.5">
              <p className="text-sm font-semibold text-parchment">Grounds chat</p>
              <div className="flex items-center gap-1.5">
                <BloomMenu
                  items={EMOTE_ITEMS}
                  onSelect={emote}
                  labels={{ create: "Emotes" }}
                  className="[&_button]:h-8 [&_button]:px-3 [&_button]:text-[10px]"
                />
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  aria-label="Close chat"
                  className="press chip inline-flex h-7 w-7 items-center justify-center rounded-full text-parchment-dim hover:text-parchment"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div
              ref={logRef}
              className="scroll-gutter max-h-44 min-h-20 space-y-1.5 px-3.5 py-3"
              aria-live="polite"
              aria-label="Chat messages"
            >
              {chatLog.length === 0 ? (
                <p className="text-xs italic text-parchment-dim/60">
                  Quiet on the Lawn. Say hello.
                </p>
              ) : (
                chatLog.map((entry) => (
                  <p key={entry.id} className={cn("text-[13px] leading-5", entry.system && "italic text-parchment-dim/70")}>
                    {!entry.system ? (
                      <span
                        className={cn(
                          "mr-1.5 font-semibold",
                          entry.self ? "text-uva-orange" : "text-uva-cyan",
                        )}
                      >
                        {entry.name}
                      </span>
                    ) : null}
                    <span className={entry.self ? "text-parchment" : "text-parchment/90"}>
                      {entry.text}
                    </span>
                    <span className="ml-1.5 text-[10px] text-parchment-dim/50">
                      {timeLabel(entry.at)}
                    </span>
                  </p>
                ))
              )}
            </div>

            <form
              className="flex items-center gap-2 border-t border-border/60 p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <input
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
                placeholder="Say something…"
                aria-label="Chat message"
                className="chip min-w-0 flex-1 rounded-lg px-3.5 py-2 text-sm text-parchment placeholder:text-parchment-dim/50 focus:outline-2 focus:outline-uva-orange"
              />
              <button
                type="submit"
                aria-label="Send message"
                disabled={!draft.trim()}
                className="press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-uva-orange text-uva-navy transition-opacity disabled:opacity-40"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </motion.div>
        ) : (
          <motion.button
            key="closed"
            type="button"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            onClick={() => setChatOpen(true)}
            aria-label={chatUnread > 0 ? `Open chat, ${chatUnread} unread` : "Open chat"}
            className="press plaque hover-lift flex h-11 max-w-[16rem] items-center gap-2.5 rounded-xl px-4"
          >
            <MessageCircle className="h-4 w-4 shrink-0 text-uva-orange" aria-hidden="true" />
            <span className="truncate text-xs text-parchment-dim">
              {last ? `${last.system ? "" : `${last.name}: `}${last.text}` : "Chat"}
            </span>
            {chatUnread > 0 ? (
              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-uva-orange px-1 text-[10px] font-black text-uva-navy">
                {chatUnread}
              </span>
            ) : null}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

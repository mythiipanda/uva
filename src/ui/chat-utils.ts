export type ChatScrollBehavior = "auto" | "smooth";

export interface ChatLogScroller {
  scrollHeight: number;
  scrollTo(options: ScrollToOptions): void;
}

export function chatScrollBehavior(appReducedMotion: boolean, osReducedMotion: boolean): ChatScrollBehavior {
  return appReducedMotion || osReducedMotion ? "auto" : "smooth";
}

export function scrollChatLogToEnd(log: ChatLogScroller, behavior: ChatScrollBehavior): void {
  log.scrollTo({ top: log.scrollHeight, behavior });
}

export function formatChatUnreadCount(count: number): string {
  return count > 99 ? "99+" : String(Math.max(0, count));
}

export function chatOpenLabel(unreadCount: number): string {
  return unreadCount > 0 ? `Open chat, ${unreadCount} unread` : "Open chat";
}

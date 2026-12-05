import type { ChatEntry } from "@/lib/store";
import { cn } from "@/lib/utils";

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ChatMessageRow({ entry }: { entry: ChatEntry }) {
  const at = new Date(entry.at);
  return (
    <p
      className={cn(
        "min-w-0 max-w-full wrap-anywhere text-sm leading-5",
        entry.system && "italic text-muted-foreground/70",
      )}
    >
      {!entry.system ? (
        <span
          className={cn(
            "mr-1.5 font-semibold",
            entry.self ? "text-primary" : "text-accent",
          )}
        >
          {entry.name}
        </span>
      ) : null}
      <span className={entry.self ? "text-foreground" : "text-foreground/90"}>
        {entry.text}
      </span>
      <time
        dateTime={at.toISOString()}
        className="ml-1.5 whitespace-nowrap text-xs tabular-nums text-muted-foreground/65"
      >
        {timeLabel(entry.at)}
      </time>
    </p>
  );
}

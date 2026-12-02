# Chat and realtime degradation

## Sub-features

- Collapsed chat pill and expandable `Grounds chat` dock.
- Message input, send button, local echo, timestamps, and 160-character limit.
- Emote menu with wave/cheer/dance/point entries that also appear as local chat text.
- Unread count on the collapsed pill when messages arrive while closed.
- Network status dot/badge (`offline`, `connecting`, `degraded`, `online`) and network-change toasts.
- Realtime presence, remote transforms, chat echo, emotes, Beta Bridge paint sync, malformed-message rejection, rate limiting, and leave behavior when a realtime endpoint exists.
- Graceful solo/offline degradation when the endpoint is absent or a socket drops.

## How to get to it (user POV)

1. Enter the Grounds.
2. Press `Enter` or click the chat pill in the lower-left HUD.
3. Type in `Chat message` and press the send button or submit the form.
4. See your message locally in the log; if connected, other players on the same server instance see it too.
5. Use `Emotes` for wave/cheer/dance/point.
6. Watch the network badge near the minimap. When offline or degraded, the Grounds remain walkable solo instead of hard failing.

## Driving it with the browser harness

Stable selectors:

- Collapsed/open toggle: `getByRole("button", { name: /open chat/i })` when collapsed and `getByRole("button", { name: "Close chat" })` when open
- Message log: `locator('[aria-label="Chat messages"]')` or the `aria-live="polite"` region inside the dock
- Input: `getByLabel("Chat message")`
- Send: `getByRole("button", { name: "Send message" })`
- Emotes: control labeled `Emotes` in the chat header
- Network badge: text near the minimap reading `offline`, `connecting`, `degraded`, or `<n> online`

Suggested browser probe sequence:

1. Enter through the real `Enter Grounds` button.
2. Press `Enter`; assert `Chat message` is focused/visible.
3. Fill a deterministic string such as `verify chat <timestamp>` and click `Send message`.
4. Assert the exact text appears in the chat log and the draft clears; capture the open dock.
5. Close chat and capture the collapsed pill preview.
6. Record the network badge. On local preview it should read `offline`; on production it may be `online` or degrade depending on the WebSocket instance.
7. Print `consoleErrors` and `pageErrors`; both must be empty. Browser WebSocket noise is not acceptable merely because realtime is best-effort.

Pair browser evidence with the realtime wire helper:

```powershell
$run = ".artifacts/verify-uva/<yyyyMMdd-HHmmss>-chat-realtime"
New-Item -ItemType Directory -Force $run | Out-Null
node scripts/verify-realtime.mjs | Tee-Object "$run/verify-realtime-output.txt"
```

PASS requires `verify-realtime PASS` plus output lines for `presence-ok`, `chat-ok`, and `transform-emote-beta-paint-rate-limit-leave-ok`.

## Gotchas

- Local `vite preview` does not serve `/api/realtime`, and non-Vercel builds intentionally stay offline instead of repeatedly failing a handshake. `offline` is expected locally; use production or the realtime helper for connected behavior.
- Chat input appends a local self-message even when offline. A visible local echo proves UI composition, not wire delivery.
- Vercel WebSockets are pinned to function instances, so production presence is best-effort rather than one guaranteed global room. Two users on different instances may not see each other.
- Rate-limit and malformed-message system rows require a connected server; they will not appear in the purely offline local-preview UI.
- `Enter` is both a shell shortcut to open chat and the game input's primary-action binding. Once the input is focused, typing belongs to the input and game keys are intentionally ignored.
- The chat dock hides while the pause overlay is open. Close/resume from pause before asserting chat visibility.

import type { Anchor } from "@/game/events/world";
import type { EmoteId, QuestStateView } from "./types";

export interface TraditionDef {
  id: string;
  /** Interaction label shown at the prompt. */
  label: string;
  /** Title carried on the honored event. */
  title: string;
  anchor: Anchor;
  radius: number;
  /** Optional daily window [fromHour, toHour); ranges may wrap midnight. */
  hours?: readonly [number, number];
  /** Text toasted when the tradition is honored. */
  toast: string;
}

/**
 * Once-per-save environmental rituals scattered over Grounds. Each is a
 * small time-windowed thing to do while wandering — the activity density
 * that keeps exploration rewarding between landmarks and events.
 */
export const TRADITIONS: readonly TraditionDef[] = [
  {
    id: "corner-lunch",
    label: "Grab lunch on The Corner",
    title: "Corner Lunch",
    anchor: { landmarkId: "the-corner", at: [314.9, 68.9], offset: [-20, -10] },
    radius: 14,
    hours: [9, 22],
    toast: "A paper-wrapped lunch from The Corner. Worth the line.",
  },
  {
    id: "ohill-sunset",
    label: "Watch the O-Hill sunset",
    title: "O-Hill Sunset",
    anchor: { landmarkId: "observatory-hill", at: [-1555.4, 12.2] },
    radius: 16,
    hours: [17, 20.5],
    toast: "The sun drops behind the mountains. O-Hill stays quiet.",
  },
  {
    id: "davenport-nine",
    label: "Catch an inning at Davenport",
    title: "Davenport Inning",
    anchor: { landmarkId: "davenport-field", at: [-931.1, -1109.4] },
    radius: 18,
    hours: [12, 19],
    toast: "The crack of the bat echoes off the Blue Ridge.",
  },
  {
    id: "madbowl-pickup",
    label: "Join a Mad Bowl pickup game",
    title: "Mad Bowl Pickup",
    anchor: { landmarkId: "madison-bowl", at: [102.1, -248.8] },
    radius: 16,
    hours: [10, 21],
    toast: "Shirts vs. skins until the lights come on.",
  },
  {
    id: "memorial-names",
    label: "Read the names at the Memorial",
    title: "Names Remembered",
    anchor: { landmarkId: "memorial-to-enslaved-laborers", at: [166.7, 38], offset: [0, 14] },
    radius: 12,
    toast: "You read the names. They are not forgotten.",
  },
  {
    id: "fralin-visit",
    label: "Visit The Fralin",
    title: "Fralin Visit",
    anchor: { landmarkId: "fralin-museum", at: [32.3, -293.8], offset: [6, 8] },
    radius: 12,
    hours: [10, 17],
    toast: "Quiet galleries, loud ideas.",
  },
];

/** Honoring this many traditions completes the tradition-keeper bucket. */
export const TRADITION_KEEPER_COUNT = 4;

export interface PaintDef {
  name: string;
  baseColor: string;
  accentColor: string;
}

export const BETA_BRIDGE_PAINTS: readonly PaintDef[] = [
  { name: "Wahoowa Orange", baseColor: "#E57200", accentColor: "#232D4B" },
  { name: "Cavalier Blue", baseColor: "#232D4B", accentColor: "#E57200" },
  { name: "Good Old Song", baseColor: "#F9DCBF", accentColor: "#7A1F2B" },
  { name: "Rotunda White", baseColor: "#F4EFE1", accentColor: "#9B3F32" },
  { name: "Lawn Green", baseColor: "#527A3A", accentColor: "#F4EFE1" },
  { name: "Academical Violet", baseColor: "#5B4B8A", accentColor: "#E57200" },
];

export const PAINT_SECONDS = 2.5;
export const DRY_SECONDS = 8;

export const EMOTES: ReadonlyArray<{ id: EmoteId; label: string }> = [
  { id: "wave", label: "Hello" },
  { id: "cheer", label: "Wahoowa!" },
  { id: "dance", label: "Cavalier Shuffle" },
  { id: "point", label: "Over There" },
];

export const EMOTE_COOLDOWN_MS = 1000;

export interface BucketEntry {
  id: string;
  title: string;
  hint: string;
}

/** Small place-true acknowledgements for things the player can really do. */
export const BUCKET_LIST: readonly BucketEntry[] = [
  { id: "first-steps", title: "Stand before the Rotunda", hint: "Discover the Rotunda." },
  { id: "lawn-day", title: "Walk the Lawn", hint: "Discover the Lawn." },
  { id: "beta-artist", title: "Leave your mark on Beta Bridge", hint: "Repaint the bridge yourself." },
  { id: "lighting-attendee", title: "Attend Lighting of the Lawn", hint: "Winter nights on the Lawn." },
  { id: "gameday", title: "Hear the Scott Stadium crowd", hint: "Afternoons near the bowl." },
  { id: "explorer", title: "Discover six landmarks", hint: "Wander far." },
  { id: "sociable", title: "Use a quick emote", hint: "Say hi without words." },
  { id: "tradition-keeper", title: "Honor four Grounds traditions", hint: "Live the Grounds the way students do." },
];

export function isBucketComplete(id: string, view: QuestStateView): boolean {
  switch (id) {
    case "first-steps":
      return view.discoveredLandmarks.includes("rotunda");
    case "lawn-day":
      return view.discoveredLandmarks.includes("the-lawn");
    case "beta-artist":
      return view.paintsApplied > 0;
    case "lighting-attendee":
      return view.eventsAttended.includes("lighting-of-the-lawn");
    case "gameday":
      return view.eventsAttended.includes("scott-stadium-crowd");
    case "explorer":
      return view.discoveredLandmarks.length >= 6;
    case "sociable":
      return view.emotesUsed.length >= 1;
    case "tradition-keeper":
      return view.traditionsHonored.length >= TRADITION_KEEPER_COUNT;
    default:
      return false;
  }
}

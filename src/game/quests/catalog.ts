import type { Anchor } from "@/game/events/world";
import type { EmoteId, QuestStateView, RunMedal } from "./types";

export interface TimedRunDef {
  id: string;
  name: string;
  description: string;
  start: Anchor;
  finish: Anchor;
  /** Gold pace in meters per second; silver and bronze ease off it. */
  goldPace: number;
  /** How far from the finish the player may wander before the run abandons. */
  abandonDistance: number;
}

export const TIMED_RUNS: readonly TimedRunDef[] = [
  {
    id: "homer-dash",
    name: "Homer Dash",
    description: "The classic clothed Lawn dash: Homer to the Rotunda steps, as fast as you can.",
    start: { pointId: "homer-statue", at: [0, -190] },
    finish: { landmarkId: "rotunda", at: [0, 52] },
    goldPace: 7,
    abandonDistance: 420,
  },
  {
    id: "lawn-sprint",
    name: "Lawn Sprint",
    description: "Rotunda to Old Cabell down the terrace line.",
    start: { landmarkId: "rotunda", at: [0, 52] },
    finish: { landmarkId: "old-cabell-hall", at: [0, -220] },
    goldPace: 7,
    abandonDistance: 460,
  },
  {
    id: "grounds-cross",
    name: "Grounds Cross",
    description: "Beta Bridge to the Memorial to Enslaved Laborers.",
    start: { landmarkId: "beta-bridge", at: [350, 420] },
    finish: { landmarkId: "memorial-to-enslaved-laborers", at: [210, 0] },
    goldPace: 7,
    abandonDistance: 700,
  },
];

const MEDAL_FACTORS: ReadonlyArray<{ medal: RunMedal; factor: number }> = [
  { medal: "gold", factor: 1 },
  { medal: "silver", factor: 1.35 },
  { medal: "bronze", factor: 1.8 },
];

export function medalFor(runDistanceMeters: number, run: TimedRunDef, elapsedMs: number): RunMedal {
  const goldMs = (runDistanceMeters / run.goldPace) * 1000;
  for (const { medal, factor } of MEDAL_FACTORS) {
    if (elapsedMs <= goldMs * factor) return medal;
  }
  return "finished";
}

export interface SevenMarkDef {
  id: string;
  name: string;
  hint: string;
  anchor: Anchor;
}

/** Seven stylized "7" sigils, one per anchor, found by walking over them. */
export const SEVEN_MARKS: readonly SevenMarkDef[] = [
  {
    id: "sigil-rotunda",
    name: "Rotunda Sigil",
    hint: "A seven hides where the dome's shadow falls at dawn.",
    anchor: { landmarkId: "rotunda", at: [0, 52], offset: [14, -10] },
  },
  {
    id: "sigil-lawn",
    name: "Lawn Sigil",
    hint: "One mark sleeps in the garden wall's curve.",
    anchor: { landmarkId: "the-lawn", at: [0, -95], offset: [22, -45] },
  },
  {
    id: "sigil-cabell",
    name: "Cabell Sigil",
    hint: "The south end keeps its secrets close.",
    anchor: { landmarkId: "old-cabell-hall", at: [0, -220], offset: [26, 14] },
  },
  {
    id: "sigil-memorial",
    name: "Memorial Sigil",
    hint: "A quiet mark rests near the circle of names.",
    anchor: { landmarkId: "memorial-to-enslaved-laborers", at: [210, 0], offset: [-18, 14] },
  },
  {
    id: "sigil-beta",
    name: "Beta Sigil",
    hint: "Look where every message on the bridge begins.",
    anchor: { landmarkId: "beta-bridge", at: [350, 420], offset: [8, -14] },
  },
  {
    id: "sigil-stadium",
    name: "Stadium Sigil",
    hint: "The loudest corner of Grounds keeps the quietest mark.",
    anchor: { landmarkId: "scott-stadium", at: [-900, 300], offset: [90, -70] },
  },
  {
    id: "sigil-jpj",
    name: "Arena Sigil",
    hint: "Near the arena, a seven waits past the gates.",
    anchor: { landmarkId: "john-paul-jones-arena", at: [420, -920], offset: [-60, 80] },
  },
];

export const MARK_COLLECT_RADIUS = 3.5;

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
export const SECRET_PHRASE = "wahoowa";

export interface BucketEntry {
  id: string;
  title: string;
  hint: string;
}

export const BUCKET_LIST: readonly BucketEntry[] = [
  { id: "first-steps", title: "Stand before the Rotunda", hint: "Discover the Rotunda." },
  { id: "lawn-day", title: "Walk the Lawn", hint: "Discover the Lawn." },
  { id: "homer-dash", title: "Run the Homer Dash", hint: "Finish the timed dash from Homer to the Rotunda." },
  { id: "beta-artist", title: "Leave your mark on Beta Bridge", hint: "Repaint the bridge yourself." },
  { id: "seven-awakened", title: "Wake the Seven Society", hint: "Some words, spoken after dusk, are heard." },
  { id: "all-marks", title: "Find all seven sigils", hint: "The Society marks Grounds in sevens." },
  { id: "glider", title: "Earn the glide", hint: "The Society rewards the thorough." },
  { id: "saber-debut", title: "Tag a maroon mascot", hint: "Foam only. Keep the rivalry friendly." },
  { id: "lighting-attendee", title: "Attend Lighting of the Lawn", hint: "Winter nights on the Lawn." },
  { id: "gameday", title: "Hear the Scott Stadium crowd", hint: "Afternoons near the bowl." },
  { id: "explorer", title: "Discover six landmarks", hint: "Wander far." },
  { id: "sociable", title: "Use a quick emote", hint: "Say hi without words." },
];

export function isBucketComplete(id: string, view: QuestStateView): boolean {
  switch (id) {
    case "first-steps":
      return view.discoveredLandmarks.includes("rotunda");
    case "lawn-day":
      return view.discoveredLandmarks.includes("the-lawn");
    case "homer-dash":
      return view.runsCompleted.includes("homer-dash");
    case "beta-artist":
      return view.paintsApplied > 0;
    case "seven-awakened":
      return view.secretStage !== "dormant";
    case "all-marks":
      return view.foundMarks.length >= SEVEN_MARKS.length;
    case "glider":
      return view.unlockedGlide;
    case "saber-debut":
      return view.saberTags > 0;
    case "lighting-attendee":
      return view.eventsAttended.includes("lighting-of-the-lawn");
    case "gameday":
      return view.eventsAttended.includes("scott-stadium-crowd");
    case "explorer":
      return view.discoveredLandmarks.length >= 6;
    case "sociable":
      return view.emotesUsed.length >= 1;
    default:
      return false;
  }
}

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

export interface EchoDef {
  id: string;
  name: string;
  hint: string;
  anchor: Anchor;
}

/**
 * Grounds echoes: ten fragments of old-Grounds life the player hears by
 * walking over them. Unlike the Seven marks they are always active and
 * spread across the whole map, far beyond the Academical Village core.
 * `at` fallbacks carry the real-world coordinates so sparse worlds still
 * place the echoes correctly.
 */
export const ECHOES: readonly EchoDef[] = [
  {
    id: "echo-rotunda-sing",
    name: "Rotunda Sing",
    hint: "The welcome the first-years never forget.",
    anchor: { landmarkId: "rotunda", at: [-8.7, 0.2], offset: [6, 4] },
  },
  {
    id: "echo-newcomb",
    name: "Newcomb Lunch Line",
    hint: "Noon crowds still queue in spirit.",
    anchor: { landmarkId: "newcomb-hall", at: [-284.4, 24.4], offset: [8, -6] },
  },
  {
    id: "echo-corner",
    name: "Corner Rally",
    hint: "Game-day noise drifts up the block.",
    anchor: { landmarkId: "the-corner", at: [314.9, -68.9], offset: [-12, 8] },
  },
  {
    id: "echo-shannon",
    name: "Midnight Oil",
    hint: "Stacks of pages, a whispered deadline.",
    anchor: { landmarkId: "shannon-library", at: [-164.3, 103.3], offset: [10, -10] },
  },
  {
    id: "echo-memorial",
    name: "Names in the Stone",
    hint: "A ring of memory, spoken softly.",
    anchor: { landmarkId: "memorial-to-enslaved-laborers", at: [166.7, -38.0], offset: [0, -18] },
  },
  {
    id: "echo-madbowl",
    name: "Mad Bowl Pickup",
    hint: "Shirts vs. skins in the sunken field.",
    anchor: { landmarkId: "madison-bowl", at: [102.1, 248.8] },
  },
  {
    id: "echo-amp",
    name: "Amphitheatre Chorus",
    hint: "Pitch pipes tune under open sky.",
    anchor: { landmarkId: "mcintire-amphitheatre", at: [-215.3, -240.3], offset: [0, 12] },
  },
  {
    id: "echo-fralin",
    name: "Gallery Light",
    hint: "Quiet rooms, loud ideas.",
    anchor: { landmarkId: "fralin-museum", at: [32.3, 293.8], offset: [8, 0] },
  },
  {
    id: "echo-davenport",
    name: "Davenport Doubleheader",
    hint: "The crack of the bat off the Blue Ridge.",
    anchor: { landmarkId: "davenport-field", at: [-931.1, 1109.4], offset: [0, -30] },
  },
  {
    id: "echo-ohill",
    name: "O-Hill Line",
    hint: "The dining hall line that never quite ends.",
    anchor: { landmarkId: "observatory-hill", at: [-1555.4, -12.2], offset: [20, 0] },
  },
];

export const ECHO_COLLECT_RADIUS = 4;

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
 * that keeps exploration rewarding between quests.
 */
export const TRADITIONS: readonly TraditionDef[] = [
  {
    id: "corner-lunch",
    label: "Grab lunch on The Corner",
    title: "Corner Lunch",
    anchor: { landmarkId: "the-corner", at: [314.9, -68.9], offset: [-20, 10] },
    radius: 14,
    hours: [9, 22],
    toast: "A paper-wrapped lunch from The Corner. Worth the line.",
  },
  {
    id: "ohill-sunset",
    label: "Watch the O-Hill sunset",
    title: "O-Hill Sunset",
    anchor: { landmarkId: "observatory-hill", at: [-1555.4, -12.2] },
    radius: 16,
    hours: [17, 20.5],
    toast: "The sun drops behind the mountains. O-Hill stays quiet.",
  },
  {
    id: "davenport-nine",
    label: "Catch an inning at Davenport",
    title: "Davenport Inning",
    anchor: { landmarkId: "davenport-field", at: [-931.1, 1109.4] },
    radius: 18,
    hours: [12, 19],
    toast: "The crack of the bat echoes off the Blue Ridge.",
  },
  {
    id: "madbowl-pickup",
    label: "Join a Mad Bowl pickup game",
    title: "Mad Bowl Pickup",
    anchor: { landmarkId: "madison-bowl", at: [102.1, 248.8] },
    radius: 16,
    hours: [10, 21],
    toast: "Shirts vs. skins until the lights come on.",
  },
  {
    id: "memorial-names",
    label: "Read the names at the Memorial",
    title: "Names Remembered",
    anchor: { landmarkId: "memorial-to-enslaved-laborers", at: [166.7, -38.0], offset: [0, -14] },
    radius: 12,
    toast: "You read the names. They are not forgotten.",
  },
  {
    id: "fralin-visit",
    label: "Visit The Fralin",
    title: "Fralin Visit",
    anchor: { landmarkId: "fralin-museum", at: [32.3, 293.8], offset: [6, -8] },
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
  { id: "first-echo", title: "Hear a Grounds echo", hint: "Something of the old Grounds still echoes out there." },
  { id: "echo-hunter", title: "Hear every echo", hint: "Ten echoes hide across Grounds." },
  { id: "tradition-keeper", title: "Honor four Grounds traditions", hint: "Live the Grounds the way students do." },
  { id: "ground-strider", title: "Earn the Grounds stride", hint: "The echoes teach you the short ways." },
  { id: "defend-the-grounds", title: "Defend the Grounds", hint: "Send a Hokie heckler waddling back over the Blue Ridge." },
];

/** Theatrical last words when a foam saber bonk ends the heckling. */
export const HECKLER_BONK_SURRENDER_LINES: readonly string[] = [
  "Bonked by foam! The shame! The maroon shame!",
  "I yield! Tell the Rotunda it wins this round!",
  "Retreating to Blacksburg — foam is my one weakness!",
];

/** Theatrical last words when sharper banter ends the heckling. */
export const HECKLER_HECKLE_SURRENDER_LINES: readonly string[] = [
  "Out-banter'd on my own road trip. The Grounds stand!",
  "Okay, okay — your Lawn is slightly above mid. SLIGHTLY.",
  "A Wahoo with a sharper tongue? I must lie down.",
];

/** Toast shown when the first repelled heckler drops the collectible. */
export const HOKIE_FEATHER_TOAST =
  "The heckler flees, dropping a Gobbler Feather. Collectible earned.";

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
    case "first-echo":
      return view.echoesFound.length >= 1;
    case "echo-hunter":
      return view.echoesFound.length >= ECHOES.length;
    case "tradition-keeper":
      return view.traditionsHonored.length >= TRADITION_KEEPER_COUNT;
    case "ground-strider":
      return view.unlockedStride;
    case "defend-the-grounds":
      return view.hecklersRepelled > 0;
    default:
      return false;
  }
}

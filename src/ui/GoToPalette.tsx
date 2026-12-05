import {
  CornerUpRight,
  GraduationCap,
  Hand,
  Landmark,
  Music2,
  PartyPopper,
  Scroll,
  Settings2,
  Shirt,
  Trees,
  Trophy,
  Users,
  Map as MapIcon,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import { CommandPalette, type CommandItem } from "@/components/motion/command-palette";
import { isUserFacingLandmark } from "@/game/world/place-presentation";
import { useInterface } from "@/lib/context";
import type { EmoteKind } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import type { WorldLandmark } from "@/types/world";

const LANDMARK_GROUP: Record<WorldLandmark["category"], string> = {
  core: "The Lawn",
  academic: "Academics",
  athletics: "Athletics",
  "student-life": "Student life",
  memorial: "Memorials",
  nature: "Nature",
};

const LANDMARK_ICON: Record<WorldLandmark["category"], LucideIcon> = {
  core: Landmark,
  academic: GraduationCap,
  athletics: Trophy,
  "student-life": Users,
  memorial: Scroll,
  nature: Trees,
};

const REGISTERED_BADGE = (
  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
    <span className="h-1.5 w-1.5 rotate-45 bg-primary" aria-hidden="true" />
    Registered
  </span>
);

/**
 * Ctrl/Cmd+K jump menu: every landmark becomes a teleport command, plus the
 * few interface actions worth one keystroke. Lives outside the overlay stack
 * so it works from anywhere in play.
 */
export function GoToPalette() {
  const { send } = useInterface();
  const phase = useInterfaceStore((s) => s.phase);
  const world = useInterfaceStore((s) => s.world);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);

  const items = useMemo<CommandItem[]>(() => {
    const landmarks = (world?.landmarks ?? [])
      .filter((l) => isUserFacingLandmark(l) && (!l.hidden || discovered.includes(l.id)))
      .map<CommandItem>((l) => ({
        id: `landmark-${l.id}`,
        label: l.name,
        group: LANDMARK_GROUP[l.category],
        icon: LANDMARK_ICON[l.category],
        keywords: [l.category, l.description, "walk there"],
        badge: discovered.includes(l.id) ? REGISTERED_BADGE : undefined,
        onSelect: () => send({ type: "teleport", landmarkId: l.id }),
      }));

    const actions: CommandItem[] = [
      {
        id: "open-map",
        label: "Open Grounds map",
        group: "Interface",
        icon: MapIcon,
        hint: "M",
        onSelect: () => openOverlay("map"),
      },
      {
        id: "customize",
        label: "Change your look",
        group: "Interface",
        icon: Shirt,
        hint: "C",
        onSelect: () => openOverlay("customize"),
      },
      {
        id: "settings",
        label: "Settings",
        group: "Interface",
        icon: Settings2,
        onSelect: () => openOverlay("settings"),
      },
    ];

    const emotes = (
      [
        ["wave", Hand],
        ["cheer", PartyPopper],
        ["dance", Music2],
        ["point", CornerUpRight],
      ] as Array<[EmoteKind, typeof Hand]>
    ).map<CommandItem>(([emote, icon]) => ({
      id: `emote-${emote}`,
      label: `${emote[0]!.toUpperCase()}${emote.slice(1)}`,
      group: "Emotes",
      icon,
      keywords: ["emote"],
      onSelect: () => send({ type: "emote", emote }),
    }));

    return [...landmarks, ...actions, ...emotes];
  }, [world, discovered, send, openOverlay]);

  if (phase !== "game") return null;

  return (
    <CommandPalette
      items={items}
      shortcut="k"
      placeholder="Where to, Hoo?"
      emptyMessage="No place on the register by that name. Try Rotunda or Beta Bridge."
      recent="uva-sim-palette-recent"
      labels={{
        results: "Grounds register",
        list: "Grounds commands",
        dialog: "Grounds command palette",
      }}
      className="border-border-strong/60 bg-popover/95 backdrop-blur-xl"
    />
  );
}

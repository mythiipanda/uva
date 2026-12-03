import { CornerUpRight, Hand, MapPin, Music2, PartyPopper, Settings2, Shirt, Map as MapIcon } from "lucide-react";
import { useMemo } from "react";
import { CommandPalette, type CommandItem } from "@/components/motion/command-palette";
import { isUserFacingLandmark } from "@/game/world/place-presentation";
import { useInterface } from "@/lib/context";
import type { EmoteKind } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";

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
        group: "Grounds",
        icon: MapPin,
        keywords: [l.category, l.description],
        badge: discovered.includes(l.id) ? (
          <span className="text-[10px] font-semibold uppercase tracking-wider text-uva-orange">
            Registered
          </span>
        ) : undefined,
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
        label: "Customize your Cavalier",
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
      ...(
        [
          ["wave", Hand],
          ["cheer", PartyPopper],
          ["dance", Music2],
          ["point", CornerUpRight],
        ] as Array<[EmoteKind, typeof Hand]>
      ).map<CommandItem>(([emote, icon]) => ({
        id: `emote-${emote}`,
        label: `Emote: ${emote[0]!.toUpperCase()}${emote.slice(1)}`,
        group: "Interface",
        icon,
        onSelect: () => send({ type: "emote", emote }),
      })),
    ];

    return [...landmarks, ...actions];
  }, [world, discovered, send, openOverlay]);

  if (phase !== "game") return null;

  return (
    <CommandPalette
      items={items}
      shortcut="k"
      placeholder="Where to, Hoo?"
      emptyMessage="Nothing on the register by that name."
      recent="uva-sim-palette-recent"
      labels={{ results: "Grounds" }}
    />
  );
}

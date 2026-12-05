import { Dices } from "lucide-react";
import { Button } from "@/components/motion/button";
import {
  ColorSelector,
  ColorSelectorItem,
  ColorSelectorLabel,
  ColorSelectorList,
} from "@/components/motion/color-selector";
import type { PlayerCustomization } from "@/types/game";
import { useInterface } from "@/lib/context";
import { HAT_OPTIONS, PANTS_COLORS, SHIRT_COLORS, SKIN_TONES, UVA } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import { PanelChrome } from "./PanelChrome";
import { Segmented, TextInput } from "./controls";

function CavalierFigure({ customization }: { customization: PlayerCustomization }) {
  const { skinTone, shirtColor, pantsColor, hat } = customization;
  return (
    <svg viewBox="0 0 120 168" className="h-48 w-auto sm:h-56" role="img" aria-label="Your Cavalier preview">
      <ellipse cx="60" cy="160" rx="34" ry="5" fill={UVA.ink} fillOpacity={0.6} />
      <rect x="46" y="118" width="11" height="38" rx="4" fill={pantsColor} />
      <rect x="63" y="118" width="11" height="38" rx="4" fill={pantsColor} />
      <rect x="40" y="66" width="40" height="56" rx="10" fill={shirtColor} />
      <rect x="30" y="70" width="9" height="34" rx="4.5" fill={shirtColor} transform="rotate(8 34 72)" />
      <rect x="81" y="70" width="9" height="34" rx="4.5" fill={shirtColor} transform="rotate(-8 86 72)" />
      <circle cx="60" cy="46" r="20" fill={skinTone} />
      {hat === "cap" ? (
        <g>
          <path d="M40 42 a20 20 0 0 1 40 0 z" fill="var(--color-uva-blue)" />
          <rect x="58" y="38" width="26" height="6" rx="3" fill="var(--color-uva-blue)" />
          <circle cx="60" cy="26" r="2.6" fill="var(--color-uva-orange)" />
        </g>
      ) : null}
      {hat === "beanie" ? (
        <g>
          <path d="M40 44 a20 22 0 0 1 40 0 v-4 h-40 z" fill="var(--color-brick)" />
          <rect x="38" y="40" width="44" height="7" rx="3.5" fill="var(--color-brick)" />
          <circle cx="60" cy="24" r="4" fill="var(--color-brick)" />
        </g>
      ) : null}
      {hat === "cavalier" ? (
        <g>
          <ellipse cx="60" cy="34" rx="26" ry="6" fill="var(--color-uva-blue)" />
          <path d="M46 34 a14 14 0 0 1 28 0 z" fill="var(--color-uva-blue)" />
          <path d="M76 28 q10 -14 4 -22" stroke="var(--color-uva-orange)" strokeWidth="3" fill="none" strokeLinecap="round" />
        </g>
      ) : null}
      <circle cx="53" cy="45" r="2.2" fill="var(--color-uva-ink)" />
      <circle cx="67" cy="45" r="2.2" fill="var(--color-uva-ink)" />
      <path d="M55 54 q5 4 10 0" stroke="var(--color-uva-ink)" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function CustomizePanel() {
  const { send } = useInterface();
  const customization = useInterfaceStore((s) => s.customization);
  const updateCustomization = useInterfaceStore((s) => s.updateCustomization);
  const surpriseMe = useInterfaceStore((s) => s.surpriseMe);
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);

  const patch = (next: Partial<PlayerCustomization>) => {
    const merged = { ...customization, ...next };
    updateCustomization(next);
    send({ type: "apply-customization", customization: merged });
  };

  return (
    <PanelChrome title="Your Cavalier" onClose={closeOverlay} size="lg">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="order-2 min-w-0 space-y-6 lg:order-1">
          <div>
            <label htmlFor="display-name" className="block text-sm font-semibold text-foreground">
              Name over your head
            </label>
            <TextInput
              id="display-name"
              value={customization.displayName}
              onChange={(event) => patch({ displayName: event.target.value })}
              maxLength={24}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              className="mt-2"
              placeholder="Wahoo"
            />
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Other walkers see this name when the Grounds are online.
            </p>
          </div>

          <div className="border-t border-border/70 pt-5">
            <ColorSelector
              value={customization.shirtColor}
              onValueChange={(shirtColor) => patch({ shirtColor })}
            >
              <ColorSelectorLabel className="text-sm font-semibold text-foreground">Jersey</ColorSelectorLabel>
              <ColorSelectorList>
                {SHIRT_COLORS.map((color) => (
                  <ColorSelectorItem key={color} value={color} color={color} label={`Jersey ${color}`} />
                ))}
              </ColorSelectorList>
            </ColorSelector>
          </div>

          <div className="border-t border-border/70 pt-5">
            <ColorSelector
              value={customization.pantsColor}
              onValueChange={(pantsColor) => patch({ pantsColor })}
            >
              <ColorSelectorLabel className="text-sm font-semibold text-foreground">Trousers</ColorSelectorLabel>
              <ColorSelectorList>
                {PANTS_COLORS.map((color) => (
                  <ColorSelectorItem key={color} value={color} color={color} label={`Trousers ${color}`} />
                ))}
              </ColorSelectorList>
            </ColorSelector>
          </div>

          <div className="border-t border-border/70 pt-5">
            <ColorSelector
              value={customization.skinTone}
              onValueChange={(skinTone) => patch({ skinTone })}
            >
              <ColorSelectorLabel className="text-sm font-semibold text-foreground">Complexion</ColorSelectorLabel>
              <ColorSelectorList>
                {SKIN_TONES.map((color) => (
                  <ColorSelectorItem key={color} value={color} color={color} label={`Complexion ${color}`} />
                ))}
              </ColorSelectorList>
            </ColorSelector>
          </div>

          <div className="border-t border-border/70 pt-5">
            <p className="mb-3 text-sm font-semibold text-foreground">Hat</p>
            <Segmented<PlayerCustomization["hat"]>
              ariaLabel="Hat"
              value={customization.hat}
              onChange={(hat) => patch({ hat })}
              options={HAT_OPTIONS.map((hat) => ({ value: hat.id, label: hat.label }))}
            />
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-5">
            <p className="text-xs leading-5 text-muted-foreground">
              Walk the Lawn in a kit of your own.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                surpriseMe();
                send({
                  type: "apply-customization",
                  customization: useInterfaceStore.getState().customization,
                });
              }}
              className="shrink-0"
            >
              <Dices className="h-4 w-4 text-primary" aria-hidden="true" />
              Surprise me
            </Button>
          </div>
        </div>

        <aside className="order-1 flex flex-col items-center justify-center border-b border-border/70 pb-6 lg:order-2 lg:border-b-0 lg:border-l lg:pb-0 lg:pl-8">
          <CavalierFigure customization={customization} />
          <div className="mt-2 text-center">
            <p className="text-sm font-semibold text-foreground">{customization.displayName || "Wahoo"}</p>
            <p className="mt-1 text-xs text-muted-foreground">Ready for the Lawn</p>
          </div>
        </aside>
      </div>
    </PanelChrome>
  );
}

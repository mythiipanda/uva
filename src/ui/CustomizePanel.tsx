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
import { cn } from "@/lib/utils";
import { PanelChrome } from "./PanelChrome";
import { TextInput } from "./controls";

function CavalierFigure({ customization }: { customization: PlayerCustomization }) {
  const { skinTone, shirtColor, pantsColor, hat } = customization;
  return (
    <svg viewBox="0 0 120 168" className="h-56 w-auto" role="img" aria-label="Your Cavalier preview">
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
    <PanelChrome
      title="Your Cavalier"
      onClose={closeOverlay}
      panelClassName="max-w-3xl"
    >
      <div className="grid gap-8 sm:grid-cols-[1fr_auto]">
        <div className="min-w-0 space-y-6">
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
          </div>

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

          <div>
            <p className="mb-3 text-sm font-semibold text-foreground">Hat</p>
            <div role="radiogroup" aria-label="Hat" className="grid grid-cols-2 gap-2">
              {HAT_OPTIONS.map((hat, index) => {
                const active = customization.hat === hat.id;
                return (
                  <Button
                    key={hat.id}
                    type="button"
                    variant="ghost"
                    role="radio"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => patch({ hat: hat.id })}
                    onKeyDown={(event) => {
                      const steps: Record<string, number> = {
                        ArrowRight: 1,
                        ArrowDown: 2,
                        ArrowLeft: -1,
                        ArrowUp: -2,
                      };
                      const step = steps[event.key];
                      if (step === undefined) return;
                      event.preventDefault();
                      const next = (index + step + HAT_OPTIONS.length) % HAT_OPTIONS.length;
                      patch({ hat: HAT_OPTIONS[next]!.id });
                      (event.currentTarget.parentElement
                        ?.querySelectorAll('[role="radio"]')[next] as HTMLElement | undefined)?.focus();
                    }}
                    className={cn(
                      "hover-lift h-auto justify-start rounded-control border px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-transparent",
                      active
                        ? "border-primary/70 bg-primary/15 text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {hat.label}
                  </Button>
                );
              })}
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              surpriseMe();
              send({
                type: "apply-customization",
                customization: useInterfaceStore.getState().customization,
              });
            }}
            className="uppercase tracking-widest"
          >
            <Dices className="h-4 w-4 text-primary" aria-hidden="true" />
            Surprise me
          </Button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="rounded-panel border border-border bg-muted/60 px-6 py-4">
            <CavalierFigure customization={customization} />
          </div>
          <p className="text-sm text-muted-foreground">
            {customization.displayName || "Wahoo"} of the Lawn
          </p>
        </div>
      </div>
    </PanelChrome>
  );
}

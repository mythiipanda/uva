import { Dices } from "lucide-react";
import {
  ColorSelector,
  ColorSelectorItem,
  ColorSelectorLabel,
  ColorSelectorList,
} from "@/components/motion/color-selector";
import type { PlayerCustomization } from "@/types/game";
import { useInterface } from "@/lib/context";
import { HAT_OPTIONS, PANTS_COLORS, SHIRT_COLORS, SKIN_TONES } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { PanelChrome } from "./PanelChrome";

function CavalierFigure({ customization }: { customization: PlayerCustomization }) {
  const { skinTone, shirtColor, pantsColor, hat } = customization;
  return (
    <svg viewBox="0 0 120 168" className="h-56 w-auto" role="img" aria-label="Your Cavalier preview">
      <ellipse cx="60" cy="160" rx="34" ry="5" fill="rgb(11 15 34 / 0.6)" />
      <rect x="46" y="118" width="11" height="38" rx="4" fill={pantsColor} />
      <rect x="63" y="118" width="11" height="38" rx="4" fill={pantsColor} />
      <rect x="40" y="66" width="40" height="56" rx="10" fill={shirtColor} />
      <rect x="30" y="70" width="9" height="34" rx="4.5" fill={shirtColor} transform="rotate(8 34 72)" />
      <rect x="81" y="70" width="9" height="34" rx="4.5" fill={shirtColor} transform="rotate(-8 86 72)" />
      <circle cx="60" cy="46" r="20" fill={skinTone} />
      {hat === "cap" ? (
        <g>
          <path d="M40 42 a20 20 0 0 1 40 0 z" fill="#232D4B" />
          <rect x="58" y="38" width="26" height="6" rx="3" fill="#232D4B" />
          <circle cx="60" cy="26" r="2.6" fill="#E57200" />
        </g>
      ) : null}
      {hat === "beanie" ? (
        <g>
          <path d="M40 44 a20 22 0 0 1 40 0 v-4 h-40 z" fill="#7A2830" />
          <rect x="38" y="40" width="44" height="7" rx="3.5" fill="#9B3F32" />
          <circle cx="60" cy="24" r="4" fill="#9B3F32" />
        </g>
      ) : null}
      {hat === "cavalier" ? (
        <g>
          <ellipse cx="60" cy="34" rx="26" ry="6" fill="#232D4B" />
          <path d="M46 34 a14 14 0 0 1 28 0 z" fill="#232D4B" />
          <path d="M76 28 q10 -14 4 -22" stroke="#E57200" strokeWidth="3" fill="none" strokeLinecap="round" />
        </g>
      ) : null}
      <circle cx="53" cy="45" r="2.2" fill="#0B0F22" />
      <circle cx="67" cy="45" r="2.2" fill="#0B0F22" />
      <path d="M55 54 q5 4 10 0" stroke="#0B0F22" strokeWidth="1.6" fill="none" strokeLinecap="round" />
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
            <label htmlFor="display-name" className="block text-sm font-semibold text-parchment">
              Name over your head
            </label>
            <input
              id="display-name"
              value={customization.displayName}
              onChange={(event) => patch({ displayName: event.target.value })}
              maxLength={24}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              className="chip mt-2 w-full rounded-xl px-4 py-2.5 text-base text-parchment placeholder:text-parchment-dim/50 focus:outline-2 focus:outline-uva-orange"
              placeholder="Wahoo"
            />
          </div>

          <ColorSelector
            value={customization.shirtColor}
            onValueChange={(shirtColor) => patch({ shirtColor })}
          >
            <ColorSelectorLabel className="text-sm font-semibold text-parchment">Jersey</ColorSelectorLabel>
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
            <ColorSelectorLabel className="text-sm font-semibold text-parchment">Trousers</ColorSelectorLabel>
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
            <ColorSelectorLabel className="text-sm font-semibold text-parchment">Complexion</ColorSelectorLabel>
            <ColorSelectorList>
              {SKIN_TONES.map((color) => (
                <ColorSelectorItem key={color} value={color} color={color} label={`Complexion ${color}`} />
              ))}
            </ColorSelectorList>
          </ColorSelector>

          <div>
            <p className="mb-3 text-sm font-semibold text-parchment">Hat</p>
            <div role="radiogroup" aria-label="Hat" className="grid grid-cols-2 gap-2">
              {HAT_OPTIONS.map((hat, index) => {
                const active = customization.hat === hat.id;
                return (
                  <button
                    key={hat.id}
                    type="button"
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
                      "press hover-lift rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-colors",
                      active
                        ? "border-uva-orange/70 bg-uva-orange/15 text-parchment"
                        : "border-border text-parchment-dim hover:text-parchment",
                    )}
                  >
                    {hat.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              surpriseMe();
              send({
                type: "apply-customization",
                customization: useInterfaceStore.getState().customization,
              });
            }}
            className="press chip hover-lift inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-[0.16em] text-parchment hover:border-parchment/30"
          >
            <Dices className="h-4 w-4 text-uva-orange" aria-hidden="true" />
            Surprise me
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="rounded-2xl border border-white/10 bg-uva-navy/60 px-6 py-4">
            <CavalierFigure customization={customization} />
          </div>
          <p className="text-sm text-parchment-dim">
            {customization.displayName || "Wahoo"} of the Lawn
          </p>
        </div>
      </div>
    </PanelChrome>
  );
}

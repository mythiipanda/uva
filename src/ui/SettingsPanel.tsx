import {
  CloudSun,
  Flower2,
  Leaf,
  Moon,
  Snowflake,
  Sun,
  Sunrise,
  Sunset,
  Timer,
} from "lucide-react";
import type { ReactNode } from "react";
import type { QualityPreference, Season } from "@/types/game";
import { useInterface } from "@/lib/context";
import { QUALITY_LABEL, SEASON_LABEL, TIME_LABEL } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import { PanelChrome } from "./PanelChrome";
import { Segmented, Toggle } from "./controls";

function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-6 first:pt-0">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="mt-3 border-t border-border/70">{children}</div>
    </section>
  );
}

function ChoiceRow({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="border-b border-border/70 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function SwitchRow({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex min-h-16 items-center justify-between gap-4 border-b border-border/70 py-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export function SettingsPanel() {
  const { send } = useInterface();
  const settings = useInterfaceStore((s) => s.settings);
  const updateSettings = useInterfaceStore((s) => s.updateSettings);
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);

  const patch = (next: Partial<typeof settings>) => {
    updateSettings(next);
    send({ type: "apply-settings", settings: next });
  };

  return (
    <PanelChrome title="Settings" onClose={closeOverlay}>
      <SettingSection title="Grounds atmosphere">
        <ChoiceRow label="Season" hint="Grounds palette">
          <Segmented<Season>
            ariaLabel="Season"
            value={settings.season}
            onChange={(season) => patch({ season })}
            options={[
              { value: "spring", label: <><Flower2 className="h-3.5 w-3.5" />{SEASON_LABEL.spring}</> },
              { value: "summer", label: <><Sun className="h-3.5 w-3.5" />{SEASON_LABEL.summer}</> },
              { value: "autumn", label: <><Leaf className="h-3.5 w-3.5" />{SEASON_LABEL.autumn}</> },
              { value: "winter", label: <><Snowflake className="h-3.5 w-3.5" />{SEASON_LABEL.winter}</> },
            ]}
          />
        </ChoiceRow>

        <ChoiceRow label="Time of day" hint="Live follows your clock">
          <Segmented
            ariaLabel="Time of day"
            value={settings.timeOfDay}
            onChange={(timeOfDay) => patch({ timeOfDay })}
            options={[
              { value: "live", label: <><Timer className="h-3.5 w-3.5" />{TIME_LABEL.live}</> },
              { value: "dawn", label: <><Sunrise className="h-3.5 w-3.5" />{TIME_LABEL.dawn}</> },
              { value: "day", label: <><Sun className="h-3.5 w-3.5" />{TIME_LABEL.day}</> },
              { value: "sunset", label: <><Sunset className="h-3.5 w-3.5" />{TIME_LABEL.sunset}</> },
              { value: "night", label: <><Moon className="h-3.5 w-3.5" />{TIME_LABEL.night}</> },
            ]}
          />
        </ChoiceRow>
      </SettingSection>

      <SettingSection title="Play and access">
        <ChoiceRow label="Quality" hint="Auto adapts detail for smooth motion">
          <Segmented<QualityPreference>
            ariaLabel="Render quality"
            value={settings.qualityPreference}
            onChange={(qualityPreference) => patch({ qualityPreference })}
            options={(["auto", "low", "medium", "high"] as const).map((q) => ({
              value: q,
              label: QUALITY_LABEL[q],
            }))}
          />
        </ChoiceRow>

        <SwitchRow label="First person" hint="Camera at walking eye level">
          <Toggle
            label="First person"
            checked={settings.firstPerson}
            onChange={(firstPerson) => patch({ firstPerson })}
          />
        </SwitchRow>

        <SwitchRow label="Reduced motion" hint="Calms springs, reveals, and nonessential movement">
          <Toggle
            label="Reduced motion"
            checked={settings.reducedMotion}
            onChange={(reducedMotion) => patch({ reducedMotion })}
          />
        </SwitchRow>

        <SwitchRow label="Sound" hint="Interface cues and quiet Grounds ambience">
          <Toggle label="Sound" checked={settings.sound} onChange={(sound) => patch({ sound })} />
        </SwitchRow>
      </SettingSection>

      <div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
        <CloudSun className="h-3.5 w-3.5" aria-hidden="true" />
        Saved on this device and applied immediately.
      </div>
    </PanelChrome>
  );
}

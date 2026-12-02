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
import type { QualityPreference, Season } from "@/types/game";
import { useInterface } from "@/lib/context";
import { QUALITY_LABEL, SEASON_LABEL, TIME_LABEL } from "@/lib/interface";
import { useInterfaceStore } from "@/lib/store";
import { PanelChrome } from "./PanelChrome";
import { Segmented, Toggle } from "./controls";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 border-b border-border/60 py-4 last:border-0">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-semibold text-parchment">{label}</p>
        {hint ? <p className="text-[11px] text-parchment-dim/70">{hint}</p> : null}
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
      <Row label="Quality" hint="Auto adapts detail for smooth motion">
        <Segmented<QualityPreference>
          ariaLabel="Render quality"
          value={settings.qualityPreference}
          onChange={(qualityPreference) => patch({ qualityPreference })}
          options={(["auto", "low", "medium", "high"] as const).map((q) => ({
            value: q,
            label: QUALITY_LABEL[q],
          }))}
        />
      </Row>

      <Row label="Season" hint="Grounds palette">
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
      </Row>

      <Row label="Time of day" hint="Live follows your clock">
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
      </Row>

      <Row label="Sound" hint="Interface sounds">
        <Toggle label="Sound" checked={settings.sound} onChange={(sound) => patch({ sound })} />
      </Row>

      <Row label="Reduced motion" hint="Calms springs and reveals">
        <Toggle
          label="Reduced motion"
          checked={settings.reducedMotion}
          onChange={(reducedMotion) => patch({ reducedMotion })}
        />
      </Row>

      <Row label="First person" hint="Camera at eye level">
        <Toggle
          label="First person"
          checked={settings.firstPerson}
          onChange={(firstPerson) => patch({ firstPerson })}
        />
      </Row>

      <div className="mt-4 flex items-center gap-2 text-[11px] text-parchment-dim/70">
        <CloudSun className="h-3.5 w-3.5" aria-hidden="true" />
        Settings are saved on this device.
      </div>
    </PanelChrome>
  );
}

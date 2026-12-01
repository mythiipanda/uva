import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { AnimatedToastStack, useAnimatedToastStack } from "@/components/motion/animated-toast-stack";
import { confetti } from "@/components/motion/confetti";
import { InterfaceProvider } from "@/lib/context";
import type { AppInterface } from "@/lib/interface";
import { SoundProvider } from "@/lib/sound";
import { useInterfaceStore, type EventEffects } from "@/lib/store";
import { loadWorldData } from "@/lib/world-data";
import type { GameEvent } from "@/types/game";
import { BootVeil } from "./BootVeil";
import { ChatDock } from "./ChatDock";
import { CustomizePanel } from "./CustomizePanel";
import { GoToPalette } from "./GoToPalette";
import { Hud } from "./Hud";
import { MapOverlay } from "./MapOverlay";
import { PausePanel } from "./PausePanel";
import { SettingsPanel } from "./SettingsPanel";
import { StartMenu } from "./StartMenu";
import { TouchControls } from "./TouchControls";

const SNAPSHOT_MS = 250;
const BOOT_MIN_MS = 1400;
const CONFETTI_COLORS = ["#E57200", "#FF8A12", "#F2EAD6", "#009FDF", "#FDDA24"];

export interface AppShellProps {
  /** Command surface over the mounted engine. */
  driver: AppInterface;
  /** App registers the shell's reactor so engine events can surface as toasts. */
  subscribeEvents: (handler: (event: GameEvent, effects: EventEffects) => void) => void;
}

/**
 * The whole interface around the canvas: boot veil, menu, HUD, overlays,
 * chat, touch controls, toasts, sound. Reads the engine through `driver`
 * (4 Hz snapshot poll — no per-frame state) and reacts to events pushed
 * through `subscribeEvents`.
 */
export function AppShell({ driver, subscribeEvents }: AppShellProps) {
  const phase = useInterfaceStore((s) => s.phase);
  const overlay = useInterfaceStore((s) => s.overlay);
  const soundOn = useInterfaceStore((s) => s.settings.sound);
  const { toasts, showToast, dismissToast, pause, resume } = useAnimatedToastStack({
    limit: 4,
  });
  const [bootProgress, setBootProgress] = useState(0);
  const networkToastSeen = useRef(new Set<string>());

  // World data: the shell owns the fetch so the engine sees a ready world.
  useEffect(() => {
    let cancelled = false;
    loadWorldData()
      .then(({ world }) => {
        if (!cancelled) useInterfaceStore.getState().setWorld(world);
      })
      .catch(() => {
        if (!cancelled) useInterfaceStore.getState().setWorld(null, true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Boot veil: ease toward done, hold a minimum beat, then lift.
  useEffect(() => {
    if (phase !== "boot") return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const { world, worldError, bootDone } = useInterfaceStore.getState();
      const ready = world !== null || worldError;
      const target = ready ? 1 : 0.8;
      setBootProgress((p) => p + (target - p) * 0.08);
      if (ready && t - t0 > BOOT_MIN_MS) {
        bootDone();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Low-cadence snapshot poll: place, position, counts. Never per frame.
  useEffect(() => {
    const id = window.setInterval(() => {
      useInterfaceStore.getState().applySnapshot(driver.snapshot());
    }, SNAPSHOT_MS);
    return () => window.clearInterval(id);
  }, [driver]);

  // Engine events → toasts and confetti.
  useEffect(() => {
    subscribeEvents((_event, effects) => {
      if (effects.newDiscovery) {
        showToast({
          title: effects.newDiscovery.name,
          description: "Registered on the Grounds",
          status: "success",
        });
        confetti({ colors: CONFETTI_COLORS, count: 60, power: 0.9 });
      }
      const net = effects.networkChanged;
      const inGame = useInterfaceStore.getState().phase === "game";
      if (net && inGame && !networkToastSeen.current.has(net)) {
        networkToastSeen.current.add(net);
        if (net === "online") {
          showToast({ title: "Back online", description: "Other Wahoos are on the Lawn.", status: "success" });
        } else if (net === "degraded") {
          showToast({ title: "Connection unsteady", status: "loading" });
        } else if (net === "offline") {
          showToast({ title: "Offline", description: "The Grounds still walk solo.", status: "neutral" });
        }
      }
      for (const gameplay of effects.gameplay ?? []) {
        if (gameplay.type === "toast") {
          showToast({ title: gameplay.text, status: gameplay.tone === "warn" ? "error" : gameplay.tone === "secret" ? "success" : "info" });
        } else if (gameplay.type === "run-started") {
          showToast({ title: gameplay.name, description: "Run started — go.", status: "loading" });
        } else if (gameplay.type === "run-finished") {
          showToast({
            title: `${gameplay.name}: ${(gameplay.elapsedMs / 1000).toFixed(1)}s`,
            description: `${gameplay.medal}${gameplay.best ? " · personal best" : ""}`,
            status: "success",
          });
          confetti({ colors: CONFETTI_COLORS, count: gameplay.best ? 70 : 30, power: 0.7 });
        } else if (gameplay.type === "unlock-granted") {
          showToast({
            title: gameplay.unlock === "glide" ? "Glide unlocked" : "Foam saber unlocked",
            description: "The Seven Society remembers.",
            status: "success",
          });
          confetti({ colors: CONFETTI_COLORS, count: 90, power: 1 });
        } else if (gameplay.type === "paint-applied" && !gameplay.remote) {
          showToast({ title: "Beta Bridge repainted", description: gameplay.name, status: "success" });
        } else if (gameplay.type === "saber-tag") {
          showToast({ title: "Mascot tagged", description: `${gameplay.combo} hit combo`, status: "success" });
        }
      }
    });
  }, [subscribeEvents, showToast]);

  // Shell-level keys. Escape owns the overlay stack; typing stays in inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing =
        el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
      const { phase: p, overlay: o, openOverlay, closeOverlay, setChatOpen } =
        useInterfaceStore.getState();

      if (e.key === "Escape") {
        if (typing) return;
        if (o) {
          closeOverlay();
          if (o === "pause") driver.send({ type: "resume" });
        } else if (p === "game") {
          openOverlay("pause");
          driver.send({ type: "pause" });
        }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || p !== "game") return;

      if (e.key === "m" || e.key === "M") {
        if (o === "map") closeOverlay();
        else if (!o) openOverlay("map");
      } else if (e.key === "c" || e.key === "C") {
        if (o === "customize") closeOverlay();
        else if (!o) openOverlay("customize");
      } else if (e.key === "Enter" && !o) {
        setChatOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [driver]);

  return (
    <SoundProvider enabled={soundOn}>
      <InterfaceProvider value={driver}>
        <div className="uva-app">
          <Hud />
          <ChatDock />
          <TouchControls />
          <GoToPalette />

          <AnimatePresence>
            {phase === "menu" ? <StartMenu key="menu" /> : null}
          </AnimatePresence>

          <AnimatePresence>
            {overlay === "settings" ? <SettingsPanel key="settings" /> : null}
            {overlay === "customize" ? <CustomizePanel key="customize" /> : null}
            {overlay === "map" ? <MapOverlay key="map" /> : null}
            {overlay === "pause" ? <PausePanel key="pause" /> : null}
          </AnimatePresence>

          <AnimatePresence>
            {phase === "boot" ? <BootVeil key="boot" progress={bootProgress} /> : null}
          </AnimatePresence>
        </div>
      </InterfaceProvider>
      <AnimatedToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onPause={pause}
        onResume={resume}
        position="bottom-center"
        className="bottom-44 sm:bottom-6"
        sound
        fixed
      />
    </SoundProvider>
  );
}

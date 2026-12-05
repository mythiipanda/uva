import { AnimatePresence, MotionConfig } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatedToastStack, useAnimatedToastStack } from "@/components/motion/animated-toast-stack";
import { confetti } from "@/components/motion/confetti";
import { InterfaceProvider } from "@/lib/context";
import { UVA, type AppInterface } from "@/lib/interface";
import { overlayCloseResumesGame } from "@/lib/overlay-state";
import { SoundProvider } from "@/lib/sound";
import { useInterfaceStore, type EventEffects } from "@/lib/store";
import { loadWorldData } from "@/lib/world-data";
import type { GameEvent } from "@/types/game";
import { bootCanComplete, bootProgressAt } from "./boot-progress";
import { navigationTeleportFeedback } from "./navigation-feedback";
import {
  BOOT_VEIL_REMOVAL_MS,
  reduceBootVeilLifecycle,
  type BootVeilLifecycleState,
} from "./boot-veil-lifecycle";
import { BootVeil } from "./BootVeil";
import { Hud } from "./Hud";
import { StartMenu } from "./StartMenu";

// Deferred UI: game-phase docks and overlay panels stay out of the entry
// bundle. Chunks are prefetched on idle once the boot veil lifts, so the first
// open still renders instantly.
const loadChatDock = () => import("./ChatDock");
const loadCustomizePanel = () => import("./CustomizePanel");
const loadGoToPalette = () => import("./GoToPalette");
const loadMapOverlay = () => import("./MapOverlay");
const loadPausePanel = () => import("./PausePanel");
const loadSettingsPanel = () => import("./SettingsPanel");
const loadTouchControls = () => import("./TouchControls");

const ChatDock = lazy(() => loadChatDock().then((m) => ({ default: m.ChatDock })));
const CustomizePanel = lazy(() => loadCustomizePanel().then((m) => ({ default: m.CustomizePanel })));
const GoToPalette = lazy(() => loadGoToPalette().then((m) => ({ default: m.GoToPalette })));
const MapOverlay = lazy(() => loadMapOverlay().then((m) => ({ default: m.MapOverlay })));
const PausePanel = lazy(() => loadPausePanel().then((m) => ({ default: m.PausePanel })));
const SettingsPanel = lazy(() => loadSettingsPanel().then((m) => ({ default: m.SettingsPanel })));
const TouchControls = lazy(() => loadTouchControls().then((m) => ({ default: m.TouchControls })));

function prefetchDeferredUi(): void {
  void loadChatDock();
  void loadCustomizePanel();
  void loadGoToPalette();
  void loadMapOverlay();
  void loadPausePanel();
  void loadSettingsPanel();
  void loadTouchControls();
}

interface IdleWindow {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
}

const SNAPSHOT_MS = 250;
const BOOT_PROGRESS_TICK_MS = 50;
const CONFETTI_COLORS = [UVA.orange, UVA.orangeBright, UVA.parchment, UVA.cyan, UVA.yellow];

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
  const reducedMotion = useInterfaceStore((s) => s.settings.reducedMotion);
  const worldError = useInterfaceStore((s) => s.worldError);
  const { toasts, showToast, dismissToast, pause, resume } = useAnimatedToastStack({
    limit: 4,
  });
  const [bootProgress, setBootProgress] = useState(0);
  const [bootVeilState, setBootVeilState] = useState<BootVeilLifecycleState>(() =>
    phase === "boot" ? "active" : "detached",
  );
  const nextBootVeilState = reduceBootVeilLifecycle({
    state: bootVeilState,
    bootActive: phase === "boot",
    reducedMotion,
  });
  if (nextBootVeilState !== bootVeilState) setBootVeilState(nextBootVeilState);
  const bootProgressStartedAt = useRef<number | null>(null);
  const fetchFraction = useRef(0);
  const networkToastSeen = useRef(new Set<string>());

  useLayoutEffect(() => {
    if (bootVeilState !== "exiting") return;
    const timeout = window.setTimeout(() => {
      setBootVeilState((current) => (current === "exiting" ? "detached" : current));
    }, BOOT_VEIL_REMOVAL_MS);
    return () => window.clearTimeout(timeout);
  }, [bootVeilState]);

  // World data: the shell owns the fetch so the engine sees a ready world.
  // The stream reports real byte fractions for the veil's progress bar.
  const loadWorld = useCallback(() => {
    let cancelled = false;
    fetchFraction.current = 0;
    loadWorldData((fraction) => {
      fetchFraction.current = fraction;
    })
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
  useEffect(() => loadWorld(), [loadWorld]);

  const retryWorld = useCallback(() => {
    useInterfaceStore.getState().setWorld(null, false);
    setBootProgress(0);
    bootProgressStartedAt.current = performance.now();
    loadWorld();
  }, [loadWorld]);

  // Boot veil: real fetch bytes fill most of the bar, the reveal beat the
  // rest. State moves only per whole percent — the bar itself smooths on
  // the compositor, so boot never renders per frame.
  useEffect(() => {
    if (phase !== "boot") return;
    let interval = 0;
    let completed = false;
    let lastPct = -1;
    const bootStartedAt = performance.now();
    bootProgressStartedAt.current = bootStartedAt;
    const tick = () => {
      const { world, worldError, bootDone } = useInterfaceStore.getState();
      if (worldError || completed) {
        // Bar frozen behind the veil's error state; retry restarts the attempt clock.
        return;
      }
      const now = performance.now();
      const bootElapsedMs = now - bootStartedAt;
      const progressElapsedMs = now - (bootProgressStartedAt.current ?? bootStartedAt);
      const ready = world !== null;
      const shown = bootProgressAt({
        elapsedMs: progressElapsedMs,
        fetchFraction: fetchFraction.current,
        worldReady: ready,
      });
      const pct = Math.round(shown * 100);
      if (pct !== lastPct) {
        lastPct = pct;
        setBootProgress(pct / 100);
      }
      if (bootCanComplete({ elapsedMs: bootElapsedMs, worldReady: ready, worldError })) {
        completed = true;
        window.clearInterval(interval);
        lastPct = 100;
        setBootProgress(1);
        bootDone();
      }
    };
    interval = window.setInterval(tick, BOOT_PROGRESS_TICK_MS);
    tick();
    return () => window.clearInterval(interval);
  }, [phase]);

  // Idle prefetch: deferred chunks arrive before the player reaches for them.
  useEffect(() => {
    if (phase === "boot") return;
    const idleWindow = window as Window & IdleWindow;
    if (typeof idleWindow.requestIdleCallback === "function") {
      const id = idleWindow.requestIdleCallback(prefetchDeferredUi, { timeout: 3000 });
      return () => idleWindow.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(prefetchDeferredUi, 0);
    return () => window.clearTimeout(id);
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
    subscribeEvents((event, effects) => {
      if (event.type === "navigation-teleport-result") {
        const landmarkName = useInterfaceStore.getState().world?.landmarks.find(
          (landmark) => landmark.id === event.landmarkId,
        )?.name;
        showToast(navigationTeleportFeedback(event, landmarkName));
      }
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
          showToast({ title: gameplay.text, status: gameplay.tone === "warn" ? "error" : "info" });
        } else if (gameplay.type === "paint-applied" && !gameplay.remote) {
          showToast({ title: "Beta Bridge repainted", description: gameplay.name, status: "success" });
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
      const shell = useInterfaceStore.getState();
      const { phase: p, overlay: o, openOverlay, closeOverlay, setChatOpen } = shell;

      if (e.key === "Escape") {
        if (typing) return;
        if (o) {
          const resumesGame = overlayCloseResumesGame(shell);
          closeOverlay();
          if (resumesGame) driver.send({ type: "resume" });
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
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
    <SoundProvider enabled={soundOn}>
      <InterfaceProvider value={driver}>
        <div className="uva-app">
          <Hud />
          <Suspense fallback={null}>
            <ChatDock />
          </Suspense>
          <Suspense fallback={null}>
            <TouchControls />
          </Suspense>
          <Suspense fallback={null}>
            <GoToPalette />
          </Suspense>

          <AnimatePresence>
            {phase === "menu" ? <StartMenu key="menu" /> : null}
          </AnimatePresence>

          <AnimatePresence>
            {overlay === "settings" ? (
              <Suspense key="settings" fallback={null}>
                <SettingsPanel />
              </Suspense>
            ) : null}
            {overlay === "customize" ? (
              <Suspense key="customize" fallback={null}>
                <CustomizePanel />
              </Suspense>
            ) : null}
            {overlay === "map" ? (
              <Suspense key="map" fallback={null}>
                <MapOverlay />
              </Suspense>
            ) : null}
            {overlay === "pause" ? (
              <Suspense key="pause" fallback={null}>
                <PausePanel />
              </Suspense>
            ) : null}
          </AnimatePresence>

          {bootVeilState !== "detached" ? (
            <BootVeil
              progress={bootProgress}
              failed={worldError}
              exiting={bootVeilState === "exiting"}
              onRetry={retryWorld}
              onSkip={() => useInterfaceStore.getState().bootDone()}
            />
          ) : null}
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
    </MotionConfig>
  );
}

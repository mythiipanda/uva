import { useCallback, useEffect, useRef, useState } from "react";
import {
  createInterfaceDriver,
  defaultEngineFactory,
  type AppInterface,
  type EngineFactory,
} from "@/lib/interface";
import { useInterfaceStore, type EventEffects } from "@/lib/store";
import type { GameEvent } from "@/types/game";
import { AppShell } from "@/ui/AppShell";

export interface AppProps {
  /**
   * Parent integration point: pass a factory for the real engine, or accept
   * the default `GameEngine` mount. The shell never imports engine internals.
   */
  engineFactory?: EngineFactory;
}

export default function App({ engineFactory = defaultEngineFactory }: AppProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const reactorRef = useRef<((event: GameEvent, effects: EventEffects) => void) | null>(null);
  const [driver, setDriver] = useState<AppInterface | null>(null);

  const subscribeEvents = useCallback(
    (handler: (event: GameEvent, effects: EventEffects) => void) => {
      reactorRef.current = handler;
    },
    [],
  );

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const runtime = engineFactory(mount, (event: GameEvent) => {
      const effects = useInterfaceStore.getState().applyEvent(event);
      reactorRef.current?.(event, effects);
    });
    runtime.start();
    const nextDriver = createInterfaceDriver(runtime);
    const persisted = useInterfaceStore.getState();
    nextDriver.send({ type: "apply-settings", settings: persisted.settings });
    nextDriver.send({ type: "apply-customization", customization: persisted.customization });
    setDriver(nextDriver);
    return () => runtime.dispose();
  }, [engineFactory]);

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-uva-ink">
      <div ref={mountRef} className="absolute inset-0" aria-label="Walkable UVA Grounds canvas" />
      {driver ? <AppShell driver={driver} subscribeEvents={subscribeEvents} /> : null}
    </main>
  );
}

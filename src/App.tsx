import { useEffect, useRef, useState } from "react";
import { GameEngine } from "@/game/core/GameEngine";
import type { GameEvent } from "@/types/game";

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [entered, setEntered] = useState(false);
  const [fps, setFps] = useState<number | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const engine = new GameEngine(mount, (event: GameEvent) => {
      if (event.type === "fps-sample") setFps(Math.round(event.fps));
    });
    engine.start();
    return () => engine.dispose();
  }, []);

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-uva-blue text-white">
      <div ref={mountRef} className="absolute inset-0" aria-label="Walkable UVA Grounds canvas" />

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-4 sm:p-6">
        <div className="rounded-full border border-white/15 bg-uva-blue/70 px-4 py-2 text-xs font-semibold uppercase tracking-[0.24em] text-white/85 backdrop-blur">
          Unofficial fan project
        </div>
        <div className="rounded-full border border-white/15 bg-black/25 px-3 py-2 text-xs text-white/75 backdrop-blur">
          {fps ? `${fps} fps` : "warming up"}
        </div>
      </div>

      {!entered ? (
        <section className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_center,rgba(35,45,75,0.1),rgba(8,12,24,0.72))] p-5">
          <div className="w-full max-w-2xl rounded-[2rem] border border-white/15 bg-uva-blue/75 p-6 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-9">
            <p className="text-xs font-bold uppercase tracking-[0.34em] text-uva-orange">Wahoowa, in your browser</p>
            <h1 className="mt-4 font-display text-5xl leading-none tracking-tight sm:text-7xl">UVA Simulator</h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-white/78 sm:text-lg">
              Walk the Lawn, climb the Rotunda, repaint Beta Bridge, find the marks of the Seven Society,
              and glide across Grounds after dusk.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => setEntered(true)}
                className="rounded-full bg-uva-orange px-7 py-4 text-sm font-black uppercase tracking-[0.18em] text-uva-blue shadow-lg shadow-uva-orange/25 transition hover:-translate-y-0.5 hover:bg-[#ff8a12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                Enter Grounds
              </button>
              <button
                type="button"
                className="rounded-full border border-white/20 px-7 py-4 text-sm font-bold uppercase tracking-[0.18em] text-white/82 transition hover:border-white/45 hover:bg-white/10"
              >
                Customize Cavalier
              </button>
            </div>
            <p className="mt-6 text-xs leading-5 text-white/52">
              Built from OpenStreetMap data. Not affiliated with, endorsed by, or sponsored by the University of Virginia.
            </p>
          </div>
        </section>
      ) : (
        <div className="absolute bottom-5 left-1/2 w-[min(92vw,34rem)] -translate-x-1/2 rounded-3xl border border-white/15 bg-uva-blue/72 p-4 text-center shadow-xl backdrop-blur-xl">
          <p className="text-sm font-semibold text-white">Prototype shell is live.</p>
          <p className="mt-1 text-xs text-white/62">Movement, real world geometry, quests, chat, and hidden modes are being integrated next.</p>
        </div>
      )}
    </main>
  );
}

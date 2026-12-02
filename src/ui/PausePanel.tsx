import { LogOut, Play, Settings2, Shirt } from "lucide-react";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";
import { PanelChrome } from "./PanelChrome";

export function PausePanel() {
  const { send } = useInterface();
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);
  const quitToMenu = useInterfaceStore((s) => s.quitToMenu);
  const resume = () => {
    closeOverlay();
    send({ type: "resume" });
  };

  return (
    <PanelChrome title="Paused" onClose={resume}>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={resume}
          className="press inline-flex items-center justify-center gap-2.5 rounded-xl bg-uva-orange px-6 py-3 text-sm font-semibold text-uva-navy hover:bg-uva-flame"
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          Back to the Grounds
        </button>
        <button
          type="button"
          onClick={() => openOverlay("customize")}
          className="press inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-6 py-3 text-sm font-semibold text-parchment hover:bg-white/8"
        >
          <Shirt className="h-4 w-4" aria-hidden="true" />
          Change your look
        </button>
        <button
          type="button"
          onClick={() => openOverlay("settings")}
          className="press inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-6 py-3 text-sm font-semibold text-parchment hover:bg-white/8"
        >
          <Settings2 className="h-4 w-4" aria-hidden="true" />
          Settings
        </button>
        <div className="my-2 h-px bg-white/10" aria-hidden="true" />
        <button
          type="button"
          onClick={() => {
            send({ type: "return-to-menu" });
            quitToMenu();
          }}
          className="press inline-flex items-center justify-center gap-2.5 rounded-xl px-6 py-2.5 text-sm font-semibold text-parchment-dim hover:text-parchment"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Leave the Grounds
        </button>
      </div>
    </PanelChrome>
  );
}

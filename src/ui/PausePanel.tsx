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
    <PanelChrome title="Paused" eyebrow="Taking five" onClose={resume}>
      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          onClick={resume}
          className="press hover-lift inline-flex items-center justify-center gap-2.5 rounded-full bg-uva-orange px-6 py-3.5 text-sm font-black uppercase tracking-[0.16em] text-uva-navy hover:bg-uva-flame"
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          Back to the Grounds
        </button>
        <button
          type="button"
          onClick={() => openOverlay("customize")}
          className="press chip hover-lift inline-flex items-center justify-center gap-2.5 rounded-full px-6 py-3 text-sm font-bold uppercase tracking-[0.14em] text-parchment"
        >
          <Shirt className="h-4 w-4 text-uva-orange" aria-hidden="true" />
          Change your look
        </button>
        <button
          type="button"
          onClick={() => openOverlay("settings")}
          className="press chip hover-lift inline-flex items-center justify-center gap-2.5 rounded-full px-6 py-3 text-sm font-bold uppercase tracking-[0.14em] text-parchment"
        >
          <Settings2 className="h-4 w-4 text-uva-orange" aria-hidden="true" />
          Settings
        </button>
        <div className="engraved-rule my-2 text-[9px]" aria-hidden="true">◆</div>
        <button
          type="button"
          onClick={() => {
            send({ type: "return-to-menu" });
            quitToMenu();
          }}
          className="press inline-flex items-center justify-center gap-2.5 rounded-full px-6 py-2.5 text-xs font-bold uppercase tracking-[0.16em] text-parchment-dim hover:text-parchment"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Leave the Grounds
        </button>
      </div>
    </PanelChrome>
  );
}

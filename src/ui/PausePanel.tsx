import { LogOut, Play, Settings2, Shirt } from "lucide-react";
import { Button } from "@/components/motion/button";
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
    <PanelChrome title="Paused" onClose={resume} closeLabel="Close pause and return to the Grounds">
      <div className="flex flex-col gap-2">
        <Button type="button" size="lg" onClick={resume} className="w-full">
          <Play className="h-4 w-4" aria-hidden="true" />
          Back to the Grounds
        </Button>
        <Button type="button" variant="secondary" onClick={() => openOverlay("customize")} className="w-full">
          <Shirt className="h-4 w-4" aria-hidden="true" />
          Change your look
        </Button>
        <Button type="button" variant="secondary" onClick={() => openOverlay("settings")} className="w-full">
          <Settings2 className="h-4 w-4" aria-hidden="true" />
          Settings
        </Button>
        <div className="my-2 h-px bg-border" aria-hidden="true" />
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            send({ type: "return-to-menu" });
            quitToMenu();
          }}
          className="w-full"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Leave the Grounds
        </Button>
      </div>
    </PanelChrome>
  );
}

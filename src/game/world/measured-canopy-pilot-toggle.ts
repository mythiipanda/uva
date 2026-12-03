import { MEASURED_CANOPY_PILOT_PROVENANCE } from "./measured-canopy-pilot";

export function measuredCanopyPilotEnabled(search: string): boolean {
  const value = new URLSearchParams(search).get(MEASURED_CANOPY_PILOT_PROVENANCE.comparisonQueryParam);
  return value === "1" || value === "true";
}

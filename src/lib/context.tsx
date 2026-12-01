import { createContext, useContext, type ReactNode } from "react";
import type { AppInterface } from "./interface";

const InterfaceContext = createContext<AppInterface | null>(null);

export function InterfaceProvider({
  value,
  children,
}: {
  value: AppInterface;
  children: ReactNode;
}) {
  return <InterfaceContext.Provider value={value}>{children}</InterfaceContext.Provider>;
}

/** The engine-facing command surface. Throws outside the shell provider. */
export function useInterface(): AppInterface {
  const value = useContext(InterfaceContext);
  if (!value) throw new Error("useInterface must be used inside <InterfaceProvider>");
  return value;
}

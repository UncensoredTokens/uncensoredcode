import { createContext, useContext } from "react";

export type MotionSetting = "full" | "reduced" | "off";

export const MotionContext = createContext<MotionSetting>("full");

export function useMotionSetting(): MotionSetting {
  return useContext(MotionContext);
}

export function resolveMotion(preference: MotionSetting, systemReduced: boolean): MotionSetting {
  if (preference === "off") return "off";
  if (systemReduced) return "reduced";
  return preference;
}

export function readStoredMotion(): MotionSetting {
  try {
    const value = window.localStorage.getItem("uncensoredcode.motion");
    if (value === "full" || value === "reduced" || value === "off") return value;
  } catch {
    void 0;
  }
  return "full";
}

export function storeMotion(value: MotionSetting): void {
  try {
    window.localStorage.setItem("uncensoredcode.motion", value);
  } catch {
    void 0;
  }
}

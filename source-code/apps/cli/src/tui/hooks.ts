import { useEffect, useState } from "react";
import { reducedMotion } from "./theme.ts";

export function useTicker(active: boolean, intervalMs = 130): number {
  const still = reducedMotion();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active || still) return;
    const timer = setInterval(() => setTick((previous) => previous + 1), intervalMs);
    return () => clearInterval(timer);
  }, [active, still, intervalMs]);
  useEffect(() => {
    if (!active) setTick(0);
  }, [active]);
  return still ? 0 : tick;
}

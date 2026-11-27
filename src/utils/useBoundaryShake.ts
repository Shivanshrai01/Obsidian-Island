import { useCallback, useEffect, useRef, useState } from "react";

export type ShakeDir = "left" | "right";

/**
 * Triggers a directional CSS boundary-shake animation with cooldown and
 * single-frame class reset so repeated hits replay smoothly without remounting.
 */
export function useBoundaryShake(cooldownMs = 240) {
  const [shakeDir, setShakeDir] = useState<ShakeDir | null>(null);
  const lastAtRef = useRef(0);
  const clearTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const triggerShake = useCallback(
    (dir: ShakeDir) => {
      const now = performance.now();
      if (now - lastAtRef.current < cooldownMs) return;
      lastAtRef.current = now;

      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }

      setShakeDir(null);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setShakeDir(dir);
      });

      clearTimerRef.current = window.setTimeout(() => {
        setShakeDir(null);
        clearTimerRef.current = null;
      }, 320);
    },
    [cooldownMs]
  );

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) clearTimeout(clearTimerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const shakeClass =
    shakeDir === "left"
      ? "animate-shake-left"
      : shakeDir === "right"
        ? "animate-shake-right"
        : "";

  return { shakeClass, triggerShake };
}

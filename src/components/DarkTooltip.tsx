import React, { useEffect, useState } from "react";

interface DarkTooltipOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  active: boolean;
}

interface TipState {
  text: string;
  x: number;
  y: number;
  placeBelow: boolean;
}

/**
 * Renders sleek dark-frosted hover tooltips inside the island shell via `[data-tip]`,
 * eliminating harsh white Chromium/WebView native `title="..."` OS tooltips.
 */
export const DarkTooltipOverlay: React.FC<DarkTooltipOverlayProps> = ({
  containerRef,
  active,
}) => {
  const [tip, setTip] = useState<TipState | null>(null);

  useEffect(() => {
    if (!active) {
      setTip(null);
      return;
    }
    const container = containerRef.current;
    if (!container) return;

    let timer: number | null = null;
    let currentEl: HTMLElement | null = null;

    const clearPending = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const showFor = (el: HTMLElement) => {
      const text = el.getAttribute("data-tip")?.trim();
      if (!text) {
        setTip(null);
        return;
      }
      const shell = containerRef.current;
      if (!shell) return;
      const shellRect = shell.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      if (shellRect.width < 120 || shellRect.height < 60) {
        setTip(null);
        return;
      }
      const centerX = elRect.left - shellRect.left + elRect.width / 2;
      const estHalfW = Math.min(130, Math.max(36, text.length * 3.1 + 12));
      const x = Math.min(
        Math.max(estHalfW, centerX),
        Math.max(estHalfW, shellRect.width - estHalfW)
      );
      const relTop = elRect.top - shellRect.top;
      const relBottom = elRect.bottom - shellRect.top;
      const placeBelow = relTop < shellRect.height * 0.45;
      const y = placeBelow
        ? Math.min(shellRect.height - 24, relBottom + 5)
        : Math.max(6, relTop - 25);

      setTip({ text, x, y, placeBelow });
    };

    const onMouseOver = (e: MouseEvent) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]") ?? null;
      if (target === currentEl) return;
      currentEl = target;
      clearPending();
      setTip(null);
      if (!target) return;
      const captured = target;
      timer = window.setTimeout(() => {
        timer = null;
        if (currentEl === captured && document.contains(captured)) {
          showFor(captured);
        }
      }, 360);
    };

    const onMouseOut = (e: MouseEvent) => {
      const related = (e.relatedTarget as HTMLElement | null)?.closest<HTMLElement>("[data-tip]") ?? null;
      if (related && related === currentEl) return;
      if (!e.relatedTarget || !container.contains(e.relatedTarget as Node)) {
        currentEl = null;
        clearPending();
        setTip(null);
      }
    };

    const hideNow = () => {
      currentEl = null;
      clearPending();
      setTip(null);
    };

    container.addEventListener("mouseover", onMouseOver);
    container.addEventListener("mouseout", onMouseOut);
    container.addEventListener("mouseleave", hideNow);
    container.addEventListener("pointerdown", hideNow, true);
    container.addEventListener("wheel", hideNow, { passive: true });

    return () => {
      clearPending();
      container.removeEventListener("mouseover", onMouseOver);
      container.removeEventListener("mouseout", onMouseOut);
      container.removeEventListener("mouseleave", hideNow);
      container.removeEventListener("pointerdown", hideNow, true);
      container.removeEventListener("wheel", hideNow);
    };
  }, [active, containerRef]);

  if (!active || !tip) return null;

  return (
    <div
      role="tooltip"
      className="absolute z-50 pointer-events-none px-2 py-0.5 rounded-md bg-[#0d1018]/95 border border-white/15 text-[10px] font-medium text-white/92 shadow-[0_6px_16px_rgba(0,0,0,0.65)] backdrop-blur-md whitespace-nowrap"
      style={{
        left: `${Math.round(tip.x)}px`,
        top: `${Math.round(tip.y)}px`,
        transform: "translateX(-50%)",
      }}
    >
      {tip.text}
    </div>
  );
};

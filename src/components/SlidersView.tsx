import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  BatteryCharging,
  BatteryMedium,
  Cpu,
  HardDrive,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { AudioAppSession, SystemState } from "../types";
import { useBoundaryShake, type ShakeDir } from "../utils/useBoundaryShake";

interface SlidersViewProps {
  system: SystemState;
  audioPeak: number;
  accentHex: string;
  sessions: AudioAppSession[];
  onOptimisticVolume: (v: number) => void;
  onOptimisticBrightness: (b: number) => void;
  onOptimisticAppVolume: (pid: number, v: number) => void;
  onBoundaryHit?: (dir: ShakeDir) => void;
}

interface PillSliderProps {
  value: number;
  disabled?: boolean;
  accentHex: string;
  compact?: boolean;
  onChange: (val: number, fromDrag: boolean) => void;
  onDragEnd?: () => void;
  onBoundaryHit?: (dir: ShakeDir) => void;
  leftSlot: React.ReactNode;
  rightText: string;
}

const PillSlider: React.FC<PillSliderProps> = ({
  value,
  disabled,
  accentHex,
  compact = false,
  onChange,
  onDragEnd,
  onBoundaryHit,
  leftSlot,
  rightText,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const lastOverXRef = useRef<number | null>(null);
  const pushedSideRef = useRef<ShakeDir | null>(null);
  const { shakeClass, triggerShake } = useBoundaryShake(240);

  const emitHit = (dir: ShakeDir) => {
    triggerShake(dir);
    onBoundaryHit?.(dir);
  };

  const computeRawPct = (clientX: number) => {
    if (!trackRef.current) return value;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return value;
    return ((clientX - rect.left) / rect.width) * 100;
  };

  const clampPct = (rawPct: number) => Math.min(100, Math.max(0, rawPct));

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    pushedSideRef.current = null;
    lastOverXRef.current = null;
    setDragging(false);
    onDragEnd?.();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    draggingRef.current = true;
    pushedSideRef.current = null;
    lastOverXRef.current = null;
    setDragging(true);

    const rawPct = computeRawPct(e.clientX);
    if (Math.round(value) <= 2 && rawPct <= 3) {
      pushedSideRef.current = "left";
      lastOverXRef.current = e.clientX;
      emitHit("left");
    } else if (Math.round(value) >= 98 && rawPct >= 97) {
      pushedSideRef.current = "right";
      lastOverXRef.current = e.clientX;
      emitHit("right");
    }
    onChange(clampPct(rawPct), true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !draggingRef.current) return;
    if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
      finishDrag();
      return;
    }
    const rawPct = computeRawPct(e.clientX);
    const clamped = clampPct(rawPct);
    const prevRounded = Math.round(value);
    const nextRounded = Math.round(clamped);

    if (
      (prevRounded > 0 && nextRounded === 0) ||
      rawPct <= 0.5
    ) {
      if (
        (prevRounded > 0 && nextRounded === 0) ||
        pushedSideRef.current !== "left" ||
        (lastOverXRef.current !== null && e.clientX <= lastOverXRef.current - 10)
      ) {
        pushedSideRef.current = "left";
        lastOverXRef.current = e.clientX;
        emitHit("left");
      }
    } else if (
      (prevRounded < 100 && nextRounded === 100) ||
      rawPct >= 99.5
    ) {
      if (
        (prevRounded < 100 && nextRounded === 100) ||
        pushedSideRef.current !== "right" ||
        (lastOverXRef.current !== null && e.clientX >= lastOverXRef.current + 10)
      ) {
        pushedSideRef.current = "right";
        lastOverXRef.current = e.clientX;
        emitHit("right");
      }
    } else if (rawPct > 3 && rawPct < 97) {
      pushedSideRef.current = null;
      lastOverXRef.current = null;
    }
    onChange(clamped, true);
  };

  const handlePointerUp = () => {
    finishDrag();
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 4 : -4;
    const rounded = Math.round(value);
    const nextVal = Math.min(100, Math.max(0, Math.round(value + delta)));
    if (delta < 0 && (rounded <= 0 || nextVal === 0)) {
      emitHit("left");
    } else if (delta > 0 && (rounded >= 100 || nextVal === 100)) {
      emitHit("right");
    }
    onChange(nextVal, false);
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className={`relative ${
        compact ? "h-8 rounded-lg px-2.5" : "h-[34px] rounded-xl px-2.5"
      } glass-card overflow-hidden flex items-center justify-between touch-none ${shakeClass} ${
        disabled ? "opacity-50 cursor-not-allowed" : "cursor-ew-resize"
      }`}
    >
      <div
        className={`absolute inset-0 pointer-events-none ${
          dragging ? "transition-none" : "transition-transform duration-150 ease-out"
        }`}
        style={{
          transform: `translate3d(-${(100 - Math.min(100, Math.max(0, value))).toFixed(2)}%, 0, 0)`,
          background: `linear-gradient(90deg, ${accentHex}38, ${accentHex}75)`,
          borderRight: value > 1.5 ? `2px solid ${accentHex}` : undefined,
        }}
      />
      <div className="relative z-10 flex items-center gap-2 min-w-0">{leftSlot}</div>
      <span className="relative z-10 text-xs font-mono-num font-semibold text-white/90 shrink-0 ml-2">
        {rightText}
      </span>
    </div>
  );
};

function useThrottledSlider(
  externalValue: number | null,
  throttleMs: number,
  onOptimistic: (roundedOrRaw: number) => void,
  onCommit: (rounded: number) => void
) {
  const [localVal, setLocalVal] = useState<number>(externalValue ?? 0);
  const editUntilRef = useRef(0);
  const draggingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      externalValue !== null &&
      !draggingRef.current &&
      performance.now() > editUntilRef.current
    ) {
      setLocalVal(externalValue);
    }
  }, [externalValue]);

  const flush = useRef(() => {});
  flush.current = () => {
    draggingRef.current = false;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current !== null) {
      onCommit(pendingRef.current);
      pendingRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      flush.current();
    };
  }, []);

  const update = (val: number, fromDrag: boolean) => {
    editUntilRef.current = performance.now() + 900;
    draggingRef.current = fromDrag;
    setLocalVal(val);
    const rounded = Math.round(val);
    onOptimistic(rounded);
    pendingRef.current = rounded;

    if (!fromDrag) {
      flush.current();
      return;
    }

    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (pendingRef.current !== null) {
          onCommit(pendingRef.current);
          pendingRef.current = null;
        }
      }, throttleMs);
    }
  };

  return { localVal, update, onDragEnd: () => flush.current() };
}

export const SlidersView: React.FC<SlidersViewProps> = ({
  system,
  audioPeak,
  accentHex,
  sessions,
  onOptimisticVolume,
  onOptimisticBrightness,
  onOptimisticAppVolume,
  onBoundaryHit,
}) => {
  const [subMode, setSubMode] = useState<"controls" | "mixer">("controls");

  const volCtrl = useThrottledSlider(
    system.volume,
    18,
    onOptimisticVolume,
    (level) => void invoke("set_volume", { level })
  );
  const brightCtrl = useThrottledSlider(
    system.brightness,
    28,
    onOptimisticBrightness,
    (level) => void invoke("set_brightness", { level })
  );
  const hasBrightness = system.brightness !== null;

  return (
    <div className="flex flex-col gap-1 h-full">
      {/* Sub-mode pill bar */}
      <div className="flex items-center justify-between shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-white/6 border border-white/8">
          <button
            onClick={() => setSubMode("controls")}
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer ${
              subMode === "controls"
                ? "bg-white/16 text-white"
                : "text-white/55 hover:text-white"
            }`}
          >
            Hardware
          </button>
          <button
            onClick={() => setSubMode("mixer")}
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer flex items-center gap-1 ${
              subMode === "mixer"
                ? "bg-white/16 text-white"
                : "text-white/55 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="w-2.5 h-2.5" />
            App Mixer
            {sessions.length > 0 && (
              <span className="text-[9px] font-mono-num opacity-75">
                ({sessions.length})
              </span>
            )}
          </button>
        </div>

        <span className="text-[10px] font-mono-num text-white/45">
          {subMode === "controls"
            ? `Audio Peak ${Math.round(audioPeak * 100)}%`
            : "Per-App WASAPI"}
        </span>
      </div>

      {subMode === "controls" ? (
        <div
          className={`flex-1 min-h-0 flex flex-col ${
            hasBrightness ? "justify-between gap-1" : "justify-between gap-1.5"
          }`}
        >
          <div className="flex flex-col gap-1">
            <PillSlider
              value={system.muted ? 0 : volCtrl.localVal}
              accentHex={accentHex}
              onChange={volCtrl.update}
              onDragEnd={volCtrl.onDragEnd}
              onBoundaryHit={onBoundaryHit}
              leftSlot={
                <>
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void invoke("toggle_mute");
                    }}
                    className="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer transition shrink-0"
                    data-tip={system.muted ? "Unmute" : "Mute"}
                    aria-label={system.muted ? "Unmute" : "Mute"}
                  >
                    {system.muted || volCtrl.localVal === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <span className="text-xs font-medium text-white truncate">
                    Master Volume
                  </span>
                </>
              }
              rightText={
                system.muted ? "MUTED" : `${Math.round(volCtrl.localVal)}%`
              }
            />

            {hasBrightness && (
              <PillSlider
                value={brightCtrl.localVal}
                accentHex="#fbbf24"
                onChange={brightCtrl.update}
                onDragEnd={brightCtrl.onDragEnd}
                onBoundaryHit={onBoundaryHit}
                leftSlot={
                  <>
                    <div className="w-6 h-6 rounded-lg bg-white/10 flex items-center justify-center text-amber-300 shrink-0">
                      <Sun className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-medium text-white truncate">
                      Display Brightness
                    </span>
                  </>
                }
                rightText={`${Math.round(brightCtrl.localVal)}%`}
              />
            )}
          </div>

          <div
            className={`grid grid-cols-3 gap-1.5 ${
              hasBrightness ? "" : "flex-1 items-stretch"
            }`}
          >
            <div
              className={`glass-card rounded-lg px-2.5 flex justify-between gap-2 ${
                hasBrightness
                  ? "py-1.5 items-center"
                  : "py-2 flex-col justify-center"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Cpu className="w-3 h-3 text-sky-400 shrink-0" />
                  <span className="text-[10.5px] text-white/60">CPU</span>
                </div>
                <span className="text-xs font-mono-num text-white font-semibold">
                  {Math.round(system.cpuPercent)}%
                </span>
              </div>
              {!hasBrightness && (
                <div className="text-[9.5px] text-white/40 truncate">
                  Processor Load
                </div>
              )}
            </div>

            <div
              className={`glass-card rounded-lg px-2.5 flex justify-between gap-2 ${
                hasBrightness
                  ? "py-1.5 items-center"
                  : "py-2 flex-col justify-center"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
                <div className="flex items-center gap-1.5 min-w-0">
                  <HardDrive className="w-3 h-3 text-violet-400 shrink-0" />
                  <span className="text-[10.5px] text-white/60">RAM</span>
                </div>
                <span className="text-xs font-mono-num text-white font-semibold">
                  {system.ramUsedGb.toFixed(1)}G
                </span>
              </div>
              {!hasBrightness && system.ramTotalGb > 0 && (
                <div className="text-[9.5px] text-white/40 font-mono-num truncate">
                  of {system.ramTotalGb.toFixed(0)} GB ({Math.round(system.ramPercent)}%)
                </div>
              )}
            </div>

            <div
              className={`glass-card rounded-lg px-2.5 flex justify-between gap-2 ${
                hasBrightness
                  ? "py-1.5 items-center"
                  : "py-2 flex-col justify-center"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
                <div className="flex items-center gap-1.5 min-w-0">
                  {system.isCharging ? (
                    <BatteryCharging className="w-3 h-3 text-emerald-400 shrink-0" />
                  ) : (
                    <BatteryMedium className="w-3 h-3 text-emerald-400 shrink-0" />
                  )}
                  <span className="text-[10.5px] text-white/60">
                    {system.isCharging ? "Charging" : "Power"}
                  </span>
                </div>
                <span
                  className={`text-xs font-mono-num font-semibold ${
                    system.isCharging ? "text-emerald-300" : "text-white"
                  }`}
                >
                  {system.batteryPercent !== null
                    ? `${system.batteryPercent}%`
                    : "AC"}
                </span>
              </div>
              {!hasBrightness && (
                <div className="text-[9.5px] text-white/40 truncate">
                  {system.batteryPercent !== null
                    ? system.isCharging
                      ? "Plugged In"
                      : "On Battery"
                    : "Desktop AC"}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          onWheel={(e) => e.stopPropagation()}
          className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5 pr-0.5"
        >
          {sessions.length === 0 ? (
            <div className="flex-1 glass-card rounded-xl flex items-center justify-center text-[11px] text-white/45">
              No active app audio streams detected yet
            </div>
          ) : (
            sessions.map((s) => (
              <PillSlider
                key={s.pid}
                compact
                value={s.muted ? 0 : s.volume}
                accentHex={s.active ? accentHex : "#94a3b8"}
                onBoundaryHit={onBoundaryHit}
                onChange={(val) => {
                  const rounded = Math.round(val);
                  onOptimisticAppVolume(s.pid, rounded);
                  void invoke("set_app_volume", { pid: s.pid, level: rounded });
                }}
                leftSlot={
                  <>
                    <button
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void invoke("toggle_app_mute", { pid: s.pid });
                      }}
                      className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                    >
                      {s.muted || s.volume === 0 ? (
                        <VolumeX className="w-3 h-3 text-rose-400" />
                      ) : (
                        <Volume2 className="w-3 h-3" />
                      )}
                    </button>
                    <span className="text-[11px] font-medium text-white truncate">
                      {s.name}
                    </span>
                    {s.active && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: accentHex }}
                      />
                    )}
                  </>
                }
                rightText={s.muted ? "MUTED" : `${Math.round(s.volume)}%`}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

import React, { useState } from "react";
import { Flame, Minus, Pause, Play, Plus, RotateCcw, Timer, Trash2, Watch } from "lucide-react";
import type { TimerItem } from "../types";

interface TimersViewProps {
  timers: TimerItem[];
  accentHex: string;
  onAddTimer: (
    minutes: number,
    label: string,
    opts?: { isPomodoro?: boolean; pomodoroPhase?: "work" | "break" }
  ) => void;
  onToggleTimer: (id: string) => void;
  onResetTimer: (id: string) => void;
  onDeleteTimer: (id: string) => void;
  onExtendTimer: (id: string, addSec: number) => void;
  stopwatchSec: number;
  stopwatchRunning: boolean;
  onToggleStopwatch: () => void;
  onResetStopwatch: () => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${rem
      .toString()
      .padStart(2, "0")}`;
  }
  return `${mins.toString().padStart(2, "0")}:${rem
    .toString()
    .padStart(2, "0")}`;
}

const PRESETS = [
  { label: "1m", mins: 1 },
  { label: "5m", mins: 5 },
  { label: "15m", mins: 15 },
  { label: "25m", mins: 25 },
];

export const TimersView: React.FC<TimersViewProps> = ({
  timers,
  accentHex,
  onAddTimer,
  onToggleTimer,
  onResetTimer,
  onDeleteTimer,
  onExtendTimer,
  stopwatchSec,
  stopwatchRunning,
  onToggleStopwatch,
  onResetStopwatch,
}) => {
  const [minutes, setMinutes] = useState(10);
  const [mode, setMode] = useState<"timers" | "stopwatch">("timers");

  const startCustom = () => {
    const m = Math.max(0.5, Math.min(240, minutes || 1));
    onAddTimer(m, `${m}m Timer`);
  };

  return (
    <div className="flex flex-col gap-1.5 h-full">
      {/* Header: Mode Toggle + Focus + Presets */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-white/6 border border-white/8 shrink-0">
          <button
            onClick={() => setMode("timers")}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium transition cursor-pointer ${
              mode === "timers"
                ? "bg-white/14 text-white"
                : "text-white/55 hover:text-white/85"
            }`}
          >
            <Timer className="w-3 h-3" />
            Timer
          </button>
          <button
            onClick={() => setMode("stopwatch")}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium transition cursor-pointer ${
              mode === "stopwatch"
                ? "bg-white/14 text-white"
                : "text-white/55 hover:text-white/85"
            }`}
          >
            <Watch className="w-3 h-3" />
            Stopwatch
          </button>
        </div>

        {mode === "timers" && (
          <div className="flex items-center gap-1">
            <button
              onClick={() =>
                onAddTimer(25, "Pomodoro Work", {
                  isPomodoro: true,
                  pomodoroPhase: "work",
                })
              }
              className="px-2 py-0.5 rounded-full text-[10.5px] font-medium flex items-center gap-1 transition active:scale-95 cursor-pointer border"
              style={{
                backgroundColor: `${accentHex}20`,
                borderColor: `${accentHex}55`,
                color: accentHex,
              }}
              data-tip="Start 25m Focus -> 5m Break Pomodoro Cycle"
              aria-label="Start 25m Focus -> 5m Break Pomodoro Cycle"
            >
              <Flame className="w-2.5 h-2.5" />
              Pomodoro
            </button>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => onAddTimer(p.mins, `${p.mins}m`)}
                className="px-2 py-0.5 rounded-full text-[10.5px] font-medium glass-card glass-card-hover text-white/85 transition active:scale-95 cursor-pointer"
                data-tip={`Start ${p.mins} minute timer`}
                aria-label={`Start ${p.mins} minute timer`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {mode === "stopwatch" ? (
        <div className="flex-1 glass-card rounded-2xl px-4 py-2 flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-white/45">
              Stopwatch
            </div>
            <div className="text-3xl font-semibold font-mono-num tracking-tight text-white">
              {formatClock(stopwatchSec)}
              <span className="text-base text-white/40 ml-0.5">
                .{Math.floor((stopwatchSec % 1) * 10)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onResetStopwatch}
              className="w-8 h-8 rounded-full glass-card glass-card-hover flex items-center justify-center text-white/75 cursor-pointer active:scale-95 transition"
              data-tip="Reset"
              aria-label="Reset stopwatch"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onToggleStopwatch}
              className="w-10 h-10 rounded-full flex items-center justify-center text-slate-950 font-semibold shadow-md hover:brightness-110 active:scale-95 transition cursor-pointer"
              style={{ backgroundColor: accentHex }}
              data-tip={stopwatchRunning ? "Pause" : "Start"}
              aria-label={stopwatchRunning ? "Pause stopwatch" : "Start stopwatch"}
            >
              {stopwatchRunning ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
          </div>
        </div>
      ) : timers.length === 0 ? (
        <div className="flex-1 glass-card rounded-2xl px-4 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setMinutes((m) => Math.max(1, m - 1))}
              className="w-8 h-8 rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-white/80 cursor-pointer active:scale-95 transition"
              data-tip="Decrease 1 min"
              aria-label="Decrease 1 minute"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-baseline gap-1">
              <input
                type="number"
                min={1}
                max={240}
                value={minutes}
                onChange={(e) =>
                  setMinutes(Math.max(1, Math.min(240, Number(e.target.value) || 1)))
                }
                className="w-14 bg-transparent text-center text-3xl font-semibold font-mono-num text-white focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="text-xs text-white/45 font-medium">min</span>
            </div>

            <button
              onClick={() => setMinutes((m) => Math.min(240, m + 1))}
              className="w-8 h-8 rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-white/80 cursor-pointer active:scale-95 transition"
              data-tip="Increase 1 min"
              aria-label="Increase 1 minute"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={startCustom}
            className="h-9 px-4 rounded-full text-xs font-semibold text-slate-950 flex items-center gap-1.5 shadow-md hover:brightness-110 active:scale-95 transition cursor-pointer"
            style={{ backgroundColor: accentHex }}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Start
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
          {timers.map((t) => {
            const pct = t.totalSec > 0 ? t.remainingSec / t.totalSec : 0;
            const radius = 13;
            const circ = 2 * Math.PI * radius;
            const offset = circ * (1 - pct);
            return (
              <div
                key={t.id}
                className={`glass-card rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                  t.finished ? "border-amber-400/50 bg-amber-500/10" : ""
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <svg className="w-8 h-8 -rotate-90 shrink-0" viewBox="0 0 34 34">
                    <circle
                      cx="17"
                      cy="17"
                      r={radius}
                      fill="none"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="2.5"
                    />
                    <circle
                      cx="17"
                      cy="17"
                      r={radius}
                      fill="none"
                      stroke={t.finished ? "#fbbf24" : accentHex}
                      strokeWidth="2.5"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="min-w-0">
                    <div className="text-base font-semibold font-mono-num text-white leading-none flex items-center gap-1.5">
                      {t.finished ? "Done!" : formatClock(t.remainingSec)}
                      {t.isPomodoro && (
                        <span
                          className="text-[8.5px] font-sans uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                          style={{
                            backgroundColor:
                              t.pomodoroPhase === "break"
                                ? "rgba(52,211,153,0.2)"
                                : `${accentHex}25`,
                            color:
                              t.pomodoroPhase === "break" ? "#6ee7b7" : accentHex,
                          }}
                        >
                          {t.pomodoroPhase === "break" ? "Break" : "Work"}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-white/45 truncate mt-0.5">
                      {t.label}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => onExtendTimer(t.id, 60)}
                    className="px-1.5 py-1 rounded-lg text-[10px] font-mono-num bg-white/6 hover:bg-white/14 text-white/75 cursor-pointer transition"
                    data-tip="Add 1 minute"
                    aria-label="Add 1 minute"
                  >
                    +1m
                  </button>
                  <button
                    onClick={() => onToggleTimer(t.id)}
                    className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/18 flex items-center justify-center text-white cursor-pointer transition"
                    data-tip={t.running ? "Pause" : "Resume"}
                    aria-label={t.running ? "Pause timer" : "Resume timer"}
                  >
                    {t.running ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5 ml-0.5" />
                    )}
                  </button>
                  <button
                    onClick={() => onResetTimer(t.id)}
                    className="w-7 h-7 rounded-lg bg-white/6 hover:bg-white/14 flex items-center justify-center text-white/70 cursor-pointer transition"
                    data-tip="Reset"
                    aria-label="Reset timer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => onDeleteTimer(t.id)}
                    className="w-7 h-7 rounded-lg bg-white/6 hover:bg-rose-500/25 flex items-center justify-center text-white/60 hover:text-rose-300 cursor-pointer transition"
                    data-tip="Remove"
                    aria-label="Remove timer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  Camera,
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSun,
  Folder,
  Globe,
  Lock,
  Mic,
  Plus,
  Settings2,
  Snowflake,
  StickyNote,
  Sun,
  Terminal,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type { PrivacyState, ShortcutItem } from "../types";
import type { WeatherInfo, WeatherKind } from "../utils/weather";

export function WeatherGlyph({
  kind,
  className = "w-3 h-3",
}: {
  kind: WeatherKind;
  className?: string;
}) {
  switch (kind) {
    case "clear":
      return <Sun className={`${className} text-amber-300`} />;
    case "partly":
      return <CloudSun className={`${className} text-amber-200`} />;
    case "rain":
      return <CloudRain className={`${className} text-sky-300`} />;
    case "storm":
      return <CloudLightning className={`${className} text-violet-300`} />;
    case "snow":
      return <Snowflake className={`${className} text-cyan-200`} />;
    default:
      return <Cloud className={`${className} text-slate-300`} />;
  }
}

interface WidgetsViewProps {
  shortcuts: ShortcutItem[];
  privacy: PrivacyState;
  weather: WeatherInfo | null;
  onRefreshWeather: () => void;
  onAddShortcut: (s: Omit<ShortcutItem, "id">) => void;
  onRemoveShortcut: (id: string) => void;
  scratchpad: string;
  onChangeScratchpad: (text: string) => void;
  accentHex: string;
}

function ShortcutIcon({ icon }: { icon: string }) {
  switch (icon) {
    case "snip":
      return <Camera className="w-4 h-4 text-sky-300" />;
    case "terminal":
      return <Terminal className="w-4 h-4 text-emerald-300" />;
    case "explorer":
      return <Folder className="w-4 h-4 text-amber-300" />;
    case "taskmgr":
      return <Activity className="w-4 h-4 text-violet-300" />;
    case "lock":
      return <Lock className="w-4 h-4 text-rose-300" />;
    case "settings":
      return <Settings2 className="w-4 h-4 text-slate-300" />;
    default:
      return <Globe className="w-4 h-4 text-cyan-300" />;
  }
}

export const WidgetsView: React.FC<WidgetsViewProps> = ({
  shortcuts,
  privacy,
  weather,
  onRefreshWeather,
  onAddShortcut,
  onRemoveShortcut,
  scratchpad,
  onChangeScratchpad,
  accentHex,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [camOpen, setCamOpen] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!camOpen) return;
    let stream: MediaStream | null = null;
    let cancelled = false;
    setCamError(null);

    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 320, height: 240 }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
        }
      })
      .catch(() => {
        if (!cancelled) setCamError("Camera unavailable");
      });

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camOpen]);

  const triggerShortcut = async (s: ShortcutItem) => {
    try {
      const ok =
        s.kind === "system"
          ? await invoke<boolean>("run_system_action", { action: s.target })
          : await invoke<boolean>("open_target", { target: s.target });
      if (!ok) {
        const isLock =
          s.kind === "system" &&
          (s.target === "lock" || s.target === "lockpc");
        const msg = isLock
          ? "Lock blocked by Windows policy"
          : "Unable to open shortcut";
        setActionError(msg);
        window.setTimeout(() => {
          setActionError((cur) => (cur === msg ? null : cur));
        }, 2600);
      } else {
        setActionError(null);
      }
    } catch {
      const msg = "Action failed to run";
      setActionError(msg);
      window.setTimeout(() => {
        setActionError((cur) => (cur === msg ? null : cur));
      }, 2600);
    }
  };

  const submitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !target.trim()) return;
    onAddShortcut({
      label: label.trim(),
      target: target.trim(),
      kind: "target",
      icon: "link",
    });
    setLabel("");
    setTarget("");
    setAdding(false);
  };

  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const dateStr = now.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="grid grid-cols-12 gap-2 h-full">
      <div className="col-span-8 flex flex-col gap-1.5 min-h-0">
        <div className="flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-medium uppercase tracking-wider text-white/50 shrink-0">
              Quick Apps
            </span>
            {actionError && (
              <span className="text-[9.5px] font-medium text-rose-300/95 truncate">
                {actionError}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCamOpen((v) => !v)}
              className={`text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition ${
                camOpen
                  ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/40"
                  : "glass-card glass-card-hover text-white/80"
              }`}
              data-tip="Webcam Mirror check"
              aria-label="Webcam Mirror check"
            >
              <Video className="w-2.5 h-2.5" />
              Mirror
            </button>
            <button
              onClick={() => setAdding((v) => !v)}
              className="text-[10px] px-2 py-0.5 rounded-full glass-card glass-card-hover text-white/80 flex items-center gap-0.5 cursor-pointer transition"
            >
              <Plus className="w-2.5 h-2.5" />
              {adding ? "Cancel" : "Add"}
            </button>
          </div>
        </div>

        {camOpen ? (
          <div className="flex-1 min-h-0 glass-card rounded-xl relative overflow-hidden flex items-center justify-center bg-black/60">
            {camError ? (
              <span className="text-[11px] text-white/50">{camError}</span>
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
            )}
            <button
              onClick={() => setCamOpen(false)}
              className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/65 hover:bg-black/85 flex items-center justify-center text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : adding ? (
          <form
            onSubmit={submitAdd}
            className="glass-card rounded-xl p-1.5 flex flex-col gap-1"
          >
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Name (e.g. GitHub)"
                className="px-2 py-1 rounded-lg bg-white/6 border border-white/10 text-[11px] text-white focus:outline-none focus:border-white/30"
              />
              <input
                type="text"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="https://... or path"
                className="px-2 py-1 rounded-lg bg-white/6 border border-white/10 text-[11px] text-white focus:outline-none focus:border-white/30"
              />
            </div>
            <button
              type="submit"
              className="py-1 rounded-lg text-[11px] font-semibold text-slate-950 cursor-pointer hover:brightness-110 transition"
              style={{ backgroundColor: accentHex }}
            >
              Save
            </button>
          </form>
        ) : (
          <div
            onWheel={(e) => e.stopPropagation()}
            className="grid grid-cols-3 gap-1 overflow-y-auto min-h-0 pr-0.5"
          >
            {shortcuts.map((s) => (
              <div
                key={s.id}
                onClick={() => triggerShortcut(s)}
                className="relative group glass-card glass-card-hover rounded-lg px-2 py-1.5 flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                data-tip={s.target}
                aria-label={s.label}
              >
                <div className="w-5 h-5 rounded-md bg-white/8 flex items-center justify-center shrink-0">
                  <ShortcutIcon icon={s.icon} />
                </div>
                <span className="text-[10.5px] font-medium text-white/90 truncate">
                  {s.label}
                </span>
                {s.kind === "target" && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveShortcut(s.id);
                    }}
                    className="ml-auto opacity-0 group-hover:opacity-100 w-4 h-4 rounded bg-black/60 hover:bg-rose-500/50 flex items-center justify-center text-white/75 cursor-pointer transition shrink-0"
                    data-tip="Delete shortcut"
                    aria-label="Delete shortcut"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="col-span-4 flex flex-col gap-1.5 min-h-0">
        <div className="glass-card rounded-xl px-2.5 py-1 flex items-center justify-between shrink-0">
          <div>
            <div className="text-xs font-semibold font-mono-num text-white leading-tight">
              {timeStr}
            </div>
            <div className="text-[9.5px] text-white/50">{dateStr}</div>
          </div>

          <div className="flex items-center gap-1">
            {weather && (
              <button
                onClick={onRefreshWeather}
                className="px-1.5 py-0.5 rounded-full bg-white/8 hover:bg-white/14 flex items-center gap-1 text-[10px] font-mono-num text-white/85 cursor-pointer transition"
                data-tip={`${weather.city ? `${weather.city}: ` : ""}${weather.label} (${weather.tempC}°C) · Refresh`}
                aria-label="Refresh weather"
              >
                <WeatherGlyph kind={weather.kind} className="w-3 h-3" />
                {weather.tempC}°
              </button>
            )}
            {privacy.camActive && (
              <span
                className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[9px] text-emerald-300 flex items-center gap-0.5"
                data-tip={`Camera: ${privacy.camApp}`}
                aria-label={`Camera: ${privacy.camApp}`}
              >
                <Video className="w-2.5 h-2.5" />
              </span>
            )}
            {privacy.micActive && (
              <span
                className="px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/35 text-[9px] text-amber-300 flex items-center gap-0.5"
                data-tip={`Mic: ${privacy.micApp}`}
                aria-label={`Mic: ${privacy.micApp}`}
              >
                <Mic className="w-2.5 h-2.5" />
              </span>
            )}
            {!privacy.camActive && !privacy.micActive && (
              <div
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: accentHex }}
              />
            )}
          </div>
        </div>

        <div className="flex-1 glass-card rounded-xl p-1.5 flex flex-col gap-0.5 min-h-0">
          <div className="flex items-center justify-between text-[10px] text-white/55">
            <span className="flex items-center gap-1">
              <StickyNote className="w-2.5 h-2.5" style={{ color: accentHex }} />
              Note
            </span>
            {scratchpad && (
              <button
                onClick={() => onChangeScratchpad("")}
                className="text-[9.5px] text-white/40 hover:text-white/80 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <textarea
            value={scratchpad}
            onChange={(e) => onChangeScratchpad(e.target.value)}
            placeholder="Quick note..."
            className="flex-1 w-full bg-transparent resize-none text-[11px] text-white/90 placeholder:text-white/30 focus:outline-none leading-snug"
          />
        </div>
      </div>
    </div>
  );
};

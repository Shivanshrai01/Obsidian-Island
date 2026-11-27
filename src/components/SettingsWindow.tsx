import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Info,
  LayoutGrid,
  Monitor,
  MousePointerClick,
  Palette,
  Power,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { CUSTOM_SHADER_TEMPLATE, resolvePresetId, SHADER_PRESETS } from "../shaders/shaderLibrary";
import { FONT_PRESETS, resolveFontId } from "../utils/fonts";
import type {
  CompanionPet as CompanionKind,
  DockEdge,
  IdleStyle,
  IslandSettings,
  MediaProgressStyle,
  MonitorInfo,
  ShortcutItem,
} from "../types";
import { CompanionPet } from "./CompanionPet";
import {
  loadIslandSettings,
  loadShortcuts,
  saveIslandSettings,
  saveShortcuts,
} from "../utils/settingsStorage";

type NavSection =
  | "position"
  | "monitors"
  | "interaction"
  | "shaders"
  | "clipboard"
  | "apps"
  | "about";

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ReactNode }[] = [
  { id: "position", label: "Position & Docking", icon: <Sliders className="w-4 h-4" /> },
  { id: "monitors", label: "Monitors & Displays", icon: <Monitor className="w-4 h-4" /> },
  { id: "interaction", label: "Interaction & Physics", icon: <MousePointerClick className="w-4 h-4" /> },
  { id: "shaders", label: "Appearance & Shaders", icon: <Palette className="w-4 h-4" /> },
  { id: "apps", label: "Widgets & Apps", icon: <LayoutGrid className="w-4 h-4" /> },
  { id: "clipboard", label: "Clipboard Manager", icon: <ClipboardList className="w-4 h-4" /> },
  { id: "about", label: "Tour & About", icon: <Info className="w-4 h-4" /> },
];

const COMPANIONS: { id: CompanionKind; name: string; sub: string }[] = [
  { id: "shiba", name: "Shiba Inu", sub: "Playful Pup" },
  { id: "cyberbot", name: "CyberBot", sub: "Robo Buddy" },
  { id: "bunny", name: "Pip Bunny", sub: "Fluffy Rabbit" },
];

const ACCENTS = [
  "#60a5fa",
  "#34d399",
  "#a78bfa",
  "#f472b6",
  "#fbbf24",
  "#f87171",
  "#e2e8f0",
];

function Toggle({
  checked,
  accent,
  onChange,
}: {
  checked: boolean;
  accent: string;
  onChange: (val: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer relative shrink-0 border"
      style={{
        backgroundColor: checked ? `${accent}55` : "rgba(255,255,255,0.08)",
        borderColor: checked ? accent : "rgba(255,255,255,0.16)",
      }}
    >
      <span
        className="block w-4.5 h-4.5 rounded-full transition-transform shadow-sm"
        style={{
          backgroundColor: checked ? accent : "#cbd5e1",
          transform: checked ? "translateX(20px)" : "translateX(0px)",
        }}
      />
    </button>
  );
}

export const SettingsWindow: React.FC = () => {
  const initialSec = (window.__OBSIDIAN_SECTION__ ||
    new URLSearchParams(window.location.search).get("section") ||
    "position") as NavSection;

  const [section, setSection] = useState<NavSection>(
    NAV_ITEMS.some((i) => i.id === initialSec) ? initialSec : "position"
  );
  const [search, setSearch] = useState("");
  const [settings, setSettings] = useState<IslandSettings>(loadIslandSettings);
  const [shortcuts, setShortcuts] = useState<ShortcutItem[]>(loadShortcuts);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [autostart, setAutostartState] = useState(false);
  const [notifAvailable, setNotifAvailable] = useState(false);
  const [osdBlocked, setOsdBlocked] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [hoveredPet, setHoveredPet] = useState<CompanionKind | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void invoke<MonitorInfo[]>("enum_monitors").then(setMonitors).catch(() => {});
    void invoke<boolean>("get_autostart").then(setAutostartState).catch(() => {});
    void invoke<boolean>("get_notifications_available")
      .then(setNotifAvailable)
      .catch(() => {});
    void invoke<boolean>("get_osd_hide_blocked")
      .then(setOsdBlocked)
      .catch(() => {});
    const osdTimer = window.setInterval(() => {
      void invoke<boolean>("get_osd_hide_blocked")
        .then(setOsdBlocked)
        .catch(() => {});
    }, 1500);

    const unlistenNav = listen<string>("settings-navigate", (ev) => {
      if (NAV_ITEMS.some((n) => n.id === ev.payload)) {
        setSection(ev.payload as NavSection);
      }
    });
    const unlistenSync = listen<IslandSettings>("settings-sync", (ev) => {
      setSettings(ev.payload);
    });
    return () => {
      clearInterval(osdTimer);
      void unlistenNav.then((f) => f());
      void unlistenSync.then((f) => f());
    };
  }, []);

  const updateSettings = (patch: Partial<IslandSettings>) => {
    setSettings((prev) => {
      const next: IslandSettings = {
        ...prev,
        ...patch,
        dockEdge: "top",
      };
      saveIslandSettings(next);
      void emit("settings-sync", next);
      const dockChanged =
        patch.monitorIndex !== undefined ||
        patch.topOffset !== undefined ||
        patch.horizOffset !== undefined ||
        patch.hideOnFullscreen !== undefined ||
        patch.hideFromCapture !== undefined ||
        patch.magicShake !== undefined;
      if (dockChanged) {
        void invoke("set_dock_config", {
          dockEdge: next.dockEdge,
          monitorIndex: next.monitorIndex,
          topOffset: next.topOffset,
          horizOffset: next.horizOffset,
          hideOnFullscreen: next.hideOnFullscreen,
          hideFromCapture: next.hideFromCapture,
          magicShake: next.magicShake,
        });
      }
      if (patch.clipboardEnabled !== undefined) {
        void invoke("set_clipboard_enabled", { enabled: next.clipboardEnabled });
      }
      if (patch.hideSystemOsd !== undefined) {
        void invoke("set_hide_system_osd", { enabled: next.hideSystemOsd !== false });
        setOsdBlocked(false);
      }
      return next;
    });
  };

  const updateShortcuts = (next: ShortcutItem[]) => {
    setShortcuts(next);
    saveShortcuts(next);
    void emit("shortcuts-sync", next);
  };

  const handleLoadShaderFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    updateSettings({ shaderId: "custom", customShaderCode: text });
    e.target.value = "";
  };

  const filteredNav = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter((i) => i.label.toLowerCase().includes(q));
  }, [search]);

  const accent = settings.accentHex || "#60a5fa";
  const resolvedShader = resolvePresetId(settings.shaderId);

  return (
    <div className="flex w-screen h-screen bg-[#0b0d13] text-slate-100 select-none overflow-hidden font-sans">
      {/* Left Sidebar */}
      <aside className="w-60 shrink-0 border-r border-white/8 bg-[#080a0f] flex flex-col p-3 gap-3">
        <div className="flex items-center gap-2 px-1.5 pt-1">
          <Settings className="w-4 h-4" style={{ color: accent }} />
          <span className="text-sm font-semibold tracking-tight">Settings</span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter settings..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/25"
          />
        </div>

        <nav className="flex-1 flex flex-col gap-1 overflow-y-auto">
          {filteredNav.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition text-left cursor-pointer ${
                  active
                    ? "bg-white/10 text-white"
                    : "text-white/60 hover:text-white hover:bg-white/[0.04]"
                }`}
                style={
                  active
                    ? { boxShadow: `inset 2px 0 0 ${accent}` }
                    : undefined
                }
              >
                <span style={active ? { color: accent } : undefined}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          onClick={() => void invoke("quit_app")}
          className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/25 text-xs font-medium text-rose-300 cursor-pointer transition"
        >
          <Power className="w-3.5 h-3.5" />
          Quit Obsidian Island
        </button>
      </aside>

      {/* Right Content Area */}
      <main className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl mx-auto flex flex-col gap-4">
          {section === "position" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Position & Docking</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Control screen edge location, idle appearance style, companion widget, and position offsets.
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Screen Edge Dock Location</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Anchored at Top Edge (Dynamic Island).
                  </div>
                </div>
                <select
                  value={settings.dockEdge}
                  onChange={(e) =>
                    updateSettings({ dockEdge: e.target.value as DockEdge })
                  }
                  className="bg-[#121621] border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none cursor-pointer"
                >
                  <option value="top">Top Edge (Dynamic Island)</option>
                </select>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Idle Appearance Style</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Floating Capsule Pill, Top Hardware Notch, or flush Top-Notch Hairline with playback dot.
                  </div>
                </div>
                <select
                  value={settings.idleStyle}
                  onChange={(e) => {
                    const st = e.target.value as IdleStyle;
                    updateSettings({
                      idleStyle: st,
                      shape: st === "capsule" ? "pill" : "notch",
                    });
                  }}
                  className="bg-[#121621] border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none cursor-pointer"
                >
                  <option value="capsule">Floating Capsule Island</option>
                  <option value="notch">Top Hardware Notch</option>
                  <option value="hairline">Thin Hairline Strip</option>
                </select>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium flex items-center gap-2">
                      Virtual Island Companion (Pet)
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/70"
                      >
                        {settings.companionPet === "none" ? "Off" : "Active"}
                      </span>
                    </div>
                    <div className="text-xs text-white/50 mt-0.5">
                      Lives cleanly inside your island dock — roams the top bar when expanded and reacts to music, Bluetooth headsets, timers, battery &amp; petting.
                    </div>
                  </div>
                  <Toggle
                    checked={settings.companionPet !== "none"}
                    accent={accent}
                    onChange={(on) =>
                      updateSettings({ companionPet: on ? "mochi" : "none" })
                    }
                  />
                </div>

                <div className="grid grid-cols-4 gap-2.5">
                  {COMPANIONS.map((c) => {
                    const selected = settings.companionPet === c.id;
                    const hovered = hoveredPet === c.id;
                    return (
                      <button
                        key={c.id}
                        onClick={() => updateSettings({ companionPet: c.id })}
                        onMouseEnter={() => setHoveredPet(c.id)}
                        onMouseLeave={() => setHoveredPet(null)}
                        className="rounded-xl p-3 flex flex-col items-center gap-1.5 border transition cursor-pointer bg-white/[0.025] hover:bg-white/[0.06]"
                        style={{
                          borderColor: selected ? accent : "rgba(255,255,255,0.1)",
                          backgroundColor: selected ? `${accent}16` : undefined,
                        }}
                      >
                        <CompanionPet
                          pet={c.id}
                          sizePx={44}
                          mood={hovered ? "petted" : selected ? "grooving" : "idle"}
                          hasBluetooth={selected}
                          accentHex={accent}
                          showGroundShadow
                        />
                        <div className="text-xs font-medium text-white mt-0.5">
                          {c.name}
                        </div>
                        <div className="text-[10px] text-white/45">{c.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium">Island Size &amp; Thickness</div>
                    <div className="text-xs text-white/50">
                      Applies only to collapsed Floating Capsule Island &amp; Top Hardware Notch. Thin Hairline Strip and Expanded View keep fixed sizes.
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      updateSettings({
                        islandWidthScale: 0.8,
                        collapsedThickness: 28,
                      })
                    }
                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/18 text-[11px] text-white/85 cursor-pointer shrink-0"
                  >
                    Reset
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Island Width Scale</span>
                    <span className="font-mono-num font-semibold" style={{ color: accent }}>
                      {Math.round((settings.islandWidthScale ?? 0.8) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.35}
                    step={0.05}
                    value={settings.islandWidthScale ?? 0.8}
                    onChange={(e) =>
                      updateSettings({ islandWidthScale: parseFloat(e.target.value) })
                    }
                    className="w-full cursor-pointer"
                    style={{ accentColor: accent }}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Collapsed Pill / Notch Thickness</span>
                    <span className="font-mono-num font-semibold" style={{ color: accent }}>
                      {settings.collapsedThickness ?? 28} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={42}
                    step={1}
                    value={settings.collapsedThickness ?? 28}
                    onChange={(e) =>
                      updateSettings({ collapsedThickness: Number(e.target.value) })
                    }
                    className="w-full cursor-pointer"
                    style={{ accentColor: accent }}
                  />
                </div>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2.5">
                <div>
                  <div className="text-sm font-medium">Collapsed Island Items</div>
                  <div className="text-xs text-white/50">
                    Choose which items appear inside the collapsed island.
                  </div>
                </div>
                {[
                  {
                    key: "showCollapsedTime" as const,
                    label: "Clock Time",
                    desc: "Show current time when nothing is playing.",
                  },
                  {
                    key: "showCollapsedMedia" as const,
                    label: "Now Playing Media",
                    desc: "Show track art and title during playback.",
                  },
                  {
                    key: "showCollapsedVisualizer" as const,
                    label: "Equalizer Bars",
                    desc: "Animate audio spectrum bars on the right when playing.",
                  },
                  {
                    key: "showCollapsedTimer" as const,
                    label: "Active Timer Badge",
                    desc: "Show live countdown badge while a timer is running.",
                  },
                  {
                    key: "showCollapsedPrivacy" as const,
                    label: "Camera & Mic Indicators",
                    desc: "Show colored privacy dots when cam or mic is active.",
                  },
                  {
                    key: "showCollapsedFiles" as const,
                    label: "Dropped Files Count",
                    desc: "Show stashed file count badge.",
                  },
                  {
                    key: "showCollapsedPet" as const,
                    label: "Companion Pet",
                    desc: "Show selected companion sprite inside the collapsed pill.",
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 py-1 border-t border-white/[0.05] first:border-t-0"
                  >
                    <div>
                      <div className="text-xs font-medium text-white/90">{item.label}</div>
                      <div className="text-[11px] text-white/45">{item.desc}</div>
                    </div>
                    <Toggle
                      checked={settings[item.key] !== false}
                      accent={accent}
                      onChange={(v) => updateSettings({ [item.key]: v })}
                    />
                  </div>
                ))}
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium">Top Edge Offset</div>
                    <div className="text-xs text-white/50">
                      Distance below monitor bezel (0px aligns flush with bezel notch).
                    </div>
                  </div>
                  <span
                    className="text-xs font-mono-num font-semibold"
                    style={{ color: accent }}
                  >
                    {settings.topOffset} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={36}
                  value={settings.topOffset}
                  onChange={(e) =>
                    updateSettings({ topOffset: Number(e.target.value) })
                  }
                  className="w-full cursor-pointer"
                  style={{ accentColor: accent }}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium">Horizontal Position Offset</div>
                    <div className="text-xs text-white/50">
                      Shift island left or right relative to screen center.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="text-xs font-mono-num font-semibold"
                      style={{ color: accent }}
                    >
                      {settings.horizOffset} px
                    </span>
                    <button
                      onClick={() => updateSettings({ horizOffset: 0 })}
                      className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/18 text-[11px] text-white/85 cursor-pointer"
                    >
                      Center
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={-400}
                  max={400}
                  value={settings.horizOffset}
                  onChange={(e) =>
                    updateSettings({ horizOffset: Number(e.target.value) })
                  }
                  className="w-full cursor-pointer"
                  style={{ accentColor: accent }}
                />
              </div>
            </>
          )}

          {section === "monitors" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Monitors & Displays</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Choose which screen hosts Obsidian Island and manage fullscreen behavior.
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">Auto-Hide During Fullscreen Apps</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Automatically hides during fullscreen games, presentations, or fullscreen videos.
                  </div>
                </div>
                <Toggle
                  checked={settings.hideOnFullscreen}
                  accent={accent}
                  onChange={(v) => updateSettings({ hideOnFullscreen: v })}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">Hide from Screenshots & Screen Recordings</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Excludes the island overlay from Snipping Tool, screenshots, OBS, and screen shares.
                  </div>
                </div>
                <Toggle
                  checked={settings.hideFromCapture}
                  accent={accent}
                  onChange={(v) => updateSettings({ hideFromCapture: v })}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Detected Displays</span>
                  <button
                    onClick={() =>
                      void invoke<MonitorInfo[]>("enum_monitors").then(setMonitors)
                    }
                    className="text-xs px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/15 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                {monitors.map((m) => {
                  const selected = settings.monitorIndex === m.index;
                  return (
                    <button
                      key={m.index}
                      onClick={() => updateSettings({ monitorIndex: m.index })}
                      className="w-full rounded-xl p-3 border flex items-center justify-between text-left transition cursor-pointer bg-white/[0.03] hover:bg-white/[0.06]"
                      style={{
                        borderColor: selected ? accent : "rgba(255,255,255,0.1)",
                        backgroundColor: selected ? `${accent}16` : undefined,
                      }}
                    >
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Display {m.index + 1} {m.primary ? "(Primary)" : ""}
                        </div>
                        <div className="text-[11px] text-white/50 font-mono-num">
                          {m.width} x {m.height} @ {Math.round(m.scale * 100)}% scale
                        </div>
                      </div>
                      <span
                        className="text-xs font-medium px-2.5 py-1 rounded-full"
                        style={
                          selected
                            ? { backgroundColor: accent, color: "#020617" }
                            : { backgroundColor: "rgba(255,255,255,0.08)" }
                        }
                      >
                        {selected ? "Active" : "Select"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {section === "interaction" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Interaction & Physics</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Configure gestures, hardware HUD alerts, and startup options.
                </p>
              </div>

              {[
                {
                  key: "hoverToExpand" as const,
                  title: "Hover to Expand",
                  desc: "Smoothly open the expanded panel when resting the cursor over the pill.",
                },
                {
                  key: "autoCollapseOnLeave" as const,
                  title: "Auto-Collapse on Leave",
                  desc: "Shrink back into idle state shortly after your cursor moves away.",
                },
                {
                  key: "magicShake" as const,
                  title: "Magic Shake Gesture",
                  desc: "Shake your cursor horizontally back and forth rapidly anywhere to toggle the island.",
                },
                {
                  key: "wheelTabSwitch" as const,
                  title: "Multi-Tab Touchpad Swipe & Mouse Wheel",
                  desc: "Swipe with 2 fingers or scroll wheel over the island to cycle tabs.",
                },
                {
                  key: "doubleTapToExpand" as const,
                  title: "Double-Tap to Expand",
                  desc: "Single-tap collapsed pill toggles Play/Pause; double-tap expands the island.",
                },
                {
                  key: "dndEnabled" as const,
                  title: "Do Not Disturb",
                  desc: "Silence Windows notification popups and brief hardware toasts.",
                },
                {
                  key: "collapsedQuickControls" as const,
                  title: "Collapsed Pill Quick Controls",
                  desc: "Scroll over the collapsed pill for volume; right/middle-click or tap art icon for Play/Pause.",
                },
                {
                  key: "showHudToasts" as const,
                  title: "Hardware HUD Popups",
                  desc: "Flash brief pill alerts for Volume, Brightness, Caps Lock, Charger & Windows Notifications.",
                },
                {
                  key: "hideSystemOsd" as const,
                  title: "Hide Native Windows Volume & Brightness OSD",
                  desc: "Intercept volume hotkeys and suppress Windows' bottom flyout so volume and brightness popups only appear inside the island.",
                },
              ].map((row) => (
                <div
                  key={row.key}
                  className="glass-card rounded-xl p-4 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">{row.title}</div>
                      <div className="text-xs text-white/50 mt-0.5">{row.desc}</div>
                    </div>
                    <Toggle
                      checked={Boolean(settings[row.key])}
                      accent={accent}
                      onChange={(v) => updateSettings({ [row.key]: v })}
                    />
                  </div>
                  {row.key === "hideSystemOsd" && settings.hideSystemOsd && osdBlocked && (
                    <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5 leading-snug">
                      Windows 11 protected its native Brightness/Shell flyout from un-elevated window hiding (keyboard Volume keys are still intercepted). You can also move Windows&apos; indicator in Windows Settings -&gt; System -&gt; Notifications -&gt; Position of on-screen indicators.
                    </div>
                  )}
                </div>
              ))}

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Launch on Windows Startup</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Start Obsidian Island automatically when signing in to Windows.
                  </div>
                </div>
                <Toggle
                  checked={autostart}
                  accent={accent}
                  onChange={(v) => {
                    void invoke<boolean>("set_autostart", { enabled: v }).then(
                      (ok) => {
                        if (ok) setAutostartState(v);
                      }
                    );
                  }}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2.5">
                <div>
                  <div className="text-sm font-medium">Keyboard &amp; Gesture Shortcuts</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Quick reference for controlling Obsidian Island without opening menus.
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {[
                    ["Alt + Shift + Space", "Toggle / Restore Island"],
                    ["Esc (Expanded)", "Collapse back to Pill"],
                    ["Ctrl + V (Expanded)", "Paste files or screenshot to Shelf"],
                    ["Magic Shake", "Rapid horizontal shake toggles"],
                    ["Scroll / 2-Finger Swipe", "Cycle tabs or pill volume"],
                    ["Right-Click Pill", "Quick Play, Mute & DND menu"],
                    ["Drag Pill Up", "Dismiss & hide to Tray"],
                    ["Click Companion", "Wake & pet companion"],
                    ["Click Header Views", "Switch views in Expanded header"],
                    ["Tap Artwork / Play", "Play or pause active media"],
                  ].map(([k, d]) => (
                    <div
                      key={k}
                      className="rounded-lg px-3 py-2 bg-white/[0.03] border border-white/8 flex flex-col gap-0.5"
                    >
                      <span
                        className="font-mono-num font-semibold text-[11px]"
                        style={{ color: accent }}
                      >
                        {k}
                      </span>
                      <span className="text-white/55 text-[11px]">{d}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {section === "shaders" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Appearance & Shader Studio</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Choose a WebGL2 shader, Glass, Pitch Black, or write custom Shadertoy GLSL.
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/75">
                    <Type className="w-4 h-4" style={{ color: accent }} />
                    Text Font
                  </div>
                  <span className="text-[11px] text-white/45">
                    Live preview on Island &amp; clocks
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {FONT_PRESETS.map((f) => {
                    const active = resolveFontId(settings.fontFamily) === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => updateSettings({ fontFamily: f.id })}
                        className="rounded-xl p-2.5 border text-left transition cursor-pointer bg-white/[0.03] hover:bg-white/[0.06]"
                        style={{
                          borderColor: active ? accent : "rgba(255,255,255,0.1)",
                          backgroundColor: active ? `${accent}1e` : undefined,
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-white truncate">
                            {f.name}
                          </span>
                          <span className="text-[9.5px] text-white/40 shrink-0">
                            {f.tag}
                          </span>
                        </div>
                        <div
                          className="text-xs text-white/85 mt-1 truncate"
                          style={{ fontFamily: f.cssFamily }}
                        >
                          {f.sample}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/75">
                    <Sparkles className="w-4 h-4" style={{ color: accent }} />
                    Shader Presets
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".glsl,.frag,.fs,.txt"
                      onChange={handleLoadShaderFile}
                      className="hidden"
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import .glsl
                    </button>
                    <button
                      onClick={() =>
                        updateSettings({
                          shaderId: "custom",
                          customShaderCode: CUSTOM_SHADER_TEMPLATE,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white/75 flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Custom
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {SHADER_PRESETS.map((p) => {
                    const active = resolvedShader === p.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => updateSettings({ shaderId: p.id })}
                        className="rounded-xl p-3 border text-left transition cursor-pointer bg-white/[0.03] hover:bg-white/[0.06]"
                        style={{
                          borderColor: active ? accent : "rgba(255,255,255,0.1)",
                          backgroundColor: active ? `${accent}1e` : undefined,
                        }}
                      >
                        <div className="text-xs font-semibold text-white">{p.name}</div>
                        <div className="text-[10.5px] text-white/45 mt-0.5 line-clamp-1">
                          {p.description}
                        </div>
                      </button>
                    );
                  })}

                  <button
                    onClick={() => updateSettings({ shaderId: "custom" })}
                    className="rounded-xl p-3 border text-left transition cursor-pointer bg-white/[0.03] hover:bg-white/[0.06]"
                    style={{
                      borderColor:
                        resolvedShader === "custom" ? accent : "rgba(255,255,255,0.1)",
                      backgroundColor:
                        resolvedShader === "custom" ? `${accent}1e` : undefined,
                    }}
                  >
                    <div className="text-xs font-semibold text-white">Custom GLSL</div>
                    <div className="text-[10.5px] text-white/45 mt-0.5">
                      Live Shadertoy editor
                    </div>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                  <div className="flex-1 min-w-[180px] flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-white/70">Shader Blend Intensity</span>
                      <span className="font-mono-num" style={{ color: accent }}>
                        {Math.round(settings.shaderOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={settings.shaderOpacity}
                      onChange={(e) =>
                        updateSettings({ shaderOpacity: parseFloat(e.target.value) })
                      }
                      className="w-full cursor-pointer"
                      style={{ accentColor: accent }}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs text-white/70">Accent Color</span>
                    <div className="flex items-center gap-1.5">
                      {ACCENTS.map((hex) => (
                        <button
                          key={hex}
                          onClick={() =>
                            updateSettings({
                              accentHex: hex,
                              autoAccentFromMedia: false,
                            })
                          }
                          className="w-5 h-5 rounded-full border border-white/25 cursor-pointer"
                          style={{
                            backgroundColor: hex,
                            boxShadow:
                              !settings.autoAccentFromMedia && settings.accentHex === hex
                                ? "0 0 0 2px #fff"
                                : undefined,
                          }}
                        />
                      ))}
                      <button
                        onClick={() =>
                          updateSettings({
                            autoAccentFromMedia: !settings.autoAccentFromMedia,
                          })
                        }
                        className="px-2 py-0.5 rounded-md text-[11px] border cursor-pointer"
                        style={
                          settings.autoAccentFromMedia
                            ? {
                                backgroundColor: `${accent}28`,
                                borderColor: accent,
                                color: "#fff",
                              }
                            : { borderColor: "rgba(255,255,255,0.14)", color: "#94a3b8" }
                        }
                      >
                        Auto Art
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs text-white/70">Media Progress Bar Style</span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: "glow", label: "Classic Glow" },
                          { id: "wavy", label: "Wavy" },
                          { id: "bars", label: "EQ Bars" },
                          { id: "segmented", label: "Segmented" },
                        ] as { id: MediaProgressStyle; label: string }[]
                      ).map((opt) => {
                        const active = settings.mediaBarStyle === opt.id;
                        return (
                          <button
                            key={opt.id}
                            onClick={() => updateSettings({ mediaBarStyle: opt.id })}
                            className="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition"
                            style={
                              active
                                ? {
                                    backgroundColor: `${accent}28`,
                                    borderColor: accent,
                                    color: "#fff",
                                  }
                                : {
                                    borderColor: "rgba(255,255,255,0.12)",
                                    color: "#94a3b8",
                                  }
                            }
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() =>
                        updateSettings({ albumArtBackdrop: !settings.albumArtBackdrop })
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition"
                      style={
                        settings.albumArtBackdrop
                          ? {
                              backgroundColor: `${accent}28`,
                              borderColor: accent,
                              color: "#fff",
                            }
                          : {
                              borderColor: "rgba(255,255,255,0.12)",
                              color: "#94a3b8",
                            }
                      }
                    >
                      Album Art Glow
                    </button>
                    <button
                      onClick={() =>
                        updateSettings({
                          idleShaderPowerSave: !(settings.idleShaderPowerSave !== false),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition"
                      style={
                        settings.idleShaderPowerSave !== false
                          ? {
                              backgroundColor: `${accent}28`,
                              borderColor: accent,
                              color: "#fff",
                            }
                          : {
                              borderColor: "rgba(255,255,255,0.12)",
                              color: "#94a3b8",
                            }
                      }
                      title="Suspend WebGL & animation loops when static or collapsed idle (0% idle GPU)"
                    >
                      Idle GPU Saver
                    </button>
                    <button
                      onClick={() =>
                        updateSettings({ highContrast: !settings.highContrast })
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition"
                      style={
                        settings.highContrast
                          ? {
                              backgroundColor: `${accent}28`,
                              borderColor: accent,
                              color: "#fff",
                            }
                          : {
                              borderColor: "rgba(255,255,255,0.12)",
                              color: "#94a3b8",
                            }
                      }
                    >
                      High Contrast
                    </button>
                  </div>
                </div>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Auto-Fetch Live Synced Lyrics</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Automatically load synchronized lyrics on the right side of Media view when music plays.
                  </div>
                </div>
                <Toggle
                  checked={settings.autoLyrics}
                  accent={accent}
                  onChange={(v) => updateSettings({ autoLyrics: v })}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white/80">
                    GLSL Fragment Source (Live Hot-Reload)
                  </span>
                  <span className="text-[11px] text-white/45 font-mono-num">
                    Uniforms: u_bands (vec4), u_audio, iMouse, u_accent
                  </span>
                </div>
                <textarea
                  value={
                    resolvedShader === "custom"
                      ? settings.customShaderCode
                      : SHADER_PRESETS.find((p) => p.id === resolvedShader)?.code ??
                        CUSTOM_SHADER_TEMPLATE
                  }
                  onChange={(e) =>
                    updateSettings({
                      shaderId: "custom",
                      customShaderCode: e.target.value,
                    })
                  }
                  spellCheck={false}
                  rows={9}
                  className="w-full rounded-lg bg-black/55 border border-white/12 p-3 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-white/30 leading-relaxed"
                />
              </div>
            </>
          )}

          {section === "apps" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Widgets & Quick Apps</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Manage custom quick launch tiles displayed inside the Apps tab.
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Show Weather Display</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Display local temperature and weather condition in the collapsed pill and Apps clock card.
                  </div>
                </div>
                <Toggle
                  checked={settings.showWeather}
                  accent={accent}
                  onChange={(v) => updateSettings({ showWeather: v })}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-3">
                <div className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Label (e.g. YouTube)"
                    className="col-span-4 px-3 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newTarget}
                    onChange={(e) => setNewTarget(e.target.value)}
                    placeholder="https://... or C:\Path\App.exe"
                    className="col-span-6 px-3 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white focus:outline-none"
                  />
                  <button
                    onClick={() => {
                      if (!newLabel.trim() || !newTarget.trim()) return;
                      updateShortcuts([
                        ...shortcuts,
                        {
                          id: `sc-${Date.now()}`,
                          label: newLabel.trim(),
                          target: newTarget.trim(),
                          kind: "target",
                          icon: "link",
                        },
                      ]);
                      setNewLabel("");
                      setNewTarget("");
                    }}
                    className="col-span-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer hover:brightness-110"
                    style={{ backgroundColor: accent }}
                  >
                    Add
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  {shortcuts.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-white/[0.03] border border-white/8 text-xs"
                    >
                      <div>
                        <span className="font-medium text-white">{s.label}</span>
                        <span className="text-white/40 ml-2 font-mono-num">
                          {s.target}
                        </span>
                      </div>
                      {s.kind === "target" && (
                        <button
                          onClick={() =>
                            updateShortcuts(shortcuts.filter((x) => x.id !== s.id))
                          }
                          className="text-white/50 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {section === "clipboard" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Clipboard Manager</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Capture copied text locally in memory and paste back anytime from the Drop tab.
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">Enable Clipboard History</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Tracks up to 14 recent text snippets locally while Obsidian Island runs.
                  </div>
                </div>
                <Toggle
                  checked={settings.clipboardEnabled}
                  accent={accent}
                  onChange={(v) => updateSettings({ clipboardEnabled: v })}
                />
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">Clear Captured History</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Wipes all clipboard entries currently held in memory.
                  </div>
                </div>
                <button
                  onClick={() => void invoke("clear_clipboard_history")}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-xs font-medium text-rose-200 cursor-pointer"
                >
                  Clear All
                </button>
              </div>
            </>
          )}

          {section === "about" && (
            <>
              <div>
                <h1 className="text-lg font-bold text-white">Tour & Diagnostics</h1>
                <p className="text-xs text-white/50 mt-0.5">
                  Obsidian Island v0.1.0 — Native Rust + WebGL2 Desktop Dock
                </p>
              </div>

              <div className="glass-card rounded-xl p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Interactive 6-Step Feature Tour</div>
                  <div className="text-xs text-white/50 mt-0.5">
                    Walk through Top-Edge Modes &amp; Charging Pulse, Synced Lyrics, App Mixer &amp; Limit Shake, Ctrl+V Drop Shelf, Timers, and Companions/Shaders inside the island.
                  </div>
                </div>
                <button
                  onClick={() => {
                    updateSettings({ tourDone: false });
                    void invoke("trigger_tour");
                  }}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer hover:brightness-110"
                  style={{ backgroundColor: accent }}
                >
                  Replay Tour
                </button>
              </div>

              <div className="glass-card rounded-xl p-4 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-white/65">Global Toggle Shortcut</span>
                  <span className="font-mono-num text-white bg-white/10 px-2 py-0.5 rounded">
                    Alt + Shift + Space
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-white/65">Windows Action Center Listener</span>
                  {notifAvailable ? (
                    <span className="flex items-center gap-1 text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Active
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-300">
                      <AlertCircle className="w-3.5 h-3.5" /> Hardware HUD active (Toast mirroring restricted for unpackaged exe)
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};

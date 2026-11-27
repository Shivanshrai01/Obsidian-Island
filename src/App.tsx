import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import {
  BatteryCharging,
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Disc3,
  Inbox,
  Keyboard,
  LayoutGrid,
  Maximize2,
  Mic,
  Music,
  Pause,
  Pin,
  PinOff,
  Play,
  Settings,
  SlidersHorizontal,
  Sun,
  Timer,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CompanionPet } from "./components/CompanionPet";
import { DarkTooltipOverlay } from "./components/DarkTooltip";
import { FileDropView } from "./components/FileDropView";
import { IdleHomeView } from "./components/IdleHomeView";
import { MediaView, OutputDeviceIcon } from "./components/MediaView";
import { OnboardingTour } from "./components/OnboardingTour";
import { SlidersView } from "./components/SlidersView";
import { TimersView } from "./components/TimersView";
import { WidgetsView } from "./components/WidgetsView";
import { ShaderCanvas, type ShaderUniforms } from "./shaders/ShaderCanvas";
import {
  CUSTOM_SHADER_TEMPLATE,
  resolvePresetId,
  SHADER_PRESETS,
} from "./shaders/shaderLibrary";
import type {
  AudioAppSession,
  AudioOutputDevice,
  ClipboardEntry,
  DroppedFileInfo,
  HudEvent,
  IslandSettings,
  MediaState,
  PrivacyState,
  ShortcutItem,
  SystemState,
  TabId,
  TimerItem,
  ToastNotification,
} from "./types";
import { playTimerChime } from "./utils/sound";
import { useBoundaryShake } from "./utils/useBoundaryShake";
import { useCompanionBehavior } from "./utils/useCompanionBehavior";
import { fetchLocalWeather, loadCachedWeather, type WeatherInfo } from "./utils/weather";
import { getFontPreset } from "./utils/fonts";
import {
  consumeDockMigrationNotice,
  DEFAULT_SETTINGS,
  loadIslandSettings,
  loadShortcuts,
  saveIslandSettings,
  saveShortcuts,
} from "./utils/settingsStorage";

const IDLE_TAB_ORDER: TabId[] = ["home", "timers", "sliders", "files", "widgets"];
const MEDIA_TAB_ORDER: TabId[] = ["media", "timers", "sliders", "files", "widgets"];

function makeChargeGrainTileUrl(seed: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="2" seed="${seed}" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 0.34  0 0 0 0 0.96  0 0 0 0 0.66  2.7 0 0 0 -1.68"/></filter><rect width="96" height="96" filter="url(#g)"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const CHARGE_GRAIN_A = makeChargeGrainTileUrl(2);
const CHARGE_GRAIN_B = makeChargeGrainTileUrl(9);
const SUPPORTS_CSS_SHAPE =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("clip-path", "shape(from 0px 0px, line to 10px 0px)");

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0.38, 0.65, 0.98];
  const n = parseInt(clean, 16);
  return [
    ((n >> 16) & 255) / 255,
    ((n >> 8) & 255) / 255,
    (n & 255) / 255,
  ];
}

function formatCompactTimer(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

export default function App() {
  const [settings, setSettings] = useState<IslandSettings>(loadIslandSettings);
  const [shortcuts, setShortcuts] = useState<ShortcutItem[]>(loadShortcuts);
  const [scratchpad, setScratchpad] = useState<string>(
    () => localStorage.getItem("island.scratchpad.v1") ?? ""
  );

  const [expanded, setExpanded] = useState(false);
  const [tourRunId, setTourRunId] = useState(0);
  const [collapseExiting, setCollapseExiting] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("home");
  const [isHovered, setIsHovered] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [shaderError, setShaderError] = useState<string | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [screenAvailW, setScreenAvailW] = useState(() =>
    typeof window !== "undefined" && window.screen?.availWidth > 0
      ? window.screen.availWidth
      : 1920
  );
  const [shaderRevision, setShaderRevision] = useState(0);
  const [hudAlert, setHudAlert] = useState<HudEvent | null>(null);
  const [startupPhase, setStartupPhase] = useState<"pre" | "entering" | "ready">("pre");
  const [startupKey, setStartupKey] = useState(0);
  const startupTimerRef = useRef<number | null>(null);
  const [chargePulseKey, setChargePulseKey] = useState(0);
  const chargePulseActive = chargePulseKey > 0;
  const chargePulseTimerRef = useRef<number | null>(null);
  const prevChargingRef = useRef<boolean | null>(null);
  const lastChargePulseMsRef = useRef(0);
  const islandShellRef = useRef<HTMLDivElement | null>(null);
  const collapseExitTimerRef = useRef<number | null>(null);
  const shaderStaticRef = useRef(false);
  const { shakeClass: islandShakeClass, triggerShake: triggerIslandShake } =
    useBoundaryShake(240);
  const lastStartupAtRef = useRef<number>(-1);
  const initialTourOpenedRef = useRef(false);
  const initialTourTimerRef = useRef<number | null>(null);
  const triggerStartupEnter = useCallback(() => {
    const now = performance.now();
    if (lastStartupAtRef.current >= 0 && now - lastStartupAtRef.current < 350) {
      return;
    }
    lastStartupAtRef.current = now;
    if (startupTimerRef.current) {
      clearTimeout(startupTimerRef.current);
    }
    setStartupPhase("entering");
    setStartupKey((k) => (k >= 1_000_000 ? 1 : k + 1));
    startupTimerRef.current = window.setTimeout(() => {
      setStartupPhase("ready");
      startupTimerRef.current = null;
    }, 760);

    if (!initialTourOpenedRef.current && !settingsRef.current.tourDone) {
      if (initialTourTimerRef.current) {
        clearTimeout(initialTourTimerRef.current);
      }
      initialTourTimerRef.current = window.setTimeout(() => {
        initialTourTimerRef.current = null;
        if (!initialTourOpenedRef.current && !settingsRef.current.tourDone) {
          initialTourOpenedRef.current = true;
          setTourRunId((k) => k + 1);
          setPinned(true);
          setExpanded(true);
        }
      }, 720);
    }
  }, []);
  const triggerChargePulse = useCallback(() => {
    const now = performance.now();
    if (now - lastChargePulseMsRef.current < 800) return;
    lastChargePulseMsRef.current = now;
    if (chargePulseTimerRef.current) {
      clearTimeout(chargePulseTimerRef.current);
    }
    setChargePulseKey((k) => (k >= 1_000_000 ? 1 : k + 1));
    chargePulseTimerRef.current = window.setTimeout(() => {
      setChargePulseKey(0);
      chargePulseTimerRef.current = null;
    }, 1780);
  }, []);
  const companionStartleRef = useRef<(dir?: "left" | "right") => void>(() => {});
  const companionCelebrateRef = useRef<() => void>(() => {});
  const companionWakeRef = useRef<() => void>(() => {});
  const handleBoundaryHit = useCallback(
    (dir: "left" | "right") => {
      triggerIslandShake(dir);
      companionStartleRef.current(dir);
    },
    [triggerIslandShake]
  );

  const [media, setMedia] = useState<MediaState>({
    hasSession: false,
    title: "",
    artist: "",
    album: "",
    appId: "",
    isPlaying: false,
    positionSec: 0,
    durationSec: 0,
    playbackRate: 1,
    isShuffle: false,
    repeatMode: "none",
    supportsSeek: true,
    thumbnail: null,
  });
  const [mediaAccentHex, setMediaAccentHex] = useState<string | null>(null);
  const [audioPeak, setAudioPeak] = useState(0);
  const [audioBands, setAudioBands] = useState<[number, number, number, number]>([
    0, 0, 0, 0,
  ]);
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputDevice[]>([]);
  const [showOutputPicker, setShowOutputPicker] = useState(false);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const [weather, setWeather] = useState<WeatherInfo | null>(() => loadCachedWeather());
  const dragDismissRef = useRef<{ startY: number; triggered: boolean } | null>(null);
  const notifGroupsRef = useRef<Map<string, { count: number; lastAt: number }>>(
    new Map()
  );
  const quickMenuTimerRef = useRef<number | null>(null);

  const [system, setSystem] = useState<SystemState>({
    volume: 50,
    muted: false,
    brightness: null,
    cpuPercent: 0,
    ramPercent: 0,
    ramUsedGb: 0,
    ramTotalGb: 16,
    batteryPercent: null,
    isCharging: false,
  });
  const [privacy, setPrivacy] = useState<PrivacyState>({
    micActive: false,
    camActive: false,
    micApp: "",
    camApp: "",
  });
  const [sessions, setSessions] = useState<AudioAppSession[]>([]);
  const [clipboard, setClipboard] = useState<ClipboardEntry[]>([]);

  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [stopwatchSec, setStopwatchSec] = useState(0);
  const [stopwatchRunning, setStopwatchRunning] = useState(false);
  const [files, setFiles] = useState<DroppedFileInfo[]>([]);

  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );

  const audioPeakRef = useRef(0);
  const audioBandsRef = useRef<[number, number, number, number]>([0, 0, 0, 0]);
  const lastUiPeakTimeRef = useRef(0);
  const hoverTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const shrinkWinTimerRef = useRef<number | null>(null);
  const dragHeartbeatRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const wheelCooldownRef = useRef(0);
  const openedByDragRef = useRef(false);
  const dragCounterRef = useRef(0);
  const chimedTimersRef = useRef<Set<string>>(new Set());

  const expandedRef = useRef(expanded);
  const activeTabRef = useRef<TabId>(activeTab);
  const isHoveredRef = useRef(isHovered);
  const settingsRef = useRef(settings);
  const pinnedRef = useRef(pinned);
  expandedRef.current = expanded;
  activeTabRef.current = activeTab;
  isHoveredRef.current = isHovered;
  settingsRef.current = settings;
  pinnedRef.current = pinned;
  const [pasteSignal, setPasteSignal] = useState<{
    id: number;
    status: string;
  } | null>(null);

  const uniformsRef = useRef<ShaderUniforms>({
    expanded: 0,
    audio: 0,
    bands: [0, 0, 0, 0],
    hover: 0,
    timerProgress: 0,
    accentRgb: hexToRgbNorm(DEFAULT_SETTINGS.accentHex),
    notchMode: 0,
    alpha: 0.96,
    blend: DEFAULT_SETTINGS.shaderOpacity,
  });
  const targetsRef = useRef({
    expanded: 0,
    hover: 0,
    timerProgress: 0,
    accentRgb: hexToRgbNorm(DEFAULT_SETTINGS.accentHex),
    notchMode: 0,
    alpha: 0.96,
    blend: DEFAULT_SETTINGS.shaderOpacity,
  });

  const effectiveAccent =
    settings.autoAccentFromMedia && mediaAccentHex
      ? mediaAccentHex
      : settings.accentHex;

  useEffect(() => {
    void invoke("set_tray_accent", { hex: effectiveAccent });
  }, [effectiveAccent]);

  const updateSettingsPartial = useCallback((patch: Partial<IslandSettings>) => {
    setSettings((prev) => {
      const next: IslandSettings = {
        ...prev,
        ...patch,
        dockEdge: "top",
      };
      void emit("settings-sync", next);
      return next;
    });
  }, []);

  useEffect(() => {
    saveIslandSettings(settings);
  }, [settings]);

  useEffect(() => {
    void invoke("set_dock_config", {
      dockEdge: settings.dockEdge,
      monitorIndex: settings.monitorIndex,
      topOffset: settings.topOffset,
      horizOffset: settings.horizOffset,
      hideOnFullscreen: settings.hideOnFullscreen,
      hideFromCapture: settings.hideFromCapture,
      magicShake: settings.magicShake,
    });
  }, [
    settings.dockEdge,
    settings.monitorIndex,
    settings.topOffset,
    settings.horizOffset,
    settings.hideOnFullscreen,
    settings.hideFromCapture,
    settings.magicShake,
  ]);

  useEffect(() => {
    void invoke("set_clipboard_enabled", { enabled: settings.clipboardEnabled });
  }, [settings.clipboardEnabled]);

  useEffect(() => {
    void invoke("set_hide_system_osd", { enabled: settings.hideSystemOsd !== false });
  }, [settings.hideSystemOsd]);

  useEffect(() => {
    saveShortcuts(shortcuts);
  }, [shortcuts]);

  useEffect(() => {
    localStorage.setItem("island.scratchpad.v1", scratchpad);
  }, [scratchpad]);

  useEffect(() => {
    const id = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
    }, 5000);
    return () => clearInterval(id);
  }, []);

  const refreshMedia = useCallback(async () => {
    try {
      const next = await invoke<MediaState>("get_media_state");
      setMedia(next);
    } catch {
      // ignore
    }
  }, []);

  const showBriefHud = useCallback(
    (ev: HudEvent, durationMs = 1550, bypassDnd = false) => {
      if (!settingsRef.current.showHudToasts) return;
      if (settingsRef.current.dndEnabled && !bypassDnd) return;
      setHudAlert(ev);
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      hudTimerRef.current = window.setTimeout(() => {
        setHudAlert(null);
        hudTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    let playedInitial = false;
    const kickEnter = () => {
      playedInitial = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          triggerStartupEnter();
        });
      });
    };

    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "hidden") {
        kickEnter();
      }
    }, 140);

    const safetyTimer = window.setTimeout(() => {
      if (lastStartupAtRef.current < 0) {
        kickEnter();
      }
    }, 1800);

    const onVisibilityChange = () => {
      if (!playedInitial && document.visibilityState === "visible") {
        kickEnter();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const unlistenStartupAnimate = listen("startup-animate", () => {
      kickEnter();
    });

    return () => {
      clearTimeout(timer);
      clearTimeout(safetyTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void unlistenStartupAnimate.then((f) => f());
      if (startupTimerRef.current) {
        clearTimeout(startupTimerRef.current);
        startupTimerRef.current = null;
      }
      if (initialTourTimerRef.current) {
        clearTimeout(initialTourTimerRef.current);
        initialTourTimerRef.current = null;
      }
    };
  }, [triggerStartupEnter]);

  useEffect(() => {
    if (consumeDockMigrationNotice()) {
      showBriefHud(
        {
          kind: "notification",
          title: "Docked to Top Edge",
          detail: "Side dock options were simplified to Top Edge",
          level: null,
        },
        2600,
        true
      );
    }
  }, [showBriefHud]);

  useEffect(() => {
    if (!settings.showWeather) return;
    void fetchLocalWeather().then((w) => {
      if (w) setWeather(w);
    });
    const wInterval = window.setInterval(() => {
      void fetchLocalWeather().then((w) => {
        if (w) setWeather(w);
      });
    }, 20 * 60 * 1000);
    return () => clearInterval(wInterval);
  }, [settings.showWeather]);

  useEffect(() => {
    void refreshMedia();
    void invoke<SystemState>("get_system_state")
      .then((s) => {
        prevChargingRef.current = s.isCharging;
        setSystem(s);
      })
      .catch(() => {});
    void invoke<PrivacyState>("get_privacy_state").then(setPrivacy).catch(() => {});
    void invoke<AudioAppSession[]>("get_audio_sessions").then(setSessions).catch(() => {});
    void invoke<AudioOutputDevice[]>("get_audio_outputs").then(setAudioOutputs).catch(() => {});
    void invoke<ClipboardEntry[]>("get_clipboard_history").then(setClipboard).catch(() => {});

    const unlistenMedia = listen<MediaState>("media-updated", (ev) => {
      setMedia(ev.payload);
    });
    const unlistenSystem = listen<SystemState>("system-updated", (ev) => {
      const prev = prevChargingRef.current;
      prevChargingRef.current = ev.payload.isCharging;
      setSystem(ev.payload);
      if (prev === false && ev.payload.isCharging) {
        triggerChargePulse();
      }
    });
    const unlistenPrivacy = listen<PrivacyState>("privacy-updated", (ev) => {
      setPrivacy(ev.payload);
    });
    const unlistenSessions = listen<AudioAppSession[]>(
      "audio-sessions-updated",
      (ev) => setSessions(ev.payload)
    );
    const unlistenOutputs = listen<AudioOutputDevice[]>(
      "audio-outputs-updated",
      (ev) => setAudioOutputs(ev.payload)
    );
    const unlistenClipboard = listen<ClipboardEntry[]>(
      "clipboard-updated",
      (ev) => setClipboard(ev.payload)
    );
    const unlistenHud = listen<HudEvent>("hud-event", (ev) => {
      const isChargePlug =
        ev.payload.kind === "power" &&
        ev.payload.title.toLowerCase().includes("charg");
      if (isChargePlug) {
        triggerChargePulse();
        showBriefHud(ev.payload, 2100);
      } else {
        showBriefHud(ev.payload, 1550);
      }
    });
    const unlistenNotif = listen<ToastNotification>("toast-notification", (ev) => {
      const now = Date.now();
      const map = notifGroupsRef.current;
      const appKey = ev.payload.appName || "App";
      const prevGroup = map.get(appKey);
      const count =
        prevGroup && now - prevGroup.lastAt < 120_000 ? prevGroup.count + 1 : 1;
      map.set(appKey, { count, lastAt: now });
      const titlePrefix = count > 1 ? `${appKey} (${count})` : appKey;
      showBriefHud(
        {
          kind: "notification",
          title: `${titlePrefix}: ${ev.payload.title || ev.payload.body}`,
          detail: ev.payload.body,
          level: null,
        },
        2600
      );
    });
    const unlistenSettingsSync = listen<IslandSettings>("settings-sync", (ev) => {
      setSettings({
        ...DEFAULT_SETTINGS,
        ...ev.payload,
        dockEdge: "top",
        shaderId: resolvePresetId(ev.payload.shaderId),
      });
    });
    const unlistenShortcutsSync = listen<ShortcutItem[]>("shortcuts-sync", (ev) => {
      setShortcuts(ev.payload);
    });
    const unlistenPeak = listen<number>("audio-peak", (ev) => {
      const smoothed = audioPeakRef.current * 0.45 + ev.payload * 0.55;
      audioPeakRef.current = smoothed;
      const now = performance.now();
      if (now - lastUiPeakTimeRef.current >= 65 || smoothed < 0.01) {
        lastUiPeakTimeRef.current = now;
        setAudioPeak(smoothed < 0.005 ? 0 : smoothed);
      }
    });
    let lastUiBandsAt = 0;
    const unlistenBands = listen<[number, number, number, number]>(
      "audio-bands",
      (ev) => {
        audioBandsRef.current = ev.payload;
        const now = performance.now();
        const peakBand = Math.max(...ev.payload);
        if (now - lastUiBandsAt >= 65 || peakBand < 0.008) {
          lastUiBandsAt = now;
          setAudioBands(peakBand < 0.005 ? [0, 0, 0, 0] : ev.payload);
        }
      }
    );
    const unlistenBoundaryShake = listen<"left" | "right">(
      "boundary-shake",
      (ev) => {
        handleBoundaryHit(ev.payload);
      }
    );

    return () => {
      if (chargePulseTimerRef.current) {
        clearTimeout(chargePulseTimerRef.current);
        chargePulseTimerRef.current = null;
      }
      void unlistenMedia.then((f) => f());
      void unlistenSystem.then((f) => f());
      void unlistenPrivacy.then((f) => f());
      void unlistenSessions.then((f) => f());
      void unlistenOutputs.then((f) => f());
      void unlistenClipboard.then((f) => f());
      void unlistenHud.then((f) => f());
      void unlistenNotif.then((f) => f());
      void unlistenSettingsSync.then((f) => f());
      void unlistenShortcutsSync.then((f) => f());
      void unlistenPeak.then((f) => f());
      void unlistenBands.then((f) => f());
      void unlistenBoundaryShake.then((f) => f());
    };
  }, [refreshMedia, showBriefHud, handleBoundaryHit, triggerChargePulse]);

  useEffect(() => {
    if (!media.thumbnail) {
      setMediaAccentHex(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let bestScore = -1;
      let bestRgb: [number, number, number] = [96, 165, 250];
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const score = sat * 1.8 + (lum > 0.25 && lum < 0.85 ? 0.6 : 0);
        if (score > bestScore && lum > 0.18) {
          bestScore = score;
          bestRgb = [r, g, b];
        }
      }
      const hex = `#${bestRgb
        .map((v) => Math.min(255, Math.max(40, v)).toString(16).padStart(2, "0"))
        .join("")}`;
      setMediaAccentHex(hex);
    };
    img.src = media.thumbnail;
  }, [media.thumbnail]);

  const hasRunningTimer = timers.some((t) => t.running && !t.finished);
  useEffect(() => {
    if (!hasRunningTimer && !stopwatchRunning) return;
    let lastAt = performance.now();
    const intervalMs = stopwatchRunning ? 100 : 250;

    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.max(0, (now - lastAt) / 1000);
      lastAt = now;

      if (hasRunningTimer) {
        setTimers((prev) => {
          let changed = false;
          const next = prev.map((t) => {
            if (!t.running || t.finished) return t;
            changed = true;
            const rem = t.remainingSec - dt;
            if (rem <= 0) {
              return { ...t, remainingSec: 0, running: false, finished: true };
            }
            return { ...t, remainingSec: rem };
          });
          return changed ? next : prev;
        });
      }

      if (stopwatchRunning) {
        setStopwatchSec((s) => s + dt);
      }
    }, intervalMs);
    return () => clearInterval(id);
  }, [hasRunningTimer, stopwatchRunning]);

  useEffect(() => {
    const activeIds = new Set(timers.map((t) => t.id));
    for (const id of Array.from(chimedTimersRef.current)) {
      if (!activeIds.has(id)) chimedTimersRef.current.delete(id);
    }
    let triggered = false;
    let finishedPomodoroWork = false;
    for (const t of timers) {
      if (!t.finished) {
        chimedTimersRef.current.delete(t.id);
      } else if (!chimedTimersRef.current.has(t.id)) {
        chimedTimersRef.current.add(t.id);
        triggered = true;
        if (t.isPomodoro && t.pomodoroPhase === "work") {
          finishedPomodoroWork = true;
        }
      }
    }
    if (triggered) {
      playTimerChime();
      companionCelebrateRef.current();
      setExpanded(true);
      setActiveTab("timers");
      if (finishedPomodoroWork) {
        const breakSec = 5 * 60;
        setTimers((prev) => [
          {
            id: `${Date.now()}-pomo-break`,
            label: "Pomodoro Break",
            totalSec: breakSec,
            remainingSec: breakSec,
            running: true,
            finished: false,
            isPomodoro: true,
            pomodoroPhase: "break",
          },
          ...prev,
        ]);
      }
    }
  }, [timers]);

  const isHairlineIdle =
    !expanded &&
    !hudAlert &&
    !showQuickMenu &&
    settings.idleStyle === "hairline" &&
    settings.dockEdge === "top";
  const resolvedShaderId = resolvePresetId(settings.shaderId);
  const isGlassShader = resolvedShaderId === "glass";
  const isPitchBlack = resolvedShaderId === "pitch-black";
  const hasRunningAnyTimer = timers.some((t) => t.running);
  const shaderStaticPaused =
    isPitchBlack ||
    settings.shaderOpacity <= 0.01 ||
    (resolvedShaderId === "stealth-oled" && !isHovered && !expanded && !collapseExiting) ||
    (isHairlineIdle && !media.isPlaying && !expanded) ||
    (settings.idleShaderPowerSave !== false &&
      !expanded &&
      !collapseExiting &&
      !isHovered &&
      !media.isPlaying &&
      !hudAlert &&
      !showQuickMenu &&
      !hasRunningAnyTimer);
  shaderStaticRef.current = shaderStaticPaused;
  const shouldRenderExpanded = expanded || collapseExiting;

  useEffect(() => {
    const activeTimer = timers.find((t) => t.running) || timers[0];
    const timerProg =
      activeTimer && activeTimer.totalSec > 0
        ? 1 - activeTimer.remainingSec / activeTimer.totalSec
        : 0;
    const artGlowActive = Boolean(
      settings.albumArtBackdrop &&
        media.thumbnail &&
        !isPitchBlack &&
        !isGlassShader
    );
    const nextTargets = {
      expanded: expanded ? 1 : 0,
      hover: isHovered ? 1 : 0,
      timerProgress: timerProg,
      accentRgb: hexToRgbNorm(effectiveAccent),
      notchMode:
        settings.dockEdge === "top" &&
        (settings.shape === "notch" || settings.idleStyle === "hairline")
          ? 1
          : 0,
      alpha: artGlowActive ? (expanded ? 0.72 : 0.78) : 1.0,
      blend: settings.shaderOpacity,
    };
    targetsRef.current = nextTargets;
    if (shaderStaticPaused) {
      const u = uniformsRef.current;
      u.expanded = nextTargets.expanded;
      u.hover = nextTargets.hover;
      u.audio = 0;
      u.bands = [0, 0, 0, 0];
      u.timerProgress = nextTargets.timerProgress;
      u.accentRgb = nextTargets.accentRgb;
      u.notchMode = nextTargets.notchMode;
      u.alpha = nextTargets.alpha;
      u.blend = nextTargets.blend;
      setShaderRevision((r) => (r + 1) & 0x7fffffff);
    }
  }, [
    expanded,
    isHovered,
    timers,
    effectiveAccent,
    settings.shape,
    settings.idleStyle,
    settings.dockEdge,
    settings.shaderOpacity,
    settings.albumArtBackdrop,
    media.thumbnail,
    isPitchBlack,
    isGlassShader,
    shaderStaticPaused,
  ]);

  useEffect(() => {
    let raf = 0;
    let lastTick = 0;
    const tick = (now: number) => {
      if (shaderStaticRef.current) {
        return;
      }
      const u = uniformsRef.current;
      const t = targetsRef.current;
      const idle =
        t.expanded === 0 &&
        u.expanded < 0.01 &&
        t.hover === 0 &&
        u.hover < 0.01 &&
        audioPeakRef.current < 0.01 &&
        u.audio < 0.01;
      if (!idle || now - lastTick >= 90) {
        lastTick = now;
        u.expanded += (t.expanded - u.expanded) * 0.16;
        u.hover += (t.hover - u.hover) * 0.2;
        u.audio += (audioPeakRef.current - u.audio) * 0.28;
        const tb = audioBandsRef.current;
        for (let i = 0; i < 4; i++) {
          u.bands[i] += (tb[i] - u.bands[i]) * 0.34;
        }
        u.timerProgress = t.timerProgress;
        u.accentRgb = t.accentRgb;
        u.notchMode = t.notchMode;
        u.alpha = t.alpha;
        u.blend = t.blend;
      }
      raf = requestAnimationFrame(tick);
    };
    if (!shaderStaticPaused) {
      raf = requestAnimationFrame(tick);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [shaderStaticPaused]);

  const mergeFiles = useCallback((infos: DroppedFileInfo[]) => {
    setFiles((prev) => {
      const existing = new Set(prev.map((f) => f.path));
      const merged = [...prev];
      for (const info of infos) {
        if (!existing.has(info.path)) merged.unshift(info);
      }
      return merged;
    });
  }, []);

  const tabOrder = media.hasSession ? MEDIA_TAB_ORDER : IDLE_TAB_ORDER;

  useEffect(() => {
    setActiveTab((cur) => {
      if (media.hasSession && cur === "home") return "media";
      if (!media.hasSession && cur === "media") return "home";
      return cur;
    });
  }, [media.hasSession]);

  const runningTimer = timers.find((t) => t.running);
  const showCollapsedTime = settings.showCollapsedTime !== false;
  const showCollapsedMedia = settings.showCollapsedMedia !== false;
  const showCollapsedTimer = settings.showCollapsedTimer !== false;
  const showCollapsedPrivacy = settings.showCollapsedPrivacy !== false;
  const showCollapsedVisualizer = settings.showCollapsedVisualizer !== false;
  const showCollapsedFiles = settings.showCollapsedFiles !== false;
  const showCollapsedPet = settings.showCollapsedPet !== false;

  const hasCompactExtra =
    Boolean(hudAlert) ||
    (showCollapsedMedia && media.hasSession) ||
    (showCollapsedTimer && Boolean(runningTimer)) ||
    (showCollapsedFiles && files.length > 0) ||
    (showCollapsedPrivacy && (privacy.micActive || privacy.camActive));
  const visibleWeather = settings.showWeather ? weather : null;

  useEffect(() => {
    const syncScreen = () => {
      const avail =
        window.screen?.availWidth > 0 ? window.screen.availWidth : window.innerWidth;
      if (avail > 0) setScreenAvailW(avail);
    };
    syncScreen();
    window.addEventListener("resize", syncScreen);
    return () => window.removeEventListener("resize", syncScreen);
  }, [settings.monitorIndex]);

  const widthScale = Math.min(1.35, Math.max(0.7, settings.islandWidthScale || 0.8));
  const collapsedH = Math.min(42, Math.max(18, settings.collapsedThickness || 28));
  const hairlineH = 6;
  const expandedH = 184;

  const baseCollapsedW = showQuickMenu
    ? 236
    : hasCompactExtra
      ? 228
      : 154;
  const maxCollapsedW = Math.max(120, screenAvailW - 44);
  const collapsedPillWidth = Math.min(
    maxCollapsedW,
    isHairlineIdle ? 136 : Math.round(baseCollapsedW * widthScale)
  );

  const isTopNotch =
    settings.dockEdge === "top" &&
    (settings.shape === "notch" || settings.idleStyle === "hairline");
  const hasCompanion = settings.companionPet !== "none";
  const promenadeActive = hasCompanion && expanded;
  const compactPetActive =
    hasCompanion && showCollapsedPet && !expanded && !isHairlineIdle;

  const targetExpandedW = isTopNotch ? 548 : 540;
  const clampedExpandedW = Math.min(targetExpandedW, Math.max(420, screenAvailW - 56));
  const shellWidth = expanded ? clampedExpandedW : collapsedPillWidth;
  const shellHeight = expanded ? expandedH : isHairlineIdle ? hairlineH : collapsedH;
  const marginTop = isTopNotch ? 0 : 8;
  const notchEarSize =
    isTopNotch && SUPPORTS_CSS_SHAPE
      ? isHairlineIdle
        ? Math.min(3, Math.floor(hairlineH / 2))
        : Math.min(10, Math.floor(shellHeight * 0.42))
      : 0;
  const shellVisualWidth = isTopNotch ? shellWidth + notchEarSize * 2 : shellWidth;

  const defaultOutput =
    audioOutputs.find((d) => d.isDefault) ?? audioOutputs[0];
  const promenadeRef = useRef<HTMLDivElement | null>(null);
  const [promenadeWidth, setPromenadeWidth] = useState(140);

  useEffect(() => {
    const el = promenadeRef.current;
    if (!promenadeActive || !el) return;
    const sync = () => {
      const w = Math.round(el.clientWidth);
      if (w > 20) setPromenadeWidth(w);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [promenadeActive, privacy.camActive, privacy.micActive, defaultOutput?.id]);

  const companionStageWidth = promenadeActive ? promenadeWidth : 40;

  const companion = useCompanionBehavior({
    pet: settings.companionPet,
    stageWidth: companionStageWidth,
    roamingActive: promenadeActive,
    isPlaying: media.isPlaying,
    muted: system.muted || system.volume === 0,
    batteryPercent: system.batteryPercent,
    isCharging: system.isCharging,
    hasBluetooth: defaultOutput?.kind === "bluetooth",
  });
  companionStartleRef.current = companion.triggerStartle;
  companionCelebrateRef.current = companion.triggerCelebrate;
  companionWakeRef.current = companion.wakeUp;

  const prevExpandedRef = useRef(expanded);

  useEffect(() => {
    if (collapseExitTimerRef.current !== null) {
      clearTimeout(collapseExitTimerRef.current);
      collapseExitTimerRef.current = null;
    }
    if (expanded) {
      setCollapseExiting(false);
    } else if (prevExpandedRef.current) {
      setCollapseExiting(true);
      collapseExitTimerRef.current = window.setTimeout(() => {
        setCollapseExiting(false);
        collapseExitTimerRef.current = null;
      }, 135);
    }
    return () => {
      if (collapseExitTimerRef.current !== null) {
        clearTimeout(collapseExitTimerRef.current);
        collapseExitTimerRef.current = null;
      }
    };
  }, [expanded]);

  // Compact Dynamic OS Window Resizing
  useEffect(() => {
    if (shrinkWinTimerRef.current) {
      clearTimeout(shrinkWinTimerRef.current);
      shrinkWinTimerRef.current = null;
    }

    const justCollapsed = prevExpandedRef.current && !expanded;
    prevExpandedRef.current = expanded;

    if (expanded) {
      void invoke("set_window_layout", {
        width: shellWidth + 44,
        height: expandedH + 44,
        expanded: true,
      });
    } else {
      const isNotchAttached =
        settings.dockEdge === "top" &&
        (settings.shape === "notch" || settings.idleStyle === "hairline");
      const winW = isNotchAttached ? collapsedPillWidth + 44 : collapsedPillWidth + 36;
      const winH = isHairlineIdle
        ? hairlineH + 10
        : isNotchAttached
          ? collapsedH + 12
          : collapsedH + 18;
      if (hudAlert || !justCollapsed) {
        void invoke("set_window_layout", {
          width: winW,
          height: winH,
          expanded: false,
        });
      } else {
        shrinkWinTimerRef.current = window.setTimeout(() => {
          void invoke("set_window_layout", {
            width: winW,
            height: winH,
            expanded: false,
          });
        }, 230);
      }
    }

    return () => {
      if (shrinkWinTimerRef.current) clearTimeout(shrinkWinTimerRef.current);
    };
  }, [
    expanded,
    hudAlert,
    settings.shape,
    settings.idleStyle,
    settings.dockEdge,
    collapsedPillWidth,
    shellWidth,
    collapsedH,
    hairlineH,
    expandedH,
    isHairlineIdle,
  ]);

  useEffect(() => {
    const unlistenToggle = listen("toggle-island", () => {
      setExpanded((e) => !e);
    });
    const unlistenShape = listen("cycle-shape", () => {
      setSettings((s) => {
        const next: IslandSettings = {
          ...s,
          shape: s.shape === "pill" ? "notch" : "pill",
          idleStyle: s.shape === "pill" ? "notch" : "capsule",
        };
        void emit("settings-sync", next);
        return next;
      });
    });
    const unlistenTour = listen("start-tour", () => {
      setSettings((s) => ({ ...s, tourDone: false }));
      setTourRunId((k) => k + 1);
      setPinned(true);
      setExpanded(true);
    });
    const unlistenRestore = listen("restore-dismissed", () => {
      triggerStartupEnter();
      showBriefHud(
        {
          kind: "notification",
          title: "Island Restored",
          detail: "Swipe up to hide anytime",
          level: null,
        },
        1400,
        true
      );
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && expandedRef.current) {
        setPinned(false);
        setExpanded(false);
        return;
      }

      if (
        expandedRef.current &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "v"
      ) {
        const target =
          (e.target as HTMLElement | null) ??
          (document.activeElement as HTMLElement | null);
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }

        const allowText = activeTabRef.current === "files";
        e.preventDefault();
        void invoke<DroppedFileInfo[]>("paste_clipboard_to_shelf", {
          allowText,
        })
          .then((items) => {
            if (items.length > 0) {
              mergeFiles(items);
              setActiveTab("files");
              setPasteSignal({
                id: Date.now(),
                status: `Pasted ${items.length}`,
              });
            } else if (allowText) {
              setPasteSignal({
                id: Date.now(),
                status: "Empty",
              });
            }
          })
          .catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      void unlistenToggle.then((f) => f());
      void unlistenShape.then((f) => f());
      void unlistenTour.then((f) => f());
      void unlistenRestore.then((f) => f());
    };
  }, [mergeFiles, showBriefHud, triggerStartupEnter]);

  // Native Chromium HTML5 File Drag & Drop + Drag-Abandon Watchdog
  useEffect(() => {
    const hasFiles = (dt: DataTransfer | null) =>
      Boolean(dt && Array.from(dt.types).includes("Files"));

    const clearHeartbeat = () => {
      if (dragHeartbeatRef.current) {
        clearTimeout(dragHeartbeatRef.current);
        dragHeartbeatRef.current = null;
      }
    };

    const verifyDragStateAndMaybeCollapse = async () => {
      clearHeartbeat();
      dragCounterRef.current = 0;
      setIsDraggingOver(false);

      if (!expandedRef.current || pinnedRef.current) return;
      try {
        const [inside, lbutton] = await invoke<[boolean, boolean]>(
          "is_pointer_inside_island"
        );
        if (!inside) {
          setIsHovered(false);
          if (settingsRef.current.autoCollapseOnLeave || openedByDragRef.current) {
            openedByDragRef.current = false;
            setExpanded(false);
          }
        } else if (openedByDragRef.current && !lbutton) {
          openedByDragRef.current = false;
          setExpanded(false);
        }
      } catch {
        if (openedByDragRef.current) {
          openedByDragRef.current = false;
          setExpanded(false);
        }
      }
    };

    const scheduleDragHeartbeat = (delayMs = 220) => {
      clearHeartbeat();
      dragHeartbeatRef.current = window.setTimeout(() => {
        void verifyDragStateAndMaybeCollapse();
      }, delayMs);
    };

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingOver(true);
      if (!expandedRef.current) {
        openedByDragRef.current = true;
        const s = settingsRef.current;
        const baseW =
          s.shape === "notch" || s.idleStyle === "hairline" ? 548 : 540;
        void invoke("set_window_layout", {
          width: baseW + 44,
          height: 184 + 44,
          expanded: true,
        });
      }
      setExpanded(true);
      setActiveTab("files");
      scheduleDragHeartbeat(240);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      scheduleDragHeartbeat(220);
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      if (e.relatedTarget === null) {
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        scheduleDragHeartbeat(140);
        return;
      }
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDraggingOver(false);
        scheduleDragHeartbeat(160);
      }
    };

    const onDrop = async (e: DragEvent) => {
      clearHeartbeat();
      openedByDragRef.current = false;
      if (!e.dataTransfer?.files?.length) {
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        return;
      }
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingOver(false);

      const dropped = Array.from(e.dataTransfer.files);
      const stashed: DroppedFileInfo[] = [];

      for (const file of dropped) {
        if (file.size > 200 * 1024 * 1024) continue;
        try {
          const buf = await file.arrayBuffer();
          const info = await invoke<DroppedFileInfo>(
            "stash_dropped_file",
            new Uint8Array(buf),
            {
              headers: { "x-file-name": encodeURIComponent(file.name) },
            }
          );
          stashed.push(info);
        } catch {
          // ignore
        }
      }

      if (stashed.length > 0) {
        companionCelebrateRef.current();
        mergeFiles(stashed);
        setExpanded(true);
        setActiveTab("files");

        if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = window.setTimeout(async () => {
          if (!settingsRef.current.autoCollapseOnLeave || pinnedRef.current) return;
          try {
            const [inside] = await invoke<[boolean, boolean]>(
              "is_pointer_inside_island"
            );
            if (!inside) {
              setIsHovered(false);
              setExpanded(false);
            }
          } catch {
            if (!isHoveredRef.current) setExpanded(false);
          }
        }, 1250);
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      clearHeartbeat();
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [mergeFiles]);

  const handleMouseEnter = () => {
    setIsHovered(true);
    companionWakeRef.current();
    openedByDragRef.current = false;
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (!expanded && settings.hoverToExpand && !showQuickMenu) {
      hoverTimerRef.current = window.setTimeout(() => {
        setExpanded(true);
      }, 170);
    }
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!expanded && showQuickMenu) {
      if (quickMenuTimerRef.current) clearTimeout(quickMenuTimerRef.current);
      quickMenuTimerRef.current = window.setTimeout(() => {
        setShowQuickMenu(false);
      }, 420);
    }
    if (expanded && settings.autoCollapseOnLeave && !pinned && !isDraggingOver) {
      leaveTimerRef.current = window.setTimeout(async () => {
        if (pinnedRef.current) return;
        try {
          const [inside] = await invoke<[boolean, boolean]>(
            "is_pointer_inside_island"
          );
          if (inside && isHoveredRef.current) return;
        } catch {
          // ignore
        }
        if (!isHoveredRef.current) {
          setExpanded(false);
        }
      }, 320);
    }
  };

  // Multi-Tab Wheel & 2-Finger Touchpad Swiping
  const handleExpandedWheel = (e: React.WheelEvent) => {
    if (!settings.wheelTabSwitch || !settings.tourDone) return;
    const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(dominant) < 12) return;
    const now = performance.now();
    if (now < wheelCooldownRef.current) return;
    wheelCooldownRef.current = now + 230;
    const dir = dominant > 0 ? 1 : -1;
    setActiveTab((cur) => {
      const idx = tabOrder.indexOf(cur);
      const baseIdx = idx === -1 ? 0 : idx;
      const next = (baseIdx + dir + tabOrder.length) % tabOrder.length;
      return tabOrder[next];
    });
  };

  const handleCollapsedWheel = (e: React.WheelEvent) => {
    if (!settings.collapsedQuickControls) return;
    const delta = e.deltaY < 0 ? 4 : -4;
    const cur = Math.round(system.volume);
    const next = Math.min(100, Math.max(0, Math.round(system.volume + delta)));
    if (delta < 0 && (cur <= 0 || next === 0)) {
      handleBoundaryHit("left");
    } else if (delta > 0 && (cur >= 100 || next === 100)) {
      handleBoundaryHit("right");
    }
    setSystem((s) => ({ ...s, volume: next, muted: false }));
    void invoke("set_volume", { level: next });
    showBriefHud(
      {
        kind: "volume",
        title: `Volume ${next}%`,
        detail: "Scroll",
        level: next,
      },
      900
    );
  };

  const activeShaderCode = useMemo(() => {
    if (resolvedShaderId === "custom") {
      return settings.customShaderCode || CUSTOM_SHADER_TEMPLATE;
    }
    return (
      SHADER_PRESETS.find((p) => p.id === resolvedShaderId)?.code ??
      SHADER_PRESETS[0].code
    );
  }, [resolvedShaderId, settings.customShaderCode]);

  const shellBgColor =
    isPitchBlack || settings.highContrast
      ? "#000000"
      : isGlassShader
        ? webglUnavailable
          ? "rgba(12, 15, 22, 0.34)"
          : "rgba(9, 10, 15, 0.01)"
        : "#08090d";
  const veilOpacity = isGlassShader ? 0.13 : 0;

  const tabs: { id: TabId; label: string; icon: React.ReactNode; badge?: number }[] = [
    media.hasSession
      ? { id: "media", label: "Media", icon: <Music className="w-3.5 h-3.5" /> }
      : { id: "home", label: "Overview", icon: <Clock className="w-3.5 h-3.5" /> },
    {
      id: "timers",
      label: "Timer",
      icon: <Timer className="w-3.5 h-3.5" />,
      badge: timers.filter((t) => t.running).length || undefined,
    },
    {
      id: "sliders",
      label: "System",
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
    },
    {
      id: "files",
      label: "Drop",
      icon: <Inbox className="w-3.5 h-3.5" />,
      badge: files.length || undefined,
    },
    { id: "widgets", label: "Apps", icon: <LayoutGrid className="w-3.5 h-3.5" /> },
  ];

  const activeFont = useMemo(
    () => getFontPreset(settings.fontFamily),
    [settings.fontFamily]
  );
  const islandFontVars = useMemo(
    () =>
      activeFont.id === "default"
        ? { fontFamily: activeFont.cssFamily }
        : ({
            fontFamily: activeFont.cssFamily,
            "--font-island-num": activeFont.cssFamily,
          } as React.CSSProperties),
    [activeFont]
  );

  const miniBars = [0, 1, 2, 3].map((i) => {
    const bandEnergy = Math.max(audioPeak * 0.85, audioBands[i] * 1.55);
    const shape = [0.76, 1.0, 0.92, 0.72][i];
    const scale = media.isPlaying
      ? Math.max(0.24, Math.min(1, bandEnergy * shape + 0.2))
      : 0.2;
    return { scale, key: i };
  });

  const notchBottomRadius = expanded
    ? 22
    : isHairlineIdle
      ? Math.max(2, hairlineH - notchEarSize)
      : Math.min(13, Math.max(4, shellHeight - notchEarSize));
  const shellBorderRadius = isTopNotch
    ? `0 0 ${notchBottomRadius}px ${notchBottomRadius}px`
    : expanded
      ? "22px"
      : "13px";
  const notchTotalBottomInset = notchEarSize + notchBottomRadius;
  const notchClipStyle: React.CSSProperties | undefined =
    isTopNotch && SUPPORTS_CSS_SHAPE
      ? {
          clipPath: `shape(from 0 0, line to 100% 0, arc to calc(100% - ${notchEarSize}px) ${notchEarSize}px of ${notchEarSize}px ccw, line to calc(100% - ${notchEarSize}px) calc(100% - ${notchBottomRadius}px), arc to calc(100% - ${notchTotalBottomInset}px) 100% of ${notchBottomRadius}px cw, line to ${notchTotalBottomInset}px 100%, arc to ${notchEarSize}px calc(100% - ${notchBottomRadius}px) of ${notchBottomRadius}px cw, line to ${notchEarSize}px ${notchEarSize}px, arc to 0 0 of ${notchEarSize}px ccw, close)`,
        }
      : undefined;
  const notchWrapperFilter = isTopNotch
    ? isHairlineIdle
      ? "drop-shadow(0 1px 3px rgba(0, 0, 0, 0.42))"
      : expanded
        ? `drop-shadow(0 6px 14px rgba(0, 0, 0, ${isGlassShader ? 0.38 : 0.56}))`
        : `drop-shadow(0 2px 5px rgba(0, 0, 0, ${isGlassShader ? 0.32 : 0.46}))`
    : undefined;

  useEffect(() => {
    if (!expanded) {
      setShowOutputPicker(false);
    } else {
      setShowQuickMenu(false);
    }
  }, [expanded]);

  const finishTour = () => {
    setPinned(false);
    setSettings((prev) => {
      const next = { ...prev, tourDone: true };
      void emit("settings-sync", next);
      return next;
    });
  };

  return (
    <div
      className={`w-full h-full flex justify-center items-start bg-transparent pointer-events-none ${
        settings.highContrast ? "high-contrast" : ""
      }`}
    >
      <div
        className={`relative flex items-start justify-center pointer-events-none ${
          startupPhase === "pre"
            ? "island-startup-pre"
            : startupPhase === "entering"
              ? isTopNotch
                ? "island-startup-notch"
                : "island-startup-capsule"
              : ""
        }`}
      >
        <div
          className={`relative flex items-start justify-center pointer-events-none ${
            islandShakeClass || (chargePulseActive ? "charge-island-bump" : "")
          }`}
          style={{ filter: notchWrapperFilter }}
        >
        <div
          className={`island-shell relative overflow-hidden pointer-events-none text-white ${
            settings.highContrast && !isTopNotch ? "ring-1 ring-white/40" : ""
          }`}
          style={{
            width: `${shellVisualWidth}px`,
            height: `${shellHeight}px`,
            marginTop: `${marginTop}px`,
            paddingLeft: `${notchEarSize}px`,
            paddingRight: `${notchEarSize}px`,
            borderRadius: isTopNotch ? undefined : shellBorderRadius,
            backgroundColor: shellBgColor,
            backgroundClip: "padding-box",
            ...islandFontVars,
            textShadow: isGlassShader
              ? "0 1px 3px rgba(0, 0, 0, 0.88)"
              : undefined,
            boxShadow: isTopNotch
              ? "none"
              : isHairlineIdle
                ? "0 2px 6px -2px rgba(0, 0, 0, 0.45)"
                : expanded
                  ? `0 8px 18px -6px rgba(0, 0, 0, ${
                      isGlassShader ? 0.40 : 0.62
                    }), 0 0 12px -6px ${effectiveAccent}30`
                  : `0 2px 7px -2px rgba(0, 0, 0, ${
                      isGlassShader ? 0.32 : 0.48
                    })`,
            ...notchClipStyle,
          }}
        >
          {settings.albumArtBackdrop && media.thumbnail && !isPitchBlack && (
            <img
              src={media.thumbnail}
              alt=""
              className="absolute inset-0 w-full h-full object-cover blur-2xl saturate-150 scale-125 pointer-events-none transition-opacity duration-500"
              style={{ opacity: expanded ? 0.34 : 0.24 }}
              draggable={false}
            />
          )}

          <ShaderCanvas
            fragmentCode={activeShaderCode}
            uniformsRef={uniformsRef}
            onCompileError={setShaderError}
            onContextUnavailable={() => setWebglUnavailable(true)}
            paused={shaderStaticPaused}
            staticRevision={shaderRevision}
          />

          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: veilOpacity,
              background:
                "linear-gradient(180deg, rgba(10,12,18,0.22) 0%, rgba(8,9,14,0.48) 100%)",
            }}
          />

          {startupPhase === "entering" && (
            <div
              key={`sheen-${startupKey}`}
              className="island-startup-sheen absolute inset-0 pointer-events-none z-20"
              style={{
                background: `linear-gradient(105deg, transparent 22%, ${effectiveAccent}38 46%, rgba(255, 255, 255, 0.22) 52%, ${effectiveAccent}24 58%, transparent 78%)`,
              }}
            />
          )}

          {chargePulseActive && (
            <React.Fragment key={chargePulseKey}>
              <div
                className="charge-surge-sweep absolute inset-0 pointer-events-none z-20"
                style={{
                  background:
                    "linear-gradient(90deg, transparent 0%, rgba(52, 211, 153, 0.24) 40%, rgba(167, 243, 208, 0.38) 50%, rgba(52, 211, 153, 0.24) 60%, transparent 100%)",
                }}
              />
              {/* Dual counter-pulsing emerald grain layers (pre-rasterized SVG noise tiles, compositor-only) */}
              <div
                className="charge-grain-a absolute inset-[-6px] pointer-events-none z-20 mix-blend-screen"
                style={{
                  backgroundImage: CHARGE_GRAIN_A,
                  backgroundRepeat: "repeat",
                  backgroundSize: "96px 96px",
                }}
              />
              <div
                className="charge-grain-b absolute inset-[-6px] pointer-events-none z-20 mix-blend-screen"
                style={{
                  backgroundImage: CHARGE_GRAIN_B,
                  backgroundRepeat: "repeat",
                  backgroundSize: "96px 96px",
                  backgroundPosition: "28px 14px",
                }}
              />
              <div
                className={`charge-rim-pulse absolute inset-0 pointer-events-none z-20 ${
                  isTopNotch ? "" : "rounded-[inherit] border-[1.5px] border-emerald-400/85"
                }`}
                style={
                  isTopNotch
                    ? {
                        background:
                          "radial-gradient(ellipse 96% 85% at 50% 100%, rgba(52, 211, 153, 0.28) 0%, rgba(52, 211, 153, 0.08) 58%, transparent 82%)",
                        boxShadow: "inset 0 -1.5px 0 rgba(52, 211, 153, 0.85)",
                      }
                    : undefined
                }
              />
            </React.Fragment>
          )}

          {/* Interactive center notch/pill hit box (excludes side cutout zones) */}
          <div
            ref={islandShellRef}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onWheel={expanded ? handleExpandedWheel : handleCollapsedWheel}
            onContextMenu={(e) => {
              if (!expanded) {
                e.preventDefault();
                if (hoverTimerRef.current) {
                  clearTimeout(hoverTimerRef.current);
                  hoverTimerRef.current = null;
                }
                if (quickMenuTimerRef.current) clearTimeout(quickMenuTimerRef.current);
                setShowQuickMenu((v) => !v);
              }
            }}
            onPointerDown={(e) => {
              if (!expanded && e.button === 0) {
                dragDismissRef.current = { startY: e.clientY, triggered: false };
              }
            }}
            onPointerMove={(e) => {
              const d = dragDismissRef.current;
              if (!d || expanded || d.triggered) return;
              if (e.clientY - d.startY < -18) {
                d.triggered = true;
                setShowQuickMenu(false);
                void invoke("set_island_dismissed", { dismissed: true });
              }
            }}
            onPointerUp={() => {
              setTimeout(() => {
                dragDismissRef.current = null;
              }, 60);
            }}
            onClick={() => {
              if (dragDismissRef.current?.triggered) return;
              if (!expanded) {
                if (showQuickMenu) return;
                if (settings.doubleTapToExpand) {
                  if (media.hasSession) {
                    void invoke("media_control", { action: "toggle", seekSec: null });
                  }
                } else {
                  setExpanded(true);
                }
              }
            }}
            onDoubleClick={() => {
              if (!expanded && settings.doubleTapToExpand) {
                setExpanded(true);
              }
            }}
            className={`relative w-full h-full pointer-events-auto ${
              startupPhase === "entering" ? "island-startup-inner" : ""
            }`}
          >
            <DarkTooltipOverlay
              containerRef={islandShellRef}
              active={expanded && !collapseExiting}
            />

          {/* Hairline Top-Notch Strip with Playback Green Status Dot */}
          {!expanded && isHairlineIdle && (
            <div className="relative z-10 w-full h-full px-3 flex items-center justify-center gap-1.5 cursor-pointer">
              {privacy.camActive && (
                <span
                  className="w-1 h-1 rounded-full bg-emerald-400 shadow-[0_0_5px_#34d399]"
                  aria-label={`Camera active (${privacy.camApp})`}
                />
              )}
              <span
                className="w-1 h-1 rounded-full transition-all duration-300"
                style={{
                  backgroundColor: media.isPlaying
                    ? "#22c55e"
                    : "rgba(255, 255, 255, 0.16)",
                  boxShadow: media.isPlaying
                    ? "0 0 6px 1px rgba(34, 197, 94, 0.9)"
                    : "none",
                }}
                aria-label={media.isPlaying ? `Playing: ${media.title}` : "Nothing playing"}
              />
              {privacy.micActive && (
                <span
                  className="w-1 h-1 rounded-full bg-amber-400 shadow-[0_0_5px_#fbbf24]"
                  aria-label={`Microphone active (${privacy.micApp})`}
                />
              )}
            </div>
          )}

          {/* Collapsed Normal Pill / Notch */}
          {!expanded && !isHairlineIdle && (
            <div className="relative z-10 w-full h-full px-2.5 flex items-center justify-between gap-2 cursor-pointer collapsed-pill-enter">
              {showQuickMenu ? (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-between w-full gap-1"
                >
                  <button
                    onClick={() => {
                      void invoke("media_control", { action: "toggle", seekSec: null });
                      setShowQuickMenu(false);
                    }}
                    className="h-5 px-2 rounded-full bg-white/10 hover:bg-white/20 flex items-center gap-1 text-[10px] text-white cursor-pointer"
                    aria-label="Play / Pause"
                  >
                    {media.isPlaying ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
                  </button>
                  <button
                    onClick={() => {
                      void invoke("toggle_mute");
                      setShowQuickMenu(false);
                    }}
                    className="h-5 px-2 rounded-full bg-white/10 hover:bg-white/20 flex items-center gap-1 text-[10px] text-white cursor-pointer"
                    aria-label="Mute / Unmute"
                  >
                    {system.muted ? <VolumeX className="w-2.5 h-2.5 text-rose-400" /> : <Volume2 className="w-2.5 h-2.5" />}
                  </button>
                  <button
                    onClick={() => {
                      updateSettingsPartial({ dndEnabled: !settings.dndEnabled });
                      setShowQuickMenu(false);
                    }}
                    className={`h-5 px-2 rounded-full flex items-center gap-1 text-[10px] cursor-pointer ${
                      settings.dndEnabled
                        ? "bg-violet-500/30 text-violet-200"
                        : "bg-white/10 hover:bg-white/20 text-white"
                    }`}
                    aria-label="Toggle Do Not Disturb"
                  >
                    <BellOff className="w-2.5 h-2.5" />
                  </button>
                  <button
                    onClick={() => {
                      setShowQuickMenu(false);
                      setExpanded(true);
                    }}
                    className="h-5 px-2 rounded-full bg-white/10 hover:bg-white/20 flex items-center text-[10px] text-white cursor-pointer"
                    aria-label="Expand Island"
                  >
                    <Maximize2 className="w-2.5 h-2.5" />
                  </button>
                  <button
                    onClick={() => {
                      setShowQuickMenu(false);
                      void invoke("open_settings_window", { section: null });
                    }}
                    className="h-5 px-2 rounded-full bg-white/10 hover:bg-white/20 flex items-center text-[10px] text-white cursor-pointer"
                    aria-label="Settings"
                  >
                    <Settings className="w-2.5 h-2.5" />
                  </button>
                </div>
              ) : hudAlert ? (() => {
                const isChargingHud =
                  hudAlert.kind === "power" &&
                  hudAlert.title.toLowerCase().includes("charg");
                return (
                <div className="flex items-center justify-between w-full gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {hudAlert.kind === "volume" ? (
                      hudAlert.level === 0 ? (
                        <VolumeX className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 shrink-0" style={{ color: effectiveAccent }} />
                      )
                    ) : hudAlert.kind === "brightness" ? (
                      <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    ) : isChargingHud ? (
                      <span className="relative flex items-center justify-center w-4 h-4 shrink-0">
                        <span
                          key={chargePulseKey}
                          className="charge-ring-burst absolute inset-0 rounded-full border border-emerald-400/85 bg-emerald-400/20 pointer-events-none"
                        />
                        <BatteryCharging className="w-3.5 h-3.5 text-emerald-300 charge-icon-pop relative z-10" />
                      </span>
                    ) : hudAlert.kind === "power" ? (
                      <BatteryCharging className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    ) : hudAlert.kind === "capslock" ? (
                      <Keyboard className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    ) : (
                      <Bell className="w-3.5 h-3.5 shrink-0" style={{ color: effectiveAccent }} />
                    )}
                    <span
                      className={`text-[11px] font-medium truncate ${
                        isChargingHud ? "text-emerald-50" : "text-white"
                      }`}
                    >
                      {hudAlert.title}
                    </span>
                  </div>
                  {hudAlert.kind === "power" ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isChargingHud && hudAlert.level !== null && (
                        <div className="w-9 h-1.5 rounded-full bg-emerald-950/90 border border-emerald-400/30 overflow-hidden">
                          <div
                            className="w-full h-full rounded-full origin-left bg-emerald-400"
                            style={{
                              transform: `scaleX(${Math.min(1, Math.max(0.08, hudAlert.level / 100)).toFixed(3)})`,
                            }}
                          />
                        </div>
                      )}
                      <span
                        className={`text-[11px] font-mono-num font-semibold ${
                          isChargingHud ? "text-emerald-300" : "text-amber-300"
                        }`}
                      >
                        {hudAlert.detail ||
                          (hudAlert.level !== null
                            ? `${Math.round(hudAlert.level)}%`
                            : "AC")}
                      </span>
                    </div>
                  ) : (
                    hudAlert.level !== null && (
                      <div className="w-14 h-1.5 rounded-full bg-white/15 overflow-hidden shrink-0">
                        <div
                          className="w-full h-full rounded-full origin-left transition-transform duration-100"
                          style={{
                            transform: `scaleX(${Math.min(1, Math.max(0, hudAlert.level / 100)).toFixed(4)})`,
                            backgroundColor: effectiveAccent,
                          }}
                        />
                      </div>
                    )
                  )}
                </div>
                );
              })() : (() => {
                const collapsedShowMedia = showCollapsedMedia && media.hasSession;
                const collapsedShowPrivacy =
                  showCollapsedPrivacy && (privacy.camActive || privacy.micActive);
                const collapsedShowTimer = showCollapsedTimer && Boolean(runningTimer);
                const collapsedShowFiles = showCollapsedFiles && files.length > 0;
                const collapsedShowRightBadges =
                  collapsedShowMedia ||
                  collapsedShowPrivacy ||
                  collapsedShowTimer ||
                  collapsedShowFiles;
                const hasLeftVisual =
                  (compactPetActive && !collapsedShowMedia) || collapsedShowMedia;
                const collapsedEmpty =
                  !collapsedShowMedia &&
                  !showCollapsedTime &&
                  !collapsedShowRightBadges &&
                  !compactPetActive;

                return (
                  <div
                    className={`flex items-center w-full gap-2 ${
                      collapsedShowRightBadges ? "justify-between" : "justify-center"
                    }`}
                  >
                    {(hasLeftVisual || showCollapsedTime || collapsedEmpty) && (
                      <div className="flex items-center gap-1.5 min-w-0">
                        {compactPetActive && !collapsedShowMedia ? (
                          <CompanionPet
                            pet={settings.companionPet}
                            compact
                            sizePx={Math.min(26, Math.max(15, collapsedH - 4))}
                            mood={companion.mood}
                            facing={companion.facing}
                            isBlinking={companion.isBlinking}
                            isWalking={false}
                            hasBluetooth={companion.hasBluetooth}
                            isCharging={companion.isCharging}
                            batteryLow={companion.batteryLow}
                            accentHex={effectiveAccent}
                            onClick={(e) => {
                              e.stopPropagation();
                              companion.triggerPet();
                            }}
                          />
                        ) : collapsedShowMedia && media.thumbnail ? (
                          <img
                            src={media.thumbnail}
                            alt=""
                            onClick={(e) => {
                              if (!settings.collapsedQuickControls) return;
                              e.stopPropagation();
                              void invoke("media_control", { action: "toggle", seekSec: null });
                            }}
                            className="w-4 h-4 rounded-full object-cover ring-1 ring-white/20 shrink-0 cursor-pointer"
                            aria-label={
                              settings.collapsedQuickControls
                                ? "Click to Play/Pause"
                                : undefined
                            }
                            draggable={false}
                          />
                        ) : collapsedShowMedia ? (
                          <div
                            onClick={(e) => {
                              if (!settings.collapsedQuickControls) return;
                              e.stopPropagation();
                              void invoke("media_control", { action: "toggle", seekSec: null });
                            }}
                            className="w-4 h-4 rounded-full bg-white/8 flex items-center justify-center shrink-0 cursor-pointer"
                            style={{ color: effectiveAccent }}
                          >
                            <Disc3
                              className="w-3 h-3 animate-spin"
                              style={{
                                animationDuration: "4s",
                                animationPlayState: media.isPlaying ? "running" : "paused",
                              }}
                            />
                          </div>
                        ) : null}

                        {collapsedShowMedia ? (
                          <span className="text-[11px] font-medium text-white/92 truncate">
                            {media.title || "Playing"}
                          </span>
                        ) : showCollapsedTime ? (
                          <span className="text-[11px] font-medium tabular-nums text-white/92 truncate">
                            {clockText}
                          </span>
                        ) : collapsedEmpty ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full opacity-65"
                            style={{ backgroundColor: effectiveAccent }}
                          />
                        ) : null}
                      </div>
                    )}

                    {collapsedShowRightBadges && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {compactPetActive && collapsedShowMedia && (
                          <CompanionPet
                            pet={settings.companionPet}
                            compact
                            sizePx={Math.min(26, Math.max(15, collapsedH - 4))}
                            mood={companion.mood}
                            facing={companion.facing}
                            isBlinking={companion.isBlinking}
                            isWalking={false}
                            hasBluetooth={companion.hasBluetooth}
                            isCharging={companion.isCharging}
                            batteryLow={companion.batteryLow}
                            accentHex={effectiveAccent}
                            onClick={(e) => {
                              e.stopPropagation();
                              companion.triggerPet();
                            }}
                          />
                        )}
                        {showCollapsedPrivacy && privacy.camActive && (
                          <span
                            className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]"
                            data-tip={`Camera: ${privacy.camApp || "Active"}`}
                            aria-label={`Camera active (${privacy.camApp})`}
                          />
                        )}
                        {showCollapsedPrivacy && privacy.micActive && (
                          <span
                            className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_6px_#fbbf24]"
                            data-tip={`Mic: ${privacy.micApp || "Active"}`}
                            aria-label={`Microphone active (${privacy.micApp})`}
                          />
                        )}
                        {showCollapsedTimer && runningTimer && (
                          <span
                            className="text-[10px] font-mono-num font-semibold px-1.5 py-0.5 rounded-full bg-white/10"
                            style={{ color: effectiveAccent }}
                          >
                            {formatCompactTimer(runningTimer.remainingSec)}
                          </span>
                        )}
                        {showCollapsedFiles && files.length > 0 && (
                          <span className="text-[9.5px] font-mono-num px-1.5 py-0.5 rounded-full bg-white/10 text-white/80">
                            {files.length}F
                          </span>
                        )}

                        {collapsedShowMedia &&
                          (showCollapsedVisualizer && media.isPlaying ? (
                            <div className="flex items-end gap-[2px] h-3">
                              {miniBars.map((b) => (
                                <span
                                  key={b.key}
                                  className="w-[2px] h-3 rounded-full origin-bottom transition-transform duration-75"
                                  style={{
                                    transform: `scaleY(${b.scale.toFixed(3)})`,
                                    backgroundColor: effectiveAccent,
                                  }}
                                />
                              ))}
                            </div>
                          ) : (
                            <Pause className="w-2.5 h-2.5 text-white/45 shrink-0" />
                          ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Expanded Panel */}
          {shouldRenderExpanded && (
            <div
              className={
                expanded
                  ? "relative z-10 w-full h-full p-2 flex flex-col gap-1.5 island-content-enter"
                  : "absolute inset-x-0 top-0 h-[184px] z-10 p-2 flex flex-col gap-1.5 opacity-0 -translate-y-1 scale-[0.985] transition-all duration-120 pointer-events-none"
              }
            >
              {!settings.tourDone ? (
                <OnboardingTour
                  key={tourRunId}
                  accentHex={effectiveAccent}
                  onFinish={finishTour}
                />
              ) : (
                <>
                  <div className="flex items-center justify-between gap-1 shrink-0">
                    {(() => {
                      const currentTab =
                        tabs.find((t) => t.id === activeTab) ?? tabs[0];
                      const stepTab = (dir: -1 | 1) => {
                        setShowOutputPicker(false);
                        setActiveTab((cur) => {
                          const idx = tabOrder.indexOf(cur);
                          const baseIdx = idx === -1 ? 0 : idx;
                          return tabOrder[
                            (baseIdx + dir + tabOrder.length) % tabOrder.length
                          ];
                        });
                      };
                      return (
                        <div className="flex items-center gap-1 bg-white/[0.06] p-0.5 rounded-full shrink-0">
                          <button
                            onClick={() => stepTab(-1)}
                            className="w-6 h-6 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition cursor-pointer"
                            data-tip="Previous section"
                            aria-label="Previous section"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <div className="flex items-center gap-1.5 px-1.5 text-[11px] font-semibold text-white">
                            <span style={{ color: effectiveAccent }}>
                              {currentTab.icon}
                            </span>
                            <span>{currentTab.label}</span>
                            {currentTab.badge ? (
                              <span
                                className="text-[8.5px] font-mono-num px-1 rounded-full leading-tight"
                                style={{
                                  backgroundColor: `${effectiveAccent}28`,
                                  color: effectiveAccent,
                                }}
                              >
                                {currentTab.badge}
                              </span>
                            ) : null}
                          </div>
                          <button
                            onClick={() => stepTab(1)}
                            className="w-6 h-6 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition cursor-pointer"
                            data-tip="Next section"
                            aria-label="Next section"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })()}

                    {promenadeActive && (
                      <div
                        ref={promenadeRef}
                        className="flex-1 min-w-[44px] h-7 relative pointer-events-none mx-1 overflow-visible"
                      >
                        <div
                          className="absolute bottom-0 pointer-events-auto"
                          style={{
                            left: 0,
                            transform: `translate3d(${Math.round(companion.x)}px, 0, 0)`,
                          }}
                        >
                          <CompanionPet
                            pet={settings.companionPet}
                            sizePx={27}
                            mood={companion.mood}
                            facing={companion.facing}
                            isBlinking={companion.isBlinking}
                            isWalking={companion.isWalking}
                            hasBluetooth={companion.hasBluetooth}
                            isCharging={companion.isCharging}
                            batteryLow={companion.batteryLow}
                            accentHex={effectiveAccent}
                            showGroundShadow
                            onClick={(e) => {
                              e.stopPropagation();
                              companion.triggerPet();
                            }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-1 shrink-0">
                      {(privacy.camActive || privacy.micActive) && (
                        <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white/8 text-[9px]">
                          {privacy.camActive && (
                            <span
                              className="inline-flex items-center"
                              data-tip={`Camera: ${privacy.camApp || "Active"}`}
                              aria-label={`Camera: ${privacy.camApp || "Active"}`}
                            >
                              <Video className="w-2.5 h-2.5 text-emerald-400" />
                            </span>
                          )}
                          {privacy.micActive && (
                            <span
                              className="inline-flex items-center"
                              data-tip={`Mic: ${privacy.micApp || "Active"}`}
                              aria-label={`Mic: ${privacy.micApp || "Active"}`}
                            >
                              <Mic className="w-2.5 h-2.5 text-amber-400" />
                            </span>
                          )}
                        </div>
                      )}
                      {defaultOutput && (
                        <button
                          onClick={() => setShowOutputPicker((v) => !v)}
                          className={`h-6 rounded-full flex items-center gap-1 px-2 cursor-pointer transition ${
                            showOutputPicker
                              ? "bg-white/20 text-white"
                              : "bg-white/8 hover:bg-white/15 text-white/85"
                          }`}
                          data-tip={
                            defaultOutput.batteryPercent !== null
                              ? `${defaultOutput.name} (${defaultOutput.batteryPercent}%)`
                              : defaultOutput.fullName
                          }
                          aria-label={
                            defaultOutput.batteryPercent !== null
                              ? `${defaultOutput.name} (${defaultOutput.batteryPercent}%)`
                              : defaultOutput.fullName
                          }
                        >
                          <span
                            className={
                              defaultOutput.kind === "bluetooth"
                                ? "text-emerald-400"
                                : "text-white/80"
                            }
                          >
                            <OutputDeviceIcon
                              kind={defaultOutput.kind}
                              className="w-3 h-3"
                            />
                          </span>
                          {defaultOutput.batteryPercent !== null && (
                            <span className="text-[9.5px] font-mono-num text-emerald-300 font-medium">
                              {defaultOutput.batteryPercent}%
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        onClick={() =>
                          updateSettingsPartial({ dndEnabled: !settings.dndEnabled })
                        }
                        className={`w-6 h-6 rounded-full flex items-center justify-center transition cursor-pointer ${
                          settings.dndEnabled
                            ? "bg-violet-500/25 text-violet-300"
                            : "bg-white/6 text-white/55 hover:text-white hover:bg-white/12"
                        }`}
                        data-tip={
                          settings.dndEnabled
                            ? "Do Not Disturb On"
                            : "Do Not Disturb"
                        }
                        aria-label={
                          settings.dndEnabled
                            ? "Do Not Disturb On (Click to allow popups)"
                            : "Enable Do Not Disturb"
                        }
                      >
                        <BellOff className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() =>
                          void invoke("open_settings_window", { section: null })
                        }
                        className="w-6 h-6 rounded-full bg-white/6 hover:bg-white/14 flex items-center justify-center text-white/65 hover:text-white cursor-pointer transition"
                        data-tip="Settings"
                        aria-label="Open Obsidian Island Settings window"
                      >
                        <Settings className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => setPinned((p) => !p)}
                        className={`w-6 h-6 rounded-full flex items-center justify-center transition cursor-pointer ${
                          pinned
                            ? "bg-white/18 text-white"
                            : "bg-white/6 text-white/55 hover:text-white hover:bg-white/12"
                        }`}
                        data-tip={pinned ? "Unpin island" : "Keep island open"}
                        aria-label={pinned ? "Unpin island" : "Keep island open"}
                      >
                        {pinned ? (
                          <Pin className="w-3 h-3" />
                        ) : (
                          <PinOff className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        onClick={() => {
                          setPinned(false);
                          setExpanded(false);
                        }}
                        className="w-6 h-6 rounded-full bg-white/6 hover:bg-white/14 flex items-center justify-center text-white/65 hover:text-white cursor-pointer transition"
                        data-tip="Collapse"
                        aria-label="Collapse"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {shaderError && (
                    <div className="text-[10px] text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded-lg px-2 py-0.5 truncate shrink-0">
                      Shader compile error in Studio: {shaderError}
                    </div>
                  )}

                  <div
                    className="flex-1 min-h-0 relative"
                    style={{ contain: "layout style" }}
                  >
                    {showOutputPicker ? (
                      <div
                        onWheel={(e) => e.stopPropagation()}
                        className="h-full overflow-y-auto flex flex-col gap-1 pr-0.5"
                      >
                        <div className="flex items-center justify-between text-[10px] text-white/50 px-1">
                          <span className="uppercase tracking-wider font-medium">
                            Sound Output Devices
                          </span>
                          <button
                            onClick={() => setShowOutputPicker(false)}
                            className="text-white/65 hover:text-white cursor-pointer"
                          >
                            Done
                          </button>
                        </div>
                        {audioOutputs.length === 0 ? (
                          <div className="flex-1 glass-card rounded-xl flex items-center justify-center text-[11px] text-white/45">
                            No active audio output devices
                          </div>
                        ) : (
                          audioOutputs.map((dev) => (
                            <button
                              key={dev.id}
                              onClick={() => {
                                void invoke("set_default_audio_device", {
                                  id: dev.id,
                                });
                                setShowOutputPicker(false);
                              }}
                              className={`glass-card glass-card-hover rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                                dev.isDefault ? "bg-white/12" : ""
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={
                                    dev.kind === "bluetooth"
                                      ? "text-emerald-400 shrink-0"
                                      : "text-white/75 shrink-0"
                                  }
                                >
                                  <OutputDeviceIcon
                                    kind={dev.kind}
                                    className="w-3.5 h-3.5"
                                  />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-[11.5px] font-medium text-white truncate">
                                    {dev.name}
                                  </div>
                                  <div className="text-[9.5px] text-white/45 truncate">
                                    {dev.fullName}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {dev.batteryPercent !== null && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/18 text-emerald-300 text-[9.5px] font-mono-num">
                                    {dev.batteryPercent}%
                                  </span>
                                )}
                                {dev.isDefault && (
                                  <Check
                                    className="w-3.5 h-3.5"
                                    style={{ color: effectiveAccent }}
                                  />
                                )}
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    ) : (
                      <>
                        {activeTab === "home" && !media.hasSession && (
                          <IdleHomeView
                            system={system}
                            weather={visibleWeather}
                            showWeather={settings.showWeather}
                            accentHex={effectiveAccent}
                            onRefreshWeather={() => {
                              if (!settings.showWeather) return;
                              void fetchLocalWeather(true).then((w) => {
                                if (w) setWeather(w);
                              });
                            }}
                          />
                        )}

                        {activeTab === "media" && media.hasSession && (
                          <MediaView
                            media={media}
                            audioPeak={audioPeak}
                            audioBands={audioBands}
                            systemVolume={system.volume}
                            systemMuted={system.muted}
                            accentHex={effectiveAccent}
                            barStyle={settings.mediaBarStyle}
                            autoLyrics={settings.autoLyrics}
                            onRefresh={() => void refreshMedia()}
                            onOptimisticVolume={(volume) =>
                              setSystem((s) => ({ ...s, volume, muted: false }))
                            }
                            onBoundaryHit={handleBoundaryHit}
                          />
                        )}

                    {activeTab === "timers" && (
                      <TimersView
                        timers={timers}
                        accentHex={effectiveAccent}
                        onAddTimer={(minutes, label, opts) => {
                          const totalSec = Math.round(minutes * 60);
                          setTimers((prev) => [
                            {
                              id: `${Date.now()}-${Math.random()}`,
                              label,
                              totalSec,
                              remainingSec: totalSec,
                              running: true,
                              finished: false,
                              isPomodoro: opts?.isPomodoro,
                              pomodoroPhase: opts?.pomodoroPhase,
                            },
                            ...prev,
                          ]);
                        }}
                        onToggleTimer={(id) =>
                          setTimers((prev) =>
                            prev.map((t) =>
                              t.id === id && !t.finished
                                ? { ...t, running: !t.running }
                                : t
                            )
                          )
                        }
                        onResetTimer={(id) =>
                          setTimers((prev) =>
                            prev.map((t) =>
                              t.id === id
                                ? {
                                    ...t,
                                    remainingSec: t.totalSec,
                                    running: false,
                                    finished: false,
                                  }
                                : t
                            )
                          )
                        }
                        onDeleteTimer={(id) =>
                          setTimers((prev) => prev.filter((t) => t.id !== id))
                        }
                        onExtendTimer={(id, addSec) =>
                          setTimers((prev) =>
                            prev.map((t) =>
                              t.id === id
                                ? {
                                    ...t,
                                    totalSec: t.totalSec + addSec,
                                    remainingSec: t.remainingSec + addSec,
                                    finished: false,
                                  }
                                : t
                            )
                          )
                        }
                        stopwatchSec={stopwatchSec}
                        stopwatchRunning={stopwatchRunning}
                        onToggleStopwatch={() => setStopwatchRunning((r) => !r)}
                        onResetStopwatch={() => {
                          setStopwatchRunning(false);
                          setStopwatchSec(0);
                        }}
                      />
                    )}

                    {activeTab === "sliders" && (
                      <SlidersView
                        system={system}
                        audioPeak={audioPeak}
                        accentHex={effectiveAccent}
                        sessions={sessions}
                        onOptimisticVolume={(volume) =>
                          setSystem((s) => ({ ...s, volume, muted: false }))
                        }
                        onOptimisticBrightness={(brightness) =>
                          setSystem((s) => ({ ...s, brightness }))
                        }
                        onOptimisticAppVolume={(pid, vol) =>
                          setSessions((prev) =>
                            prev.map((s) =>
                              s.pid === pid ? { ...s, volume: vol, muted: false } : s
                            )
                          )
                        }
                        onBoundaryHit={handleBoundaryHit}
                      />
                    )}

                    {activeTab === "files" && (
                      <FileDropView
                        files={files}
                        clipboard={clipboard}
                        clipboardEnabled={settings.clipboardEnabled}
                        isDraggingOver={isDraggingOver}
                        accentHex={effectiveAccent}
                        pasteSignal={pasteSignal}
                        onAddFiles={(items) => {
                          mergeFiles(items);
                        }}
                        onRemoveFile={(path) => {
                          void invoke("cleanup_shelf_files", { paths: [path] });
                          setFiles((prev) => prev.filter((f) => f.path !== path));
                        }}
                        onClearAll={() => {
                          void invoke("cleanup_shelf_files", {
                            paths: files.map((f) => f.path),
                          });
                          setFiles([]);
                        }}
                      />
                    )}

                    {activeTab === "widgets" && (
                      <WidgetsView
                        shortcuts={shortcuts}
                        privacy={privacy}
                        weather={visibleWeather}
                        onRefreshWeather={() => {
                          if (!settings.showWeather) return;
                          void fetchLocalWeather(true).then((w) => {
                            if (w) setWeather(w);
                          });
                        }}
                        onAddShortcut={(s) =>
                          setShortcuts((prev) => [
                            ...prev,
                            { ...s, id: `sc-${Date.now()}` },
                          ])
                        }
                        onRemoveShortcut={(id) =>
                          setShortcuts((prev) => prev.filter((s) => s.id !== id))
                        }
                        scratchpad={scratchpad}
                        onChangeScratchpad={setScratchpad}
                        accentHex={effectiveAccent}
                      />
                    )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

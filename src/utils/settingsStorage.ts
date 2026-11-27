import { CUSTOM_SHADER_TEMPLATE, resolvePresetId } from "../shaders/shaderLibrary";
import { resolveFontId } from "./fonts";
import type { IslandSettings, ShortcutItem } from "../types";

const SETTINGS_KEY = "island.settings.v1";
const SHORTCUTS_KEY = "island.shortcuts.v1";
const CENTER_RESET_KEY = "island.center_reset.v1";
const DOCK_MIGRATION_TOAST_KEY = "island.dock_migrated_toast.v1";

export const DEFAULT_SETTINGS: IslandSettings = {
  shape: "pill",
  surfaceMode: "opaque",
  shaderId: "obsidian-liquid",
  customShaderCode: CUSTOM_SHADER_TEMPLATE,
  shaderOpacity: 0.92,
  accentHex: "#60a5fa",
  fontFamily: "default",
  autoAccentFromMedia: true,
  albumArtBackdrop: true,
  autoLyrics: true,
  showWeather: true,
  mediaBarStyle: "glow",
  autoCollapseOnLeave: true,
  hoverToExpand: true,
  doubleTapToExpand: false,
  dndEnabled: false,
  highContrast: false,
  dockEdge: "top",
  idleStyle: "capsule",
  monitorIndex: 0,
  topOffset: 0,
  horizOffset: 0,
  islandWidthScale: 0.8,
  collapsedThickness: 28,
  hideSystemOsd: true,
  showCollapsedTime: true,
  showCollapsedMedia: true,
  showCollapsedTimer: true,
  showCollapsedPrivacy: true,
  showCollapsedVisualizer: true,
  showCollapsedFiles: true,
  showCollapsedPet: true,
  idleShaderPowerSave: true,
  companionPet: "none",
  magicShake: true,
  wheelTabSwitch: true,
  hideOnFullscreen: true,
  hideFromCapture: true,
  showHudToasts: true,
  clipboardEnabled: true,
  collapsedQuickControls: true,
  tourDone: false,
};

export const DEFAULT_SHORTCUTS: ShortcutItem[] = [
  { id: "s-snip", label: "Snip", target: "snip", kind: "system", icon: "snip" },
  { id: "s-term", label: "Terminal", target: "terminal", kind: "system", icon: "terminal" },
  { id: "s-exp", label: "Explorer", target: "explorer", kind: "system", icon: "explorer" },
  { id: "s-task", label: "Task Mgr", target: "taskmgr", kind: "system", icon: "taskmgr" },
  { id: "s-set", label: "Win Settings", target: "settings", kind: "system", icon: "settings" },
  { id: "s-lock", label: "Lock PC", target: "lock", kind: "system", icon: "lock" },
];

/**
 * Loads persisted island settings merged over defaults and performs a one-time
 * reset of any stale horizontal offset back to screen center (`0`).
 */
export function loadIslandSettings(): IslandSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsedRaw = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (
      parsedRaw &&
      (parsedRaw.dockEdge === "left" || parsedRaw.dockEdge === "right") &&
      !localStorage.getItem(DOCK_MIGRATION_TOAST_KEY)
    ) {
      localStorage.setItem(DOCK_MIGRATION_TOAST_KEY, "pending");
    }
    const parsed = parsedRaw
      ? ({ ...DEFAULT_SETTINGS, ...parsedRaw } as IslandSettings)
      : { ...DEFAULT_SETTINGS };
    const next: IslandSettings = {
      ...parsed,
      dockEdge: "top",
      shaderId: resolvePresetId(parsed.shaderId),
      fontFamily: resolveFontId(parsed.fontFamily),
    };
    const sizeDefaultV2Key = "island.size_v2.v1";
    if (!localStorage.getItem(sizeDefaultV2Key)) {
      localStorage.setItem(sizeDefaultV2Key, "1");
      next.islandWidthScale = 0.8;
      next.collapsedThickness = 28;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    }
    if (!localStorage.getItem(CENTER_RESET_KEY)) {
      localStorage.setItem(CENTER_RESET_KEY, "1");
      if (next.horizOffset !== 0) {
        next.horizOffset = 0;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      }
    }
    return next;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function consumeDockMigrationNotice(): boolean {
  try {
    if (localStorage.getItem(DOCK_MIGRATION_TOAST_KEY) === "pending") {
      localStorage.setItem(DOCK_MIGRATION_TOAST_KEY, "done");
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function saveIslandSettings(settings: IslandSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function loadShortcuts(): ShortcutItem[] {
  try {
    const raw = localStorage.getItem(SHORTCUTS_KEY);
    return raw ? (JSON.parse(raw) as ShortcutItem[]) : DEFAULT_SHORTCUTS;
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

export function saveShortcuts(shortcuts: ShortcutItem[]): void {
  try {
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(shortcuts));
  } catch {
    // ignore storage errors
  }
}

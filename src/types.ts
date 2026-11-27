export type IslandShape = "pill" | "notch";

export type SurfaceMode = "opaque" | "translucent" | "transparent";

export type DockEdge = "top";

export type IdleStyle = "capsule" | "notch" | "hairline";

export type CompanionPet = "none" | "mochi" | "shiba" | "cyberbot" | "bunny";

export type MediaProgressStyle = "glow" | "wavy" | "bars" | "segmented";

export type IslandFontId =
  | "default"
  | "rubik-80s-fade"
  | "digital-numbers"
  | "ndot"
  | "orbitron"
  | "audiowide"
  | "space-mono"
  | "space-grotesk"
  | "rajdhani";

export type TabId = "home" | "media" | "timers" | "sliders" | "files" | "widgets";

export interface MediaState {
  hasSession: boolean;
  title: string;
  artist: string;
  album: string;
  appId: string;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  playbackRate: number;
  isShuffle: boolean;
  repeatMode: "none" | "track" | "list";
  supportsSeek: boolean;
  thumbnail: string | null;
}

export interface AudioOutputDevice {
  id: string;
  name: string;
  fullName: string;
  kind: "bluetooth" | "headphones" | "speaker" | "hdmi";
  isDefault: boolean;
  batteryPercent: number | null;
}

export interface SystemState {
  volume: number;
  muted: boolean;
  brightness: number | null;
  cpuPercent: number;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  batteryPercent: number | null;
  isCharging: boolean;
}

export interface PrivacyState {
  micActive: boolean;
  camActive: boolean;
  micApp: string;
  camApp: string;
}

export interface AudioAppSession {
  pid: number;
  name: string;
  volume: number;
  muted: boolean;
  active: boolean;
}

export interface HudEvent {
  kind: "volume" | "brightness" | "power" | "capslock" | string;
  title: string;
  detail: string;
  level: number | null;
}

export interface ToastNotification {
  id: number;
  appName: string;
  title: string;
  body: string;
}

export interface ClipboardEntry {
  id: string;
  kind?: "text" | "image";
  text: string;
  preview: string;
  imagePreview?: string | null;
  width?: number | null;
  height?: number | null;
  copiedAt: number;
}

export interface LanShareInfo {
  url: string;
  qrSvg: string;
  fileCount: number;
  running: boolean;
}

export interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  primary: boolean;
}

export interface DroppedFileInfo {
  path: string;
  name: string;
  ext: string;
  size: number;
  isDir: boolean;
  preview: string | null;
}

export interface TimerItem {
  id: string;
  label: string;
  totalSec: number;
  remainingSec: number;
  running: boolean;
  finished: boolean;
  isPomodoro?: boolean;
  pomodoroPhase?: "work" | "break";
}

export interface ShortcutItem {
  id: string;
  label: string;
  target: string;
  kind: "system" | "target";
  icon: string;
}

export interface IslandSettings {
  shape: IslandShape;
  surfaceMode: SurfaceMode;
  shaderId: string;
  customShaderCode: string;
  shaderOpacity: number;
  accentHex: string;
  fontFamily: IslandFontId;
  autoAccentFromMedia: boolean;
  albumArtBackdrop: boolean;
  autoLyrics: boolean;
  showWeather: boolean;
  mediaBarStyle: MediaProgressStyle;
  autoCollapseOnLeave: boolean;
  hoverToExpand: boolean;
  doubleTapToExpand: boolean;
  dndEnabled: boolean;
  highContrast: boolean;
  dockEdge: DockEdge;
  idleStyle: IdleStyle;
  monitorIndex: number;
  topOffset: number;
  horizOffset: number;
  islandWidthScale: number;
  collapsedThickness: number;
  hideSystemOsd: boolean;
  showCollapsedTime: boolean;
  showCollapsedMedia: boolean;
  showCollapsedTimer: boolean;
  showCollapsedPrivacy: boolean;
  showCollapsedVisualizer: boolean;
  showCollapsedFiles: boolean;
  showCollapsedPet: boolean;
  idleShaderPowerSave: boolean;
  companionPet: CompanionPet;
  magicShake: boolean;
  wheelTabSwitch: boolean;
  hideOnFullscreen: boolean;
  hideFromCapture: boolean;
  showHudToasts: boolean;
  clipboardEnabled: boolean;
  collapsedQuickControls: boolean;
  tourDone: boolean;
}

import type { IslandFontId } from "../types";

export interface FontPreset {
  id: IslandFontId;
  name: string;
  tag: string;
  sample: string;
  cssFamily: string;
}

export const FONT_PRESETS: FontPreset[] = [
  {
    id: "default",
    name: "Inter (Default)",
    tag: "Clean UI",
    sample: "12:45 · Obsidian",
    cssFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    id: "rubik-80s-fade",
    name: "Rubik 80s Fade",
    tag: "Retro Halftone",
    sample: "12:45 · RETRO",
    cssFamily: '"Rubik 80s Fade", "Inter", sans-serif',
  },
  {
    id: "digital-numbers",
    name: "Digital Numbers",
    tag: "7-Segment LCD",
    sample: "12:45 · 98%",
    cssFamily: '"Digital Numbers", "Orbitron", sans-serif',
  },
  {
    id: "ndot",
    name: "NDot",
    tag: "Dot Matrix",
    sample: "12:45 · NOTHING",
    cssFamily: '"NDot", "Space Mono", monospace',
  },
  {
    id: "orbitron",
    name: "Orbitron",
    tag: "Geometric Sci-Fi",
    sample: "12:45 · ORBIT",
    cssFamily: '"Orbitron", sans-serif',
  },
  {
    id: "audiowide",
    name: "Audiowide",
    tag: "Wide Techno",
    sample: "12:45 · AUDIO",
    cssFamily: '"Audiowide", sans-serif',
  },
  {
    id: "space-mono",
    name: "Space Mono",
    tag: "Editorial Mono",
    sample: "12:45 · MONO",
    cssFamily: '"Space Mono", monospace',
  },
  {
    id: "space-grotesk",
    name: "Space Grotesk",
    tag: "Modern Tech",
    sample: "12:45 · SPACE",
    cssFamily: '"Space Grotesk", sans-serif',
  },
  {
    id: "rajdhani",
    name: "Rajdhani",
    tag: "HUD Condensed",
    sample: "12:45 · APEX",
    cssFamily: '"Rajdhani", sans-serif',
  },
];

export function resolveFontId(id: unknown): IslandFontId {
  if (typeof id === "string" && FONT_PRESETS.some((f) => f.id === id)) {
    return id as IslandFontId;
  }
  return "default";
}

export function getFontPreset(id: unknown): FontPreset {
  const resolved = resolveFontId(id);
  return FONT_PRESETS.find((f) => f.id === resolved) ?? FONT_PRESETS[0];
}

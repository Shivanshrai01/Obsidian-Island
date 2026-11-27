import React, { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Power,
  RotateCcw,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  CUSTOM_SHADER_TEMPLATE,
  resolvePresetId,
  SHADER_PRESETS,
} from "../shaders/shaderLibrary";
import type { IslandSettings } from "../types";

interface SettingsViewProps {
  settings: IslandSettings;
  accentHex: string;
  shaderError: string | null;
  onUpdate: (patch: Partial<IslandSettings>) => void;
}

const ACCENTS = [
  "#60a5fa",
  "#34d399",
  "#a78bfa",
  "#f472b6",
  "#fbbf24",
  "#e2e8f0",
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  accentHex,
  shaderError,
  onUpdate,
}) => {
  const [showEditor, setShowEditor] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blendTrackRef = useRef<HTMLDivElement | null>(null);
  const [draggingBlend, setDraggingBlend] = useState(false);

  const activeShaderId = resolvePresetId(settings.shaderId);

  const handleLoadShaderFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onUpdate({
      shaderId: "custom",
      customShaderCode: text,
    });
    setShowEditor(true);
    e.target.value = "";
  };

  const updateBlendFromClientX = (clientX: number) => {
    if (!blendTrackRef.current) return;
    const rect = blendTrackRef.current.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onUpdate({ shaderOpacity: Math.round(pct * 20) / 20 });
  };

  const handleBlendWheel = (e: React.WheelEvent) => {
    const step = e.deltaY < 0 ? 0.05 : -0.05;
    const next = Math.min(
      1,
      Math.max(0, Math.round((settings.shaderOpacity + step) * 20) / 20)
    );
    onUpdate({ shaderOpacity: next });
  };

  return (
    <div className="flex flex-col gap-2 h-full justify-between">
      {/* Row 1: Shape Switcher */}
      <div className="glass-card rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[10.5px] font-medium text-white/65">
          Island Shape
        </span>
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-white/6">
          <button
            onClick={() => onUpdate({ shape: "pill" })}
            className={`px-3 py-0.5 rounded-md text-[10.5px] font-medium transition cursor-pointer ${
              settings.shape === "pill"
                ? "bg-white/18 text-white shadow-sm"
                : "text-white/55 hover:text-white"
            }`}
          >
            Floating Pill
          </button>
          <button
            onClick={() => onUpdate({ shape: "notch" })}
            className={`px-3 py-0.5 rounded-md text-[10.5px] font-medium transition cursor-pointer ${
              settings.shape === "notch"
                ? "bg-white/18 text-white shadow-sm"
                : "text-white/55 hover:text-white"
            }`}
          >
            Top Notch
          </button>
        </div>
      </div>

      {/* Row 2: Shader Studio */}
      <div className="flex-1 min-h-0 glass-card rounded-xl p-2 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3 h-3" style={{ color: accentHex }} />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/75">
              Shader Studio
            </span>
            {shaderError ? (
              <span className="inline-flex items-center gap-0.5 text-[9px] text-rose-300 bg-rose-500/15 border border-rose-500/30 px-1.5 rounded-full">
                <AlertCircle className="w-2.5 h-2.5" />
                Error
              </span>
            ) : showEditor ? (
              <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-300 bg-emerald-500/12 px-1.5 rounded-full">
                <CheckCircle2 className="w-2.5 h-2.5" />
                OK
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".glsl,.frag,.fs,.txt"
              onChange={handleLoadShaderFile}
              className="hidden"
            />
            {showEditor && (
              <button
                onClick={() =>
                  onUpdate({
                    shaderId: "custom",
                    customShaderCode: CUSTOM_SHADER_TEMPLATE,
                  })
                }
                className="px-1.5 py-0.5 rounded-md bg-white/8 hover:bg-white/14 text-[9.5px] text-white/75 flex items-center gap-1 cursor-pointer transition"
                data-tip="Reset custom shader template"
                aria-label="Reset custom shader template"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Reset
              </button>
            )}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-1.5 py-0.5 rounded-md bg-white/8 hover:bg-white/14 text-[9.5px] text-white/85 flex items-center gap-1 cursor-pointer transition"
              data-tip="Import .glsl or .frag file"
              aria-label="Import .glsl or .frag file"
            >
              <Upload className="w-2.5 h-2.5" />
              Import
            </button>
            <button
              onClick={() => setShowEditor((v) => !v)}
              className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-medium flex items-center gap-1 cursor-pointer transition ${
                showEditor
                  ? "text-slate-950 font-semibold"
                  : "bg-white/8 hover:bg-white/14 text-white/85"
              }`}
              style={showEditor ? { backgroundColor: accentHex } : undefined}
            >
              <Code2 className="w-2.5 h-2.5" />
              {showEditor ? "Done" : "GLSL"}
            </button>
          </div>
        </div>

        {showEditor ? (
          <div className="flex-1 min-h-0 flex flex-col gap-1">
            <textarea
              value={
                activeShaderId === "custom"
                  ? settings.customShaderCode
                  : SHADER_PRESETS.find((p) => p.id === activeShaderId)?.code ??
                    CUSTOM_SHADER_TEMPLATE
              }
              onChange={(e) =>
                onUpdate({
                  shaderId: "custom",
                  customShaderCode: e.target.value,
                })
              }
              spellCheck={false}
              className="flex-1 min-h-0 w-full rounded-lg bg-black/55 border border-white/12 px-2 py-1 text-[10px] font-mono-num text-slate-100 focus:outline-none focus:border-white/30 leading-snug resize-none"
              placeholder="Paste Shadertoy mainImage(...) or GLSL fragment shader..."
            />
            {shaderError && (
              <div className="text-[9.5px] text-rose-300 truncate font-mono-num">
                {shaderError}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Classic 4 Presets + Glass + Custom */}
            <div className="grid grid-cols-3 gap-1.5 shrink-0">
              {SHADER_PRESETS.map((p) => {
                const active = activeShaderId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => onUpdate({ shaderId: p.id })}
                    className={`py-1 px-2 rounded-lg text-[10px] font-medium border truncate transition cursor-pointer ${
                      active
                        ? "text-white font-semibold"
                        : "bg-white/[0.04] border-white/[0.08] text-white/65 hover:text-white hover:bg-white/8"
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: `${accentHex}28`,
                            borderColor: `${accentHex}88`,
                          }
                        : undefined
                    }
                    data-tip={p.description}
                    aria-label={p.name}
                  >
                    {p.name}
                  </button>
                );
              })}

              <button
                onClick={() => {
                  if (!settings.customShaderCode.trim()) {
                    onUpdate({
                      shaderId: "custom",
                      customShaderCode: CUSTOM_SHADER_TEMPLATE,
                    });
                  } else {
                    onUpdate({ shaderId: "custom" });
                  }
                }}
                onDoubleClick={() => setShowEditor(true)}
                className={`py-1 px-2 rounded-lg text-[10px] font-medium border truncate transition cursor-pointer ${
                  activeShaderId === "custom"
                    ? "text-white font-semibold"
                    : "bg-white/[0.04] border-white/[0.08] text-white/65 hover:text-white hover:bg-white/8"
                }`}
                style={
                  activeShaderId === "custom"
                    ? {
                        backgroundColor: `${accentHex}28`,
                        borderColor: `${accentHex}88`,
                      }
                    : undefined
                }
                data-tip="Custom GLSL shader (double-click or press GLSL to edit)"
                aria-label="Custom GLSL shader"
              >
                Custom
              </button>
            </div>

            {/* Blend Intensity + Accent Swatches */}
            <div className="flex items-center justify-between gap-2.5 shrink-0 pt-0.5">
              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <span className="text-[10px] text-white/55 shrink-0">Blend</span>
                <div
                  ref={blendTrackRef}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingBlend(true);
                    updateBlendFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (draggingBlend && (e.buttons & 1)) {
                      updateBlendFromClientX(e.clientX);
                    }
                  }}
                  onPointerUp={() => setDraggingBlend(false)}
                  onPointerCancel={() => setDraggingBlend(false)}
                  onWheel={handleBlendWheel}
                  className="relative flex-1 h-4 rounded-full bg-white/8 border border-white/10 overflow-hidden cursor-ew-resize touch-none flex items-center justify-end pr-1.5"
                  data-tip="Drag or scroll to adjust shader intensity"
                  aria-label="Adjust shader intensity"
                >
                  <div
                    className={`absolute inset-0 pointer-events-none ${
                      draggingBlend ? "transition-none" : "transition-transform duration-100"
                    }`}
                    style={{
                      transform: `translate3d(-${100 - Math.round(settings.shaderOpacity * 100)}%, 0, 0)`,
                      background: `linear-gradient(90deg, ${accentHex}44, ${accentHex}99)`,
                      borderRight:
                        settings.shaderOpacity > 0.03
                          ? `2px solid ${accentHex}`
                          : undefined,
                    }}
                  />
                  <span className="relative z-10 text-[9px] font-mono-num text-white/85">
                    {Math.round(settings.shaderOpacity * 100)}%
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {ACCENTS.map((hex) => {
                  const selected =
                    !settings.autoAccentFromMedia && settings.accentHex === hex;
                  return (
                    <button
                      key={hex}
                      onClick={() =>
                        onUpdate({ accentHex: hex, autoAccentFromMedia: false })
                      }
                      className="w-3.5 h-3.5 rounded-full border border-white/25 cursor-pointer transition-transform hover:scale-110"
                      style={{
                        backgroundColor: hex,
                        boxShadow: selected ? "0 0 0 1.5px #fff" : undefined,
                      }}
                      data-tip={hex}
                      aria-label={`Accent ${hex}`}
                    />
                  );
                })}
                <button
                  onClick={() =>
                    onUpdate({ autoAccentFromMedia: !settings.autoAccentFromMedia })
                  }
                  className={`ml-0.5 px-1.5 py-0.5 rounded-md text-[9px] font-medium border cursor-pointer transition ${
                    settings.autoAccentFromMedia
                      ? "text-white"
                      : "bg-white/5 border-white/10 text-white/50 hover:text-white"
                  }`}
                  style={
                    settings.autoAccentFromMedia
                      ? {
                          backgroundColor: `${accentHex}28`,
                          borderColor: `${accentHex}88`,
                        }
                      : undefined
                  }
                  data-tip="Match accent color from album art"
                  aria-label="Match accent color from album art"
                >
                  Auto
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Row 3: Compact Behavior Toggles & Quit */}
      <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => onUpdate({ hoverToExpand: !settings.hoverToExpand })}
            className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/10 border border-white/[0.08] text-white/80 cursor-pointer transition"
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor: settings.hoverToExpand
                  ? accentHex
                  : "rgba(255,255,255,0.22)",
              }}
            />
            <span>Hover expand</span>
          </button>

          <button
            onClick={() =>
              onUpdate({ autoCollapseOnLeave: !settings.autoCollapseOnLeave })
            }
            className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/10 border border-white/[0.08] text-white/80 cursor-pointer transition"
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor: settings.autoCollapseOnLeave
                  ? accentHex
                  : "rgba(255,255,255,0.22)",
              }}
            />
            <span>Auto-hide</span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 text-white/45">
          <span className="text-[9.5px]">Alt+Shift+Space</span>
          <button
            onClick={() => void invoke("quit_app")}
            className="flex items-center gap-1 text-rose-300/80 hover:text-rose-300 cursor-pointer transition"
          >
            <Power className="w-3 h-3" />
            Quit
          </button>
        </div>
      </div>
    </div>
  );
};

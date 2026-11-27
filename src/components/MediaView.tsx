import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Bluetooth,
  Disc3,
  Headphones,
  Monitor,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  AudioOutputDevice,
  MediaProgressStyle,
  MediaState,
} from "../types";
import { fetchTrackLyrics, type LyricsResult } from "../utils/lyrics";
import { useBoundaryShake, type ShakeDir } from "../utils/useBoundaryShake";

interface MediaViewProps {
  media: MediaState;
  audioPeak: number;
  audioBands: [number, number, number, number];
  systemVolume: number;
  systemMuted: boolean;
  accentHex: string;
  barStyle: MediaProgressStyle;
  autoLyrics: boolean;
  onRefresh: () => void;
  onOptimisticVolume: (v: number) => void;
  onBoundaryHit?: (dir: ShakeDir) => void;
}

const SPEED_STEPS = [1, 1.25, 1.5, 2];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

function formatAppName(appId: string): string {
  if (!appId) return "System Media";
  const clean = appId.split("!").pop()?.replace(/\.exe$/i, "") ?? appId;
  if (clean.toLowerCase().includes("spotify")) return "Spotify";
  if (clean.toLowerCase().includes("chrome")) return "Chrome";
  if (clean.toLowerCase().includes("msedge")) return "Edge";
  if (clean.toLowerCase().includes("firefox")) return "Firefox";
  if (clean.toLowerCase().includes("applemusic")) return "Apple Music";
  if (clean.toLowerCase().includes("vlc")) return "VLC";
  return clean.slice(0, 16);
}

export function OutputDeviceIcon({
  kind,
  className = "w-3 h-3",
}: {
  kind?: AudioOutputDevice["kind"];
  className?: string;
}) {
  switch (kind) {
    case "bluetooth":
      return <Bluetooth className={className} />;
    case "headphones":
      return <Headphones className={className} />;
    case "hdmi":
      return <Monitor className={className} />;
    default:
      return <Volume2 className={className} />;
  }
}

export const MediaView: React.FC<MediaViewProps> = ({
  media,
  audioPeak,
  audioBands,
  systemVolume,
  systemMuted,
  accentHex,
  barStyle,
  autoLyrics,
  onRefresh,
  onOptimisticVolume,
  onBoundaryHit,
}) => {
  const { shakeClass: volShakeClass, triggerShake: triggerVolShake } =
    useBoundaryShake(240);

  const [displayPos, setDisplayPos] = useState(media.positionSec);
  const [scrubPct, setScrubPct] = useState<number | null>(null);
  const [wavePhase, setWavePhase] = useState(0);
  const [eqTick, setEqTick] = useState(0);
  const [trackWidth, setTrackWidth] = useState(300);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const scrubPctRef = useRef<number | null>(null);
  const seekHoldUntilRef = useRef(0);
  const wheelSeekTimerRef = useRef<number | null>(null);
  const wheelTargetSecRef = useRef<number | null>(null);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 24) setTrackWidth(Math.round(w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [media.hasSession]);

  useEffect(() => {
    if (!autoLyrics || !media.hasSession || !media.title) {
      setLyrics(null);
      setLyricsLoading(false);
      return;
    }
    let active = true;
    setLyricsLoading(true);
    void fetchTrackLyrics(media.title, media.artist, media.durationSec).then(
      (res) => {
        if (!active) return;
        setLyrics(res);
        setLyricsLoading(false);
      }
    );
    return () => {
      active = false;
    };
  }, [autoLyrics, media.hasSession, media.title, media.artist, media.durationSec]);

  useEffect(() => {
    seekHoldUntilRef.current = 0;
    draggingRef.current = false;
    scrubPctRef.current = null;
    wheelTargetSecRef.current = null;
    if (wheelSeekTimerRef.current !== null) {
      clearTimeout(wheelSeekTimerRef.current);
      wheelSeekTimerRef.current = null;
    }
    setScrubPct(null);
    setDisplayPos(media.positionSec);
  }, [media.title, media.appId]);

  useEffect(() => {
    return () => {
      if (wheelSeekTimerRef.current !== null) {
        clearTimeout(wheelSeekTimerRef.current);
      }
    };
  }, []);

  // Sync smoothly whenever Rust GSMTC updates arrive without backward jitter during smooth playback
  useEffect(() => {
    if (draggingRef.current) return;
    if (performance.now() < seekHoldUntilRef.current) return;
    setDisplayPos((cur) => {
      if (!media.isPlaying || Math.abs(media.positionSec - cur) > 0.85) {
        return media.positionSec;
      }
      return cur;
    });
  }, [media.positionSec, media.title, media.appId, media.isPlaying]);

  // Local smooth interpolation between backend GSMTC polls
  useEffect(() => {
    if (!media.isPlaying || media.durationSec <= 0) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.max(0, (now - last) / 1000);
      last = now;
      if (!draggingRef.current) {
        const rate = media.playbackRate > 0 ? media.playbackRate : 1;
        setDisplayPos((cur) => Math.min(media.durationSec, cur + dt * rate));
      }
    }, 100);
    return () => clearInterval(id);
  }, [media.isPlaying, media.durationSec, media.playbackRate]);

  // Smooth ~30fps animation loop when animating wavy or pulsing bar timelines
  useEffect(() => {
    if (!media.isPlaying || (barStyle !== "wavy" && barStyle !== "bars")) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dtMs = now - last;
      if (dtMs >= 32) {
        const dt = Math.min(0.1, dtMs / 1000);
        last = now;
        setWavePhase((p) => (p + dt * 4.2) % (Math.PI * 2));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [media.isPlaying, barStyle]);

  // Smooth ~18fps phase ticker for header EQ spectrum bars during playback
  useEffect(() => {
    if (!media.isPlaying) return;
    const id = window.setInterval(() => {
      setEqTick((t) => (t + 1) & 1023);
    }, 55);
    return () => clearInterval(id);
  }, [media.isPlaying]);

  const effectivePos =
    scrubPct !== null && media.durationSec > 0
      ? scrubPct * media.durationSec
      : displayPos;

  const activeLyricIdx = useMemo(() => {
    if (!lyrics || lyrics.synced.length === 0) return -1;
    let best = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (lyrics.synced[i].timeSec <= effectivePos + 0.35) {
        best = i;
      } else {
        break;
      }
    }
    return best;
  }, [lyrics, effectivePos]);

  const progress =
    scrubPct !== null
      ? scrubPct
      : media.durationSec > 0
        ? Math.min(1, Math.max(0, displayPos / media.durationSec))
        : 0;

  const bars = useMemo(() => {
    const count = 8;
    const envelope = [0.68, 0.86, 1.0, 0.94, 0.94, 1.0, 0.86, 0.68];
    const [b0, b1, b2, b3] = audioBands;
    const mappedBands = [b0, b1, b2, b3, b3, b2, b1, b0];
    const phase = eqTick * 0.42;
    return Array.from({ length: count }, (_, i) => {
      if (!media.isPlaying) return 0.18;
      const bandEnergy = Math.max(audioPeak * 0.85, mappedBands[i] * 1.35);
      const motion =
        0.62 + 0.38 * Math.sin(phase + i * 0.95 + Math.cos(phase * 0.45 + i));
      const floor =
        0.2 + 0.14 * (0.5 + 0.5 * Math.sin(phase * 0.8 + i * 1.15));
      return Math.min(1, Math.max(0.18, floor + bandEnergy * envelope[i] * motion));
    });
  }, [audioPeak, audioBands, media.isPlaying, eqTick]);

  const timelineBars = useMemo(() => {
    const count = 36;
    const [b0, b1, b2, b3] = audioBands;
    const bands = [b0, b1, b2, b3];
    return Array.from({ length: count }, (_, i) => {
      const bandVal = bands[i % 4];
      const staticShape = 0.38 + 0.48 * Math.abs(Math.sin(i * 0.65 + 0.7));
      const dynamicPulse = media.isPlaying
        ? (bandVal * 0.75 + audioPeak * 0.35) *
          (0.55 + 0.45 * Math.sin(i * 0.9 + wavePhase))
        : 0;
      return Math.min(1, Math.max(0.22, staticShape + dynamicPulse));
    });
  }, [audioPeak, audioBands, media.isPlaying, wavePhase]);

  const svgWidth = Math.max(120, trackWidth);

  const wavyPath = useMemo(() => {
    const width = svgWidth;
    const midY = 7;
    const amp = media.isPlaying ? 2.6 : 0;
    const pts: string[] = [];
    for (let x = 0; x <= width; x += 2) {
      const edgeFade = Math.min(1, x / 5);
      const y = midY + Math.sin(x * 0.24 - wavePhase) * amp * edgeFade;
      pts.push(`${x === 0 ? "M" : "L"}${x},${y.toFixed(2)}`);
    }
    return pts.join(" ");
  }, [svgWidth, media.isPlaying, wavePhase]);

  const sendControl = async (
    action: "toggle" | "next" | "prev" | "seek" | "seek_rel" | "shuffle" | "repeat" | "rate",
    seekSec?: number
  ) => {
    await invoke("media_control", { action, seekSec: seekSec ?? null });
    setTimeout(onRefresh, 110);
  };

  const computePct = (clientX: number) => {
    if (!trackRef.current) return 0;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const isLiveStream = media.hasSession && media.durationSec <= 0 && media.isPlaying;
  const canSeek = media.hasSession && media.durationSec > 0 && media.supportsSeek !== false;

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSeek) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    draggingRef.current = true;
    const pct = computePct(e.clientX);
    scrubPctRef.current = pct;
    setScrubPct(pct);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const pct = computePct(e.clientX);
    scrubPctRef.current = pct;
    setScrubPct(pct);
  };

  const commitScrub = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const pct = scrubPctRef.current;
    scrubPctRef.current = null;
    setScrubPct(null);
    if (pct !== null && canSeek) {
      const targetSec = pct * media.durationSec;
      seekHoldUntilRef.current = performance.now() + 1400;
      setDisplayPos(targetSec);
      void sendControl("seek", targetSec);
    }
  };

  const handleTrackWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!canSeek) return;
    const deltaSec = e.deltaY < 0 ? 5 : -5;
    const baseSec = wheelTargetSecRef.current ?? effectivePos;
    const targetSec = Math.min(media.durationSec, Math.max(0, baseSec + deltaSec));
    wheelTargetSecRef.current = targetSec;
    seekHoldUntilRef.current = performance.now() + 1400;
    setDisplayPos(targetSec);

    if (wheelSeekTimerRef.current !== null) {
      clearTimeout(wheelSeekTimerRef.current);
    }
    wheelSeekTimerRef.current = window.setTimeout(() => {
      wheelSeekTimerRef.current = null;
      const committed = wheelTargetSecRef.current;
      wheelTargetSecRef.current = null;
      if (committed !== null) {
        void sendControl("seek", committed);
      }
    }, 90);
  };

  const handleVolWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 4 : -4;
    const cur = Math.round(systemVolume);
    const next = Math.min(100, Math.max(0, Math.round(systemVolume + delta)));
    if (delta < 0 && (cur <= 0 || next === 0)) {
      triggerVolShake("left");
      onBoundaryHit?.("left");
    } else if (delta > 0 && (cur >= 100 || next === 100)) {
      triggerVolShake("right");
      onBoundaryHit?.("right");
    }
    onOptimisticVolume(next);
    void invoke("set_volume", { level: next });
  };

  const cycleRate = () => {
    const curIdx = SPEED_STEPS.findIndex(
      (r) => Math.abs(r - (media.playbackRate || 1)) < 0.08
    );
    const nextRate = SPEED_STEPS[(curIdx + 1) % SPEED_STEPS.length];
    void sendControl("rate", nextRate);
  };

  return (
    <div className="flex flex-col gap-1.5 h-full justify-between">
      {/* Top Track Info Row */}
      <div className="flex items-center gap-2.5 min-h-0">
        <button
          type="button"
          onClick={() => {
            if (media.hasSession) {
              void invoke("open_media_source");
            }
          }}
          data-tip={
            media.hasSession ? `Open ${formatAppName(media.appId)}` : undefined
          }
          className={`relative w-13 h-13 rounded-xl overflow-hidden shrink-0 border border-white/10 bg-white/5 flex items-center justify-center shadow-lg transition-all ${
            media.hasSession
              ? "cursor-pointer hover:border-white/30 hover:scale-[1.03] active:scale-[0.97]"
              : "cursor-default"
          }`}
          style={{
            boxShadow: media.isPlaying
              ? `0 8px 18px -6px ${accentHex}66`
              : undefined,
          }}
        >
          {media.thumbnail ? (
            <img
              src={media.thumbnail}
              alt={media.title || "Album art"}
              className="w-full h-full object-cover"
              draggable={false}
            />
          ) : (
            <Disc3
              className="w-6 h-6 text-white/35 animate-spin"
              style={{
                animationDuration: "5s",
                animationPlayState: media.isPlaying ? "running" : "paused",
              }}
            />
          )}
        </button>

        <div className="flex-1 min-w-0 flex items-center justify-between gap-2.5">
          {/* Left: App badge + Title + Artist */}
          <div className="min-w-0 flex-1 flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[9px] font-medium uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-white/8 text-white/70 shrink-0">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{
                    backgroundColor: media.isPlaying ? accentHex : "#6b7280",
                  }}
                />
                {formatAppName(media.appId)}
              </span>

              {media.isPlaying && (
                <div className="flex items-end gap-[2.5px] h-3" aria-hidden="true">
                  {bars.map((h, i) => (
                    <span
                      key={i}
                      className="w-[2.5px] h-3 rounded-full origin-bottom transition-transform duration-75"
                      style={{
                        transform: `scaleY(${Math.max(0.18, Math.min(1, h)).toFixed(3)})`,
                        backgroundColor: accentHex,
                        opacity: 0.65 + h * 0.35,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (media.hasSession) {
                  void invoke("open_media_source");
                }
              }}
              data-tip={
                media.hasSession
                  ? `Open ${formatAppName(media.appId)}`
                  : undefined
              }
              className={`min-w-0 w-full text-left flex flex-col focus:outline-none ${
                media.hasSession
                  ? "group cursor-pointer"
                  : "cursor-default"
              }`}
            >
              <div
                className={`text-[13px] font-semibold text-white truncate leading-tight ${
                  media.hasSession
                    ? "group-hover:underline decoration-white/35 underline-offset-2"
                    : ""
                }`}
              >
                {media.hasSession
                  ? media.title || "Playing Media"
                  : "Nothing Playing"}
              </div>
              <div
                className={`text-[10.5px] text-white/55 truncate ${
                  media.hasSession ? "group-hover:text-white/80 transition-colors" : ""
                }`}
              >
                {media.hasSession
                  ? media.artist || media.album || "Active session"
                  : "Play Spotify, YouTube, or any media"}
              </div>
            </button>
          </div>

          {/* Right: Auto-Synced Lyrics Column */}
          {autoLyrics && media.hasSession && (
            <div className="w-[46%] max-w-[244px] shrink-0 max-h-[54px] flex flex-col justify-center text-right overflow-hidden">
              {lyricsLoading ? (
                <div className="text-[10px] text-white/45 truncate">
                  Finding lyrics...
                </div>
              ) : lyrics?.instrumental ? (
                <div className="text-[10px] text-white/50 italic truncate">
                  Instrumental
                </div>
              ) : lyrics && lyrics.synced.length > 0 ? (() => {
                const activeLine = lyrics.synced[Math.max(0, activeLyricIdx)];
                const isLongActive = (activeLine?.text?.length ?? 0) >= 24;
                const nextLine = lyrics.synced[activeLyricIdx + 1];
                return (
                  <div className="flex flex-col gap-0.5 leading-tight">
                    {activeLyricIdx > 0 && !isLongActive && (
                      <div className="text-[9px] text-white/35 truncate">
                        {lyrics.synced[activeLyricIdx - 1]?.text}
                      </div>
                    )}
                    <button
                      onClick={() => {
                        if (!canSeek) return;
                        const target = activeLine?.timeSec ?? 0;
                        void sendControl("seek", target);
                      }}
                      className={`text-right text-[11px] font-semibold leading-[1.2] line-clamp-2 whitespace-normal break-words ${
                        canSeek ? "cursor-pointer hover:brightness-110" : "cursor-default"
                      }`}
                      style={{
                        color: "#ffffff",
                        textShadow: `0 0 10px ${accentHex}66`,
                      }}
                      data-tip={canSeek ? "Live Synced Lyric (click to seek)" : "Live Synced Lyric"}
                      aria-label="Live Synced Lyric"
                    >
                      {activeLine?.text}
                    </button>
                    {nextLine && !isLongActive && (
                      <div className="text-[9px] text-white/45 truncate">
                        {nextLine.text}
                      </div>
                    )}
                  </div>
                );
              })() : lyrics && lyrics.plain.length > 0 ? (
                <div
                  onWheel={(e) => e.stopPropagation()}
                  className="h-full overflow-y-auto text-[9.5px] text-white/65 leading-snug pl-1 text-right"
                >
                  {lyrics.plain.slice(0, 6).join(" · ")}
                </div>
              ) : (
                <div className="text-[9.5px] text-white/35 truncate">
                  No lyrics found
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scrubbable Progress Bar + Controls */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono-num text-white/55 w-8 text-right shrink-0">
            {isLiveStream
              ? displayPos > 0
                ? formatTime(displayPos)
                : "0:00"
              : formatTime(effectivePos)}
          </span>

          <div
            ref={trackRef}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={commitScrub}
            onPointerCancel={commitScrub}
            onWheel={handleTrackWheel}
            className={`flex-1 h-4 flex items-center touch-none group relative ${
              canSeek ? "cursor-pointer" : "cursor-default opacity-65"
            }`}
            data-tip={
              canSeek
                ? "Click, drag, or scroll to seek"
                : isLiveStream
                  ? "Live broadcast stream"
                  : undefined
            }
            aria-label={canSeek ? "Seek timeline" : "Playback progress"}
          >
            {barStyle === "glow" && (
              <div className="w-full h-1.5 group-hover:h-2 rounded-full bg-white/12 transition-[height] duration-150 relative overflow-visible">
                <div className="absolute inset-0 rounded-full overflow-hidden">
                  <div
                    className="w-full h-full rounded-full"
                    style={{
                      transform: `translate3d(-${((1 - progress) * 100).toFixed(2)}%, 0, 0)`,
                      background: `linear-gradient(90deg, ${accentHex}bb, ${accentHex})`,
                    }}
                  />
                </div>
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    transform: `translate3d(-${((1 - progress) * 100).toFixed(2)}%, 0, 0)`,
                  }}
                >
                  <span
                    className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white shadow transition-transform group-hover:scale-110"
                    style={{ boxShadow: `0 0 8px ${accentHex}` }}
                  />
                </div>
              </div>
            )}

            {barStyle === "wavy" && (
              <div className="w-full h-3.5 relative flex items-center">
                {progress < 0.992 && (
                  <div
                    className="h-[2px] rounded-full bg-white/18 absolute top-1/2 -translate-y-1/2 right-0"
                    style={{
                      left: `calc(${(progress * 100).toFixed(2)}% + 4px)`,
                    }}
                  />
                )}
                {progress > 0.002 && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      clipPath: `inset(0 ${((1 - progress) * 100).toFixed(2)}% 0 0)`,
                    }}
                  >
                    <svg
                      viewBox={`0 0 ${svgWidth} 14`}
                      className="w-full h-full block overflow-visible"
                    >
                      <path
                        d={wavyPath}
                        fill="none"
                        stroke={accentHex}
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  </div>
                )}
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3.5px] h-3 group-hover:h-3.5 rounded-full bg-white z-10 pointer-events-none transition-[height] duration-150"
                  style={{
                    left: `${(progress * 100).toFixed(2)}%`,
                    boxShadow: `0 0 8px ${accentHex}`,
                  }}
                />
              </div>
            )}

            {barStyle === "bars" && (
              <div className="w-full h-3.5 relative flex items-center justify-between gap-[2px]">
                {timelineBars.map((amp, i) => {
                  const pctAt = (i + 0.5) / timelineBars.length;
                  const played = pctAt <= progress;
                  return (
                    <span
                      key={i}
                      className="flex-1 rounded-full transition-[height,background-color] duration-100"
                      style={{
                        height: `${Math.max(3, Math.round(amp * 13))}px`,
                        backgroundColor: played
                          ? accentHex
                          : "rgba(255,255,255,0.20)",
                      }}
                    />
                  );
                })}
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-3.5 group-hover:h-4 rounded-full bg-white z-10 pointer-events-none transition-[height] duration-150"
                  style={{
                    left: `${(progress * 100).toFixed(2)}%`,
                    boxShadow: `0 0 8px ${accentHex}`,
                  }}
                />
              </div>
            )}

            {barStyle === "segmented" && (
              <div className="w-full h-1.5 flex items-center gap-1">
                {Array.from({ length: 16 }, (_, i) => {
                  const segStart = i / 16;
                  const segEnd = (i + 1) / 16;
                  const fill = Math.min(
                    1,
                    Math.max(0, (progress - segStart) / (segEnd - segStart))
                  );
                  return (
                    <div
                      key={i}
                      className="flex-1 h-full rounded-full bg-white/12 overflow-hidden"
                    >
                      <div
                        className="w-full h-full rounded-full origin-left"
                        style={{
                          transform: `scaleX(${fill.toFixed(4)})`,
                          backgroundColor: accentHex,
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {isLiveStream ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/35 text-[8.5px] font-bold uppercase tracking-wider text-rose-300 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
              LIVE
            </span>
          ) : (
            <span className="text-[10px] font-mono-num text-white/50 w-8 shrink-0">
              {formatTime(media.durationSec)}
            </span>
          )}
        </div>

        {/* Bottom Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 min-w-0 flex items-center justify-start">
            <button
              onClick={() => void invoke("toggle_mute")}
              onWheel={handleVolWheel}
              className={`flex items-center gap-1 text-[10.5px] text-white/65 hover:text-white px-2 py-0.5 rounded-full hover:bg-white/8 transition cursor-pointer shrink-0 ${volShakeClass}`}
              data-tip="Mute/Unmute · Scroll for volume"
              aria-label="Toggle mute or scroll to adjust volume"
            >
              {systemMuted || systemVolume === 0 ? (
                <VolumeX className="w-3 h-3 text-rose-400" />
              ) : (
                <Volume2 className="w-3 h-3" />
              )}
              <span className="font-mono-num">
                {systemMuted ? "Muted" : `${Math.round(systemVolume)}% vol`}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => void sendControl("shuffle")}
              disabled={!media.hasSession}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                !media.hasSession
                  ? "opacity-35 cursor-not-allowed"
                  : media.isShuffle
                    ? "bg-white/14 cursor-pointer"
                    : "text-white/50 hover:text-white hover:bg-white/8 cursor-pointer"
              }`}
              style={{ color: media.isShuffle ? accentHex : undefined }}
              data-tip="Toggle Shuffle"
              aria-label="Toggle Shuffle"
            >
              <Shuffle className="w-3 h-3" />
            </button>

            <button
              onClick={() => void sendControl("seek_rel", -10)}
              disabled={!canSeek}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                canSeek
                  ? "text-white/70 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer"
                  : "text-white/25 opacity-40 cursor-not-allowed"
              }`}
              data-tip={canSeek ? "Back 10s" : "Seek unavailable"}
              aria-label="Back 10 seconds"
            >
              <RotateCcw className="w-3 h-3" />
            </button>

            <button
              onClick={() => void sendControl("prev")}
              disabled={!media.hasSession}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition ${
                media.hasSession
                  ? "text-white/85 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer"
                  : "text-white/30 opacity-40 cursor-not-allowed"
              }`}
              data-tip="Previous track"
              aria-label="Previous track"
            >
              <SkipBack className="w-3.5 h-3.5 fill-current" />
            </button>

            <button
              onClick={() => void sendControl("toggle")}
              className="w-8 h-8 rounded-full flex items-center justify-center text-slate-950 font-semibold shadow-md hover:brightness-110 active:scale-95 transition cursor-pointer mx-0.5"
              style={{ backgroundColor: accentHex }}
              data-tip={media.isPlaying ? "Pause" : "Play"}
              aria-label={media.isPlaying ? "Pause" : "Play"}
            >
              {media.isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={() => void sendControl("next")}
              disabled={!media.hasSession}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition ${
                media.hasSession
                  ? "text-white/85 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer"
                  : "text-white/30 opacity-40 cursor-not-allowed"
              }`}
              data-tip="Next track"
              aria-label="Next track"
            >
              <SkipForward className="w-3.5 h-3.5 fill-current" />
            </button>

            <button
              onClick={() => void sendControl("seek_rel", 10)}
              disabled={!canSeek}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                canSeek
                  ? "text-white/70 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer"
                  : "text-white/25 opacity-40 cursor-not-allowed"
              }`}
              data-tip={canSeek ? "Forward 10s" : "Seek unavailable"}
              aria-label="Forward 10 seconds"
            >
              <RotateCw className="w-3 h-3" />
            </button>

            <button
              onClick={() => void sendControl("repeat")}
              disabled={!media.hasSession}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                !media.hasSession
                  ? "opacity-35 cursor-not-allowed"
                  : media.repeatMode !== "none"
                    ? "bg-white/14 cursor-pointer"
                    : "text-white/50 hover:text-white hover:bg-white/8 cursor-pointer"
              }`}
              style={{
                color: media.repeatMode !== "none" ? accentHex : undefined,
              }}
              data-tip={`Repeat: ${media.repeatMode}`}
              aria-label={`Repeat: ${media.repeatMode}`}
            >
              {media.repeatMode === "track" ? (
                <Repeat1 className="w-3 h-3" />
              ) : (
                <Repeat className="w-3 h-3" />
              )}
            </button>

            <button
              onClick={cycleRate}
              disabled={!media.hasSession || isLiveStream}
              className={`px-1.5 h-5 rounded-full text-[9.5px] font-mono-num font-semibold transition ${
                !media.hasSession || isLiveStream
                  ? "text-white/25 opacity-40 cursor-not-allowed"
                  : "text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
              }`}
              data-tip={isLiveStream ? "Speed unavailable on live stream" : "Playback speed"}
              aria-label="Playback speed"
            >
              {Number((media.playbackRate || 1).toFixed(2))}x
            </button>
          </div>

          <div className="flex-1 min-w-0" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};

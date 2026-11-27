import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Inbox,
  MousePointerClick,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Timer,
} from "lucide-react";

interface OnboardingTourProps {
  accentHex: string;
  onFinish: () => void;
}

const TOUR_STEPS = [
  {
    title: "Top-Edge Island, Startup & Charging Pulse",
    badge: "Capsule · Notch · Hairline",
    desc: "Seamless Floating Capsule, Top Notch, and Hairline modes with a startup unfold reveal and emerald pulse-grain animation when plugging in your charger.",
    icon: <Sparkles className="w-6 h-6" />,
  },
  {
    title: "Overview Hub, Synced Lyrics & Media",
    badge: "Click Artwork: Play/Pause",
    desc: "See Clock, Weather & Power when idle—or control Spotify & browsers with synced LRC lyrics, 4 progress bar styles, WebGL2 shaders, and 1-click output switching.",
    icon: <ExternalLink className="w-6 h-6" />,
  },
  {
    title: "App Mixer, Hardware HUD & Limit Shake",
    badge: "Scroll Pill: Volume",
    desc: "Control per-app WASAPI volumes, get compact Volume, Caps Lock & Power HUD pills with edge-limit shake feedback, and suppress native Windows volume flyouts.",
    icon: <SlidersHorizontal className="w-6 h-6" />,
  },
  {
    title: "Drop Shelf, Ctrl+V Paste & Wi-Fi QR",
    badge: "Ctrl+V · Screenshot History",
    desc: "Drag files or press Ctrl+V to stash Explorer items and screenshots, inspect clipboard screenshot thumbnails (+ Shelf), ZIP bundles, or send to phone via Wi-Fi QR.",
    icon: <Inbox className="w-6 h-6" />,
  },
  {
    title: "Timers, Stopwatch & Quick Apps",
    badge: "25m Focus · Privacy Dots",
    desc: "Run Focus timers or Stopwatch with live pill countdowns, check local weather, pin quick launch apps, inspect live Mic/Cam privacy dots, or open Webcam Mirror.",
    icon: <Timer className="w-6 h-6" />,
  },
  {
    title: "Magic Shake, Companions & Studio",
    badge: "Alt+Shift+Space · Drag Up",
    desc: "Shake your cursor to toggle, swipe or scroll tabs, choose which collapsed pill indicators show, customize desktop companions & GLSL shaders, or drag up to tray.",
    icon: <MousePointerClick className="w-6 h-6" />,
  },
];

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  accentHex,
  onFinish,
}) => {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const wheelLockRef = useRef(0);
  const item = TOUR_STEPS[step];
  const isLast = step === TOUR_STEPS.length - 1;

  const goTo = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIdx));
      if (clamped === step) return;
      setDir(clamped > step ? 1 : -1);
      setStep(clamped);
    },
    [step]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goTo(step + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(step - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (isLast) {
          onFinish();
        } else {
          goTo(step + 1);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, isLast, onFinish, step]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const now = performance.now();
    if (now - wheelLockRef.current < 180) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      if (Math.abs(e.deltaY) < 12) return;
      wheelLockRef.current = now;
      goTo(step + (e.deltaY > 0 ? 1 : -1));
    } else if (Math.abs(e.deltaX) >= 12) {
      wheelLockRef.current = now;
      goTo(step + (e.deltaX > 0 ? 1 : -1));
    }
  };

  return (
    <div
      onWheel={handleWheel}
      className="flex flex-col justify-between h-full px-1 py-0.5 select-none"
    >
      {/* Top Row: Step Counter + Dots + Skip */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-mono-num"
            style={{
              backgroundColor: `${accentHex}24`,
              color: accentHex,
            }}
          >
            {step + 1}/{TOUR_STEPS.length}
          </span>
          <span className="text-[10px] text-white/45 bg-white/[0.06] border border-white/10 rounded-full px-2 py-0.5 truncate max-w-[175px]">
            {item.badge}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {TOUR_STEPS.map((_, idx) => (
            <button
              key={idx}
              onClick={() => goTo(idx)}
              className="h-1.5 rounded-full transition-all duration-200 cursor-pointer"
              style={{
                width: idx === step ? "16px" : "6px",
                backgroundColor:
                  idx === step ? accentHex : "rgba(255, 255, 255, 0.28)",
              }}
              aria-label={`Step ${idx + 1}`}
            />
          ))}
        </div>

        <button
          onClick={onFinish}
          className="text-[11px] font-medium text-white/55 hover:text-white transition cursor-pointer px-1.5 active:scale-95"
        >
          Skip
        </button>
      </div>

      {/* Middle Slide Content */}
      <div
        key={step}
        className={`flex items-center gap-3.5 px-2 ${
          dir > 0 ? "tour-slide-next" : "tour-slide-prev"
        }`}
      >
        <div
          className="tour-icon-pop w-12 h-12 rounded-full flex items-center justify-center shrink-0 border-2 shadow-lg"
          style={{
            borderColor: accentHex,
            backgroundColor: `${accentHex}18`,
            color: accentHex,
            boxShadow: `0 0 22px -6px ${accentHex}75`,
          }}
        >
          {item.icon}
        </div>
        <div className="min-w-0">
          <div className="text-[14.5px] font-bold text-white leading-tight truncate">
            {item.title}
          </div>
          <p className="text-[11px] text-white/75 leading-snug mt-1">
            {item.desc}
          </p>
        </div>
      </div>

      {/* Footer Nav Buttons */}
      <div className="flex items-center justify-between pt-0.5">
        <button
          onClick={() => goTo(step - 1)}
          disabled={step === 0}
          className={`px-3 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 transition border ${
            step === 0
              ? "opacity-35 cursor-not-allowed bg-white/5 border-white/10 text-white/50"
              : "bg-white/10 hover:bg-white/18 border-white/15 text-white cursor-pointer active:scale-95"
          }`}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>

        <span className="text-[9.5px] text-white/35 hidden sm:inline">
          ← → keys or scroll
        </span>

        <div className="flex items-center gap-1.5">
          {isLast && (
            <button
              onClick={() => {
                void invoke("open_settings_window", { section: null });
                onFinish();
              }}
              className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/8 hover:bg-white/15 border border-white/12 text-white/80 hover:text-white flex items-center gap-1 transition cursor-pointer active:scale-95"
            >
              <Settings className="w-3 h-3" />
              Settings
            </button>
          )}
          <button
            onClick={() => {
              if (isLast) {
                onFinish();
              } else {
                goTo(step + 1);
              }
            }}
            className="px-3.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer hover:brightness-110 active:scale-95 shadow-md text-slate-950"
            style={{
              backgroundColor: isLast ? "rgba(255,255,255,0.16)" : accentHex,
              color: isLast ? "#ffffff" : "#020617",
              border: isLast ? "1px solid rgba(255,255,255,0.22)" : undefined,
            }}
          >
            {isLast ? "Finish Tour" : "Next"}
            {!isLast && <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};

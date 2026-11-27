import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { SystemState } from "../types";
import type { WeatherInfo } from "../utils/weather";
import { WeatherGlyph } from "./WidgetsView";

interface IdleHomeViewProps {
  system: SystemState;
  weather: WeatherInfo | null;
  showWeather: boolean;
  accentHex: string;
  onRefreshWeather: () => void;
}

export const IdleHomeView: React.FC<IdleHomeViewProps> = ({
  system,
  weather,
  showWeather,
  accentHex,
  onRefreshWeather,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const timeMain = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const secStr = now.getSeconds().toString().padStart(2, "0");
  const dateStr = now.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  const pct =
    system.batteryPercent !== null
      ? Math.min(100, Math.max(0, system.batteryPercent))
      : 100;
  const fillColor = system.isCharging
    ? "#34d399"
    : pct <= 20
      ? "#f87171"
      : pct <= 45
        ? "#fbbf24"
        : accentHex;

  return (
    <div className="grid grid-cols-12 gap-2 h-full min-h-0">
      {/* Live Time & Date */}
      <div
        className={`${
          showWeather ? "col-span-5" : "col-span-7"
        } glass-card rounded-2xl px-3.5 py-2.5 flex flex-col justify-between min-h-0`}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wider text-white/45">
            Local Time
          </span>
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: accentHex }}
          />
        </div>

        <div className="flex items-baseline gap-1 min-w-0">
          <span className="text-[26px] font-bold font-mono-num tracking-tight text-white leading-none truncate">
            {timeMain}
          </span>
          <span className="text-xs font-mono-num text-white/45 shrink-0">
            :{secStr}
          </span>
        </div>

        <div className="text-[11px] font-medium text-white/60 truncate">
          {dateStr}
        </div>
      </div>

      {/* Weather Card (when enabled in Settings) */}
      {showWeather && (
        <button
          onClick={onRefreshWeather}
          className="col-span-4 glass-card glass-card-hover rounded-2xl px-3 py-2.5 flex flex-col justify-between text-left min-h-0 cursor-pointer transition"
          data-tip="Refresh local weather"
          aria-label="Refresh local weather"
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-medium uppercase tracking-wider text-white/45 truncate">
              {weather?.city || "Weather"}
            </span>
            <RefreshCw className="w-2.5 h-2.5 text-white/35 shrink-0" />
          </div>

          {weather ? (
            <>
              <div className="flex items-center gap-2">
                <WeatherGlyph kind={weather.kind} className="w-6 h-6 shrink-0" />
                <span className="text-2xl font-bold font-mono-num text-white leading-none">
                  {weather.tempC}°
                </span>
              </div>
              <div className="text-[11px] text-white/60 truncate">
                {weather.label}
              </div>
            </>
          ) : (
            <div className="text-[11px] text-white/45">Fetching...</div>
          )}
        </button>
      )}

      {/* Animated Battery Power Card */}
      <div
        className={`${
          showWeather ? "col-span-3" : "col-span-5"
        } glass-card rounded-2xl px-3 py-2.5 flex flex-col justify-between min-h-0`}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wider text-white/45">
            Power
          </span>
          {system.isCharging && (
            <span
              className={`w-1.5 h-1.5 rounded-full bg-emerald-400 ${
                system.batteryPercent !== null && system.batteryPercent < 100
                  ? "pulse-soft"
                  : ""
              }`}
            />
          )}
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <svg
            viewBox="0 0 28 16"
            className={`w-7 h-4 shrink-0 ${
              system.isCharging ? "battery-charge-anim" : ""
            }`}
          >
            <rect
              x="1.2"
              y="1.8"
              width="22"
              height="12.4"
              rx="3"
              fill="rgba(255,255,255,0.04)"
              stroke={
                system.isCharging ? "#34d399" : "rgba(255,255,255,0.5)"
              }
              strokeWidth="1.5"
            />
            <rect
              x="24.2"
              y="5.2"
              width="2.2"
              height="5.6"
              rx="1"
              fill={system.isCharging ? "#34d399" : "rgba(255,255,255,0.45)"}
            />
            <rect
              x="3.2"
              y="3.8"
              width={18}
              height="8.4"
              rx="1.6"
              fill={fillColor}
              style={{
                transformBox: "fill-box",
                transformOrigin: "left center",
                transform: `scaleX(${Math.max(0.12, pct / 100).toFixed(3)})`,
                transition: "transform 400ms ease",
              }}
            />
            {system.isCharging && (
              <path
                d="M13.2 3L9.4 8.2H12.2L11.3 13L15.1 7.8H12.3L13.2 3Z"
                fill="#022c22"
              />
            )}
          </svg>
          <span
            className={`text-xl font-bold font-mono-num leading-none ${
              system.isCharging ? "text-emerald-300" : "text-white"
            }`}
          >
            {system.batteryPercent !== null ? `${system.batteryPercent}%` : "AC"}
          </span>
        </div>

        <div
          className={`text-[10.5px] font-medium truncate ${
            system.isCharging ? "text-emerald-300/90" : "text-white/55"
          }`}
        >
          {system.isCharging
            ? "Charging"
            : system.batteryPercent !== null && system.batteryPercent <= 20
              ? "Low Battery"
              : "On Battery"}
        </div>
      </div>
    </div>
  );
};

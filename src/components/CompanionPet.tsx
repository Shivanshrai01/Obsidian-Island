import React, { useId } from "react";
import type { CompanionPet as CompanionKind } from "../types";
import type { PetMood } from "../utils/useCompanionBehavior";

export interface CompanionPetProps {
  pet: CompanionKind;
  compact?: boolean;
  sizePx?: number;
  mood?: PetMood;
  facing?: "left" | "right";
  isBlinking?: boolean;
  isWalking?: boolean;
  hasBluetooth?: boolean;
  isCharging?: boolean;
  batteryLow?: boolean;
  accentHex?: string;
  showGroundShadow?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  title?: string;
}

function MoodFloaters({
  mood,
  isCharging,
  batteryLow,
  accentHex,
  compact,
}: {
  mood: PetMood;
  isCharging: boolean;
  batteryLow: boolean;
  accentHex: string;
  compact: boolean;
}) {
  if (compact) {
    return (
      <>
        {mood === "petted" && (
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2.5 h-2.5 absolute top-0 -right-1 text-rose-400 pointer-events-none"
            fill="currentColor"
          >
            <path d="M6 10.6C6 10.6 1.2 7.5 1.2 4.2C1.2 2.6 2.5 1.4 4 1.4C4.9 1.4 5.6 1.8 6 2.5C6.4 1.8 7.1 1.4 8 1.4C9.5 1.4 10.8 2.6 10.8 4.2C10.8 7.5 6 10.6 6 10.6Z" />
          </svg>
        )}
        {mood === "startled" && (
          <span className="absolute top-0 right-0 text-[9px] font-extrabold leading-none text-amber-300 pointer-events-none">
            !
          </span>
        )}
        {mood === "sleeping" && (
          <span className="pet-floater absolute top-0 right-0 text-[7px] font-bold leading-none text-sky-300/90 pointer-events-none">
            Z
          </span>
        )}
        {mood === "grooving" && (
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2 h-2 absolute top-0 -right-0.5 pointer-events-none"
            fill={accentHex}
          >
            <path d="M8.5 1.5V8.2A2 2 0 1 1 7.3 6.4V3.4L4.2 4.2V9A2 2 0 1 1 3 7.2V3.2L8.5 1.5Z" />
          </svg>
        )}
        {isCharging && mood === "idle" && (
          <span
            className="absolute bottom-0 right-0 w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_4px_#34d399] pointer-events-none"
            aria-label="Charging"
          />
        )}
        {!isCharging && batteryLow && mood !== "startled" && (
          <span
            className="absolute top-0 left-0 w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse pointer-events-none"
            aria-label="Low battery"
          />
        )}
      </>
    );
  }

  return (
    <>
      {mood === "sleeping" && (
        <div className="absolute -top-1.5 right-0 pointer-events-none flex items-center gap-0.5">
          <span className="pet-floater text-[8px] font-bold tracking-tight text-sky-200/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            z
          </span>
          <span
            className="pet-floater text-[10px] font-bold tracking-tight text-sky-300/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
            style={{ animationDelay: "0.45s" }}
          >
            Z
          </span>
        </div>
      )}

      {mood === "petted" && (
        <div className="absolute -top-2 inset-x-0 flex justify-center items-center gap-0.5 pointer-events-none">
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2.5 h-2.5 text-rose-400 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
            fill="currentColor"
          >
            <path d="M6 10.6C6 10.6 1.2 7.5 1.2 4.2C1.2 2.6 2.5 1.4 4 1.4C4.9 1.4 5.6 1.8 6 2.5C6.4 1.8 7.1 1.4 8 1.4C9.5 1.4 10.8 2.6 10.8 4.2C10.8 7.5 6 10.6 6 10.6Z" />
          </svg>
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2 h-2 text-pink-300"
            style={{ animationDelay: "0.35s" }}
            fill="currentColor"
          >
            <path d="M6 10.6C6 10.6 1.2 7.5 1.2 4.2C1.2 2.6 2.5 1.4 4 1.4C4.9 1.4 5.6 1.8 6 2.5C6.4 1.8 7.1 1.4 8 1.4C9.5 1.4 10.8 2.6 10.8 4.2C10.8 7.5 6 10.6 6 10.6Z" />
          </svg>
        </div>
      )}

      {mood === "celebrating" && (
        <div className="absolute -top-2 inset-x-0 flex justify-between px-0.5 pointer-events-none">
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2.5 h-2.5 text-amber-300 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
            fill="currentColor"
          >
            <path d="M6 0.8L7.3 4.7L11.2 6L7.3 7.3L6 11.2L4.7 7.3L0.8 6L4.7 4.7Z" />
          </svg>
          <svg
            viewBox="0 0 12 12"
            className="pet-floater w-2 h-2"
            style={{ color: accentHex, animationDelay: "0.3s" }}
            fill="currentColor"
          >
            <path d="M6 0.8L7.3 4.7L11.2 6L7.3 7.3L6 11.2L4.7 7.3L0.8 6L4.7 4.7Z" />
          </svg>
        </div>
      )}

      {mood === "grooving" && (
        <svg
          viewBox="0 0 12 12"
          className="pet-floater w-2.5 h-2.5 absolute -top-1.5 right-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] pointer-events-none"
          fill={accentHex}
        >
          <path d="M8.5 1.5V8.2A2 2 0 1 1 7.3 6.4V3.4L4.2 4.2V9A2 2 0 1 1 3 7.2V3.2L8.5 1.5Z" />
        </svg>
      )}

      {mood === "startled" && (
        <span className="absolute -top-2 right-0.5 text-[11px] font-extrabold leading-none text-amber-300 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] pointer-events-none animate-pulse">
          !
        </span>
      )}

      {isCharging && mood !== "startled" && mood !== "petted" && (
        <svg
          viewBox="0 0 12 12"
          className="w-2.5 h-2.5 absolute bottom-0 -right-1 text-emerald-400 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] pointer-events-none"
          fill="currentColor"
        >
          <title>Charging</title>
          <path d="M6.8 0.8L2.2 6.6H5.6L4.9 11.2L9.8 5.2H6.4L6.8 0.8Z" />
        </svg>
      )}

      {!isCharging && batteryLow && mood !== "startled" && (
        <span
          className="absolute -top-1 left-0 w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_5px_#fbbf24] animate-pulse pointer-events-none"
          aria-label="Low battery"
        />
      )}
    </>
  );
}

function HeadphonesOverlay({
  cx,
  yBand,
  yCup,
  radiusX,
  accentHex,
}: {
  cx: number;
  yBand: number;
  yCup: number;
  radiusX: number;
  accentHex: string;
}) {
  return (
    <g pointerEvents="none">
      <path
        d={`M ${cx - radiusX} ${yCup} C ${cx - radiusX} ${yBand}, ${cx + radiusX} ${yBand}, ${cx + radiusX} ${yCup}`}
        fill="none"
        stroke="#1e293b"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d={`M ${cx - radiusX} ${yCup} C ${cx - radiusX} ${yBand + 0.6}, ${cx + radiusX} ${yBand + 0.6}, ${cx + radiusX} ${yCup}`}
        fill="none"
        stroke="#475569"
        strokeWidth="0.7"
        strokeLinecap="round"
      />
      <rect
        x={cx - radiusX - 1.9}
        y={yCup - 2.4}
        width="3.2"
        height="5.2"
        rx="1.5"
        fill="#0f172a"
        stroke="#334155"
        strokeWidth="0.6"
      />
      <rect
        x={cx - radiusX - 1.1}
        y={yCup - 1.2}
        width="1.3"
        height="2.8"
        rx="0.65"
        fill={accentHex}
      />
      <rect
        x={cx + radiusX - 1.3}
        y={yCup - 2.4}
        width="3.2"
        height="5.2"
        rx="1.5"
        fill="#0f172a"
        stroke="#334155"
        strokeWidth="0.6"
      />
      <rect
        x={cx + radiusX - 0.2}
        y={yCup - 1.2}
        width="1.3"
        height="2.8"
        rx="0.65"
        fill={accentHex}
      />
    </g>
  );
}

function renderAnimalEyes(
  leftX: number,
  rightX: number,
  y: number,
  mood: PetMood,
  isBlinking: boolean,
  eyeColor = "#0f172a"
) {
  if (mood === "sleeping") {
    return (
      <g>
        <path
          d={`M ${leftX - 1.7} ${y} Q ${leftX} ${y + 1.3} ${leftX + 1.7} ${y}`}
          fill="none"
          stroke={eyeColor}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d={`M ${rightX - 1.7} ${y} Q ${rightX} ${y + 1.3} ${rightX + 1.7} ${y}`}
          fill="none"
          stroke={eyeColor}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (mood === "petted" || mood === "celebrating") {
    return (
      <g>
        <path
          d={`M ${leftX - 1.7} ${y + 0.5} Q ${leftX} ${y - 1.5} ${leftX + 1.7} ${y + 0.5}`}
          fill="none"
          stroke={eyeColor}
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <path
          d={`M ${rightX - 1.7} ${y + 0.5} Q ${rightX} ${y - 1.5} ${rightX + 1.7} ${y + 0.5}`}
          fill="none"
          stroke={eyeColor}
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (mood === "startled") {
    return (
      <g>
        <circle cx={leftX} cy={y} r="2.2" fill="#ffffff" stroke={eyeColor} strokeWidth="0.7" />
        <circle cx={leftX + 0.2} cy={y} r="0.95" fill={eyeColor} />
        <circle cx={rightX} cy={y} r="2.2" fill="#ffffff" stroke={eyeColor} strokeWidth="0.7" />
        <circle cx={rightX + 0.2} cy={y} r="0.95" fill={eyeColor} />
      </g>
    );
  }
  if (isBlinking) {
    return (
      <g>
        <line
          x1={leftX - 1.6}
          y1={y + 0.2}
          x2={leftX + 1.6}
          y2={y + 0.2}
          stroke={eyeColor}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <line
          x1={rightX - 1.6}
          y1={y + 0.2}
          x2={rightX + 1.6}
          y2={y + 0.2}
          stroke={eyeColor}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </g>
    );
  }

  return (
    <g>
      <ellipse cx={leftX} cy={y} rx="1.65" ry="1.85" fill={eyeColor} />
      <circle cx={leftX - 0.5} cy={y - 0.65} r="0.62" fill="#ffffff" />
      <circle cx={leftX + 0.5} cy={y + 0.55} r="0.3" fill="#ffffff" opacity="0.7" />
      <ellipse cx={rightX} cy={y} rx="1.65" ry="1.85" fill={eyeColor} />
      <circle cx={rightX - 0.5} cy={y - 0.65} r="0.62" fill="#ffffff" />
      <circle cx={rightX + 0.5} cy={y + 0.55} r="0.3" fill="#ffffff" opacity="0.7" />
    </g>
  );
}

export const CompanionPet: React.FC<CompanionPetProps> = ({
  pet,
  compact = false,
  sizePx,
  mood = "idle",
  facing = "right",
  isBlinking = false,
  isWalking = false,
  hasBluetooth = false,
  isCharging = false,
  batteryLow = false,
  accentHex = "#34d399",
  showGroundShadow = false,
  onClick,
  onMouseEnter,
  onMouseLeave,
  title,
}) => {
  const uid = useId().replace(/:/g, "_");
  if (pet === "none") return null;

  const px = sizePx ?? (compact ? 22 : 28);
  const btLed = hasBluetooth ? "#22c55e" : accentHex;

  const motionClass =
    mood === "startled"
      ? "pet-startle"
      : mood === "celebrating"
        ? "pet-celebrate"
        : mood === "sleeping"
          ? "pet-sleep"
          : mood === "grooving"
            ? "pet-groove"
            : mood === "walking" || isWalking
              ? pet === "bunny"
                ? "pet-hop"
                : "pet-walk"
              : "";

  const tailClass =
    mood === "petted" || mood === "celebrating" || mood === "grooving" || isWalking
      ? "pet-tail-fast"
      : mood === "sleeping"
        ? ""
        : "pet-tail";

  const pawAClass = isWalking && pet !== "bunny" ? "pet-paw-a" : "";
  const pawBClass = isWalking && pet !== "bunny" ? "pet-paw-b" : "";
  const sleepSinkY = mood === "sleeping" ? 1.8 : 0;
  const flipTransform =
    facing === "left" ? "translate(44, 0) scale(-1, 1)" : undefined;

  const renderSvgContent = () => {
    switch (pet) {
      case "mochi":
        return (
          <>
            <defs>
              <linearGradient id={`${uid}_fur`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="68%" stopColor="#e2e8f0" />
                <stop offset="100%" stopColor="#cbd5e1" />
              </linearGradient>
              <linearGradient id={`${uid}_ear`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fda4af" />
                <stop offset="100%" stopColor="#fb7185" />
              </linearGradient>
            </defs>

            <g transform={flipTransform}>
              <g transform={`translate(0, ${sleepSinkY})`}>
                {/* Curved Cat Tail */}
                <g className={tailClass}>
                  <path
                    d={
                      mood === "sleeping"
                        ? "M 13 35 C 9 35, 7 32, 10 30"
                        : "M 14 33 C 7 32, 6 24, 10 20.5"
                    }
                    fill="none"
                    stroke="#cbd5e1"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={mood === "sleeping" ? 10 : 10}
                    cy={mood === "sleeping" ? 30 : 20.5}
                    r="1.4"
                    fill="#f8fafc"
                  />
                </g>

                {/* Back Paw */}
                <g className={pawBClass}>
                  <ellipse cx="17" cy="36.2" rx="2.6" ry="2.8" fill="#cbd5e1" />
                  <ellipse cx="17.3" cy="38.2" rx="2.2" ry="1.3" fill="#ffffff" />
                </g>

                {/* Plump Cat Torso */}
                <ellipse
                  cx="21"
                  cy="30.5"
                  rx="8.4"
                  ry="6.6"
                  fill={`url(#${uid}_fur)`}
                  stroke="#94a3b8"
                  strokeOpacity="0.32"
                  strokeWidth="0.6"
                />
                {/* Soft Belly Cream Patch */}
                <ellipse cx="23.5" cy="31.5" rx="4.5" ry="4.4" fill="#fff1f2" opacity="0.85" />

                {/* Front Paws */}
                <g className={pawAClass}>
                  <rect x="20.2" y="32.5" width="3.1" height="5.4" rx="1.5" fill="#e2e8f0" />
                  <ellipse cx="21.9" cy="38.1" rx="2.1" ry="1.2" fill="#ffffff" />
                  <rect x="25.2" y="32.6" width="3.1" height="5.3" rx="1.5" fill="#f1f5f9" />
                  <ellipse cx="26.9" cy="38.1" rx="2.1" ry="1.2" fill="#ffffff" />
                </g>

                {/* Collar + Gold Bell */}
                <path
                  d="M 16.5 24.4 Q 24 26.2 30.2 24.1"
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <circle cx="25.2" cy="25.7" r="1.55" fill="#fbbf24" stroke="#b45309" strokeWidth="0.45" />
                <circle cx="24.8" cy="25.2" r="0.45" fill="#fef3c7" />

                {/* Cat Head */}
                <path
                  d="M 14 14.5 L 15.2 6.8 L 20.6 11.2 Q 24 10.6 27.4 11.2 L 32.5 6.8 L 33.4 14.5 C 35 19 33.2 24.6 23.8 24.6 C 14.5 24.6 12.6 19 14 14.5 Z"
                  fill={`url(#${uid}_fur)`}
                  stroke="#94a3b8"
                  strokeOpacity="0.32"
                  strokeWidth="0.6"
                />
                {/* Inner Ears */}
                <path d="M 15.7 13.3 L 16.3 8.8 L 19.6 11.6 Z" fill={`url(#${uid}_ear)`} />
                <path d="M 31.8 13.3 L 31.3 8.8 L 28.0 11.6 Z" fill={`url(#${uid}_ear)`} />
                {/* Subtle Forehead Tabby Stripes */}
                <path d="M 22.8 11.5 V 13.3 M 24.4 11.2 V 13.5 M 26 11.5 V 13.3" stroke="#94a3b8" strokeOpacity="0.55" strokeWidth="0.9" strokeLinecap="round" />

                {/* Rosy Cheeks & Whiskers */}
                <ellipse cx="17.8" cy="20" rx="1.8" ry="1.0" fill="#fda4af" opacity="0.65" />
                <ellipse cx="30.6" cy="20" rx="1.8" ry="1.0" fill="#fda4af" opacity="0.65" />
                <path
                  d="M 12.2 18.6 L 16.2 19.2 M 12.4 20.6 L 16.2 20.3 M 32.2 19.2 L 36.2 18.6 M 32.2 20.3 L 35.8 20.6"
                  stroke="#94a3b8"
                  strokeWidth="0.7"
                  strokeLinecap="round"
                  opacity="0.75"
                />

                {/* Eyes */}
                {renderAnimalEyes(20.6, 28.1, 17.6, mood, isBlinking, "#0f172a")}

                {/* Nose & Mouth */}
                <path d="M 23.6 19.2 L 24.6 20.2 L 25.6 19.2 Z" fill="#fb7185" />
                {mood === "startled" ? (
                  <circle cx="24.6" cy="21.5" r="0.95" fill="#fb7185" />
                ) : mood === "petted" || mood === "celebrating" ? (
                  <path
                    d="M 22.8 20.9 Q 24.6 22.8 26.4 20.9"
                    fill="none"
                    stroke="#64748b"
                    strokeWidth="1.05"
                    strokeLinecap="round"
                  />
                ) : (
                  <path
                    d="M 23.1 21.1 Q 23.8 21.9 24.6 21.1 Q 25.4 21.9 26.1 21.1"
                    fill="none"
                    stroke="#64748b"
                    strokeWidth="0.95"
                    strokeLinecap="round"
                  />
                )}

                {hasBluetooth && (
                  <HeadphonesOverlay
                    cx={24}
                    yBand={8.5}
                    yCup={16.5}
                    radiusX={10.2}
                    accentHex={btLed}
                  />
                )}
              </g>
            </g>
          </>
        );

      case "shiba":
        return (
          <>
            <defs>
              <linearGradient id={`${uid}_coat`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" />
                <stop offset="65%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
              <linearGradient id={`${uid}_cream`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fffbeb" />
                <stop offset="100%" stopColor="#fde68a" />
              </linearGradient>
            </defs>

            <g transform={flipTransform}>
              <g transform={`translate(0, ${sleepSinkY})`}>
                {/* Signature Curled Cinnamon-Roll Tail */}
                <g className={tailClass}>
                  <path
                    d="M 13.5 31 C 7.5 30, 6.5 22, 11.5 20.5 C 14.8 19.6, 16.8 22.8, 14.3 25"
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="3.8"
                    strokeLinecap="round"
                  />
                  <circle cx="13.8" cy="23.5" r="1.7" fill="#fef3c7" />
                </g>

                {/* Back Paw */}
                <g className={pawBClass}>
                  <rect x="15.2" y="32.5" width="3.2" height="5.2" rx="1.5" fill="#d97706" />
                  <ellipse cx="16.9" cy="38.1" rx="2.1" ry="1.2" fill="#fef3c7" />
                </g>

                {/* Shiba Body */}
                <ellipse
                  cx="20.6"
                  cy="30.6"
                  rx="8.6"
                  ry="6.4"
                  fill={`url(#${uid}_coat)`}
                  stroke="#92400e"
                  strokeOpacity="0.25"
                  strokeWidth="0.6"
                />
                {/* Cream Urajiro Chest */}
                <ellipse cx="25.2" cy="30.8" rx="4.2" ry="4.9" fill={`url(#${uid}_cream)`} />

                {/* Front Paws */}
                <g className={pawAClass}>
                  <rect x="20.6" y="32.5" width="3.1" height="5.4" rx="1.5" fill="#f59e0b" />
                  <ellipse cx="22.3" cy="38.1" rx="2" ry="1.2" fill="#fffbeb" />
                  <rect x="25.5" y="32.5" width="3.1" height="5.4" rx="1.5" fill="#fbbf24" />
                  <ellipse cx="27.2" cy="38.1" rx="2" ry="1.2" fill="#fffbeb" />
                </g>

                {/* Red Bandana Collar */}
                <path
                  d="M 16.5 24.4 Q 24 26.8 30.8 24.1 L 25.5 27.6 Z"
                  fill="#ef4444"
                  stroke="#b91c1c"
                  strokeWidth="0.5"
                />

                {/* Shiba Head + Fluffy Cheeks */}
                <path
                  d="M 14.5 14 L 15.2 6.8 L 20.5 11 Q 24.4 10.3 28.2 11 L 32.8 6.8 L 33.4 14 C 35.5 18.2 33.4 24.4 24.4 24.6 C 15.4 24.8 12.6 18.8 14.5 14 Z"
                  fill={`url(#${uid}_coat)`}
                />
                {/* Inner Dark Ears */}
                <path d="M 16 12.8 L 16.5 8.8 L 19.6 11.4 Z" fill="#92400e" />
                <path d="M 32 12.8 L 31.5 8.8 L 28.4 11.4 Z" fill="#92400e" />

                {/* Classic Shiba Urajiro White Mask */}
                <path
                  d="M 15.5 19.2 C 16.4 16.6, 20 17.8, 22.4 18.4 C 24 18.8, 26.8 17.2, 29.8 17.8 C 32.2 18.2, 33.4 21.4, 29.8 23.6 C 26.2 25.2, 18.8 24.8, 15.5 19.2 Z"
                  fill={`url(#${uid}_cream)`}
                />
                {/* Cream Eyebrow Spots (Ma-yu) */}
                <ellipse cx="20.6" cy="14.2" rx="1.2" ry="0.75" fill="#fef3c7" />
                <ellipse cx="28.2" cy="14.2" rx="1.2" ry="0.75" fill="#fef3c7" />

                {/* Eyes */}
                {renderAnimalEyes(20.6, 28.2, 17, mood, isBlinking, "#1e293b")}

                {/* Black Nose & Tongue */}
                <ellipse cx="24.8" cy="19.3" rx="1.7" ry="1.15" fill="#0f172a" />
                <ellipse cx="24.4" cy="18.9" rx="0.5" ry="0.25" fill="#64748b" />
                {mood === "grooving" || mood === "petted" || mood === "celebrating" ? (
                  <>
                    <path
                      d="M 23.2 21 Q 24.8 22.4 26.4 21"
                      fill="none"
                      stroke="#78350f"
                      strokeWidth="0.95"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 24.1 21.5 C 24.1 23.4, 25.9 23.4, 25.9 21.5 Z"
                      fill="#fb7185"
                    />
                  </>
                ) : (
                  <path
                    d="M 23.4 21 Q 24.1 21.8 24.8 21.1 Q 25.5 21.8 26.2 21"
                    fill="none"
                    stroke="#78350f"
                    strokeWidth="0.9"
                    strokeLinecap="round"
                  />
                )}

                {hasBluetooth && (
                  <HeadphonesOverlay
                    cx={24}
                    yBand={8.5}
                    yCup={16.5}
                    radiusX={10.3}
                    accentHex={btLed}
                  />
                )}
              </g>
            </g>
          </>
        );

      case "cyberbot":
        return (
          <>
            <defs>
              <linearGradient id={`${uid}_metal`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#e2e8f0" />
                <stop offset="55%" stopColor="#94a3b8" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>
              <linearGradient id={`${uid}_visor`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0f172a" />
                <stop offset="100%" stopColor="#020617" />
              </linearGradient>
              <radialGradient id={`${uid}_hover`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor={btLed} stopOpacity="0.85" />
                <stop offset="100%" stopColor={btLed} stopOpacity="0" />
              </radialGradient>
            </defs>

            <g transform={flipTransform}>
              <g transform={`translate(0, ${sleepSinkY + 2.5})`}>
                {/* Hover Plasma Glow */}
                <ellipse
                  cx="22"
                  cy="38.2"
                  rx="7.5"
                  ry="2.2"
                  fill={`url(#${uid}_hover)`}
                  opacity={mood === "sleeping" ? 0.25 : 0.9}
                />

                {/* Dual Antennas */}
                <line x1="17" y1="10" x2="15" y2="5.5" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
                <circle
                  cx="15"
                  cy="5"
                  r="1.45"
                  fill={mood === "startled" ? "#fb7185" : mood === "petted" ? "#f472b6" : btLed}
                />
                <line x1="27" y1="10" x2="29" y2="5.5" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
                <circle
                  cx="29"
                  cy="5"
                  r="1.45"
                  fill={mood === "startled" ? "#fb7185" : mood === "petted" ? "#f472b6" : btLed}
                />

                {/* Articulated Side Thruster Arms */}
                <g className={pawBClass}>
                  <rect x="11.2" y="25.5" width="3.2" height="7" rx="1.6" fill="#64748b" />
                </g>

                {/* Torso Chassis + Energy Core */}
                <rect
                  x="14.5"
                  y="24.2"
                  width="15"
                  height="11.2"
                  rx="4.6"
                  fill={`url(#${uid}_metal)`}
                  stroke="#334155"
                  strokeWidth="0.6"
                />
                <rect x="17" y="26.4" width="10" height="6.8" rx="2.5" fill="#1e293b" />
                <circle
                  cx="22"
                  cy="29.8"
                  r="2.1"
                  fill={
                    mood === "startled"
                      ? "#fb7185"
                      : isCharging
                        ? "#34d399"
                        : batteryLow
                          ? "#fbbf24"
                          : btLed
                  }
                />
                <circle cx="22" cy="29.8" r="0.9" fill="#ffffff" opacity="0.8" />

                <g className={pawAClass}>
                  <rect x="29.6" y="25.5" width="3.2" height="7" rx="1.6" fill="#94a3b8" />
                </g>

                {/* Rounded Metallic Head Shell */}
                <rect
                  x="11"
                  y="9.2"
                  width="22"
                  height="15.8"
                  rx="6.8"
                  fill={`url(#${uid}_metal)`}
                  stroke="#f8fafc"
                  strokeOpacity="0.35"
                  strokeWidth="0.6"
                />

                {/* Glass Visor Faceplate */}
                <rect x="13.5" y="12.2" width="17" height="9.8" rx="4.2" fill={`url(#${uid}_visor)`} />
                {/* Diagonal Glass Sheen */}
                <path d="M 15.5 13.4 L 18.5 13.4 L 15.8 18.5 L 14.5 18.5 Z" fill="#ffffff" opacity="0.12" />

                {/* Visor Dynamic LED Eyes */}
                {mood === "sleeping" ? (
                  <g stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" opacity="0.5">
                    <line x1="16.5" y1="17.2" x2="19.8" y2="17.2" />
                    <line x1="24.2" y1="17.2" x2="27.5" y2="17.2" />
                  </g>
                ) : mood === "petted" || mood === "celebrating" ? (
                  <g fill="none" stroke="#f472b6" strokeWidth="1.5" strokeLinecap="round">
                    <path d="M 16.5 17.8 Q 18.2 15.2 19.9 17.8" />
                    <path d="M 24.1 17.8 Q 25.8 15.2 27.5 17.8" />
                  </g>
                ) : mood === "startled" ? (
                  <g stroke="#fb7185" strokeWidth="1.6" strokeLinecap="round">
                    <line x1="18.2" y1="15.2" x2="18.2" y2="18" />
                    <circle cx="18.2" cy="19.6" r="0.7" fill="#fb7185" />
                    <line x1="25.8" y1="15.2" x2="25.8" y2="18" />
                    <circle cx="25.8" cy="19.6" r="0.7" fill="#fb7185" />
                  </g>
                ) : mood === "grooving" ? (
                  /* Equalizer Bars Inside Visor */
                  <g fill={btLed}>
                    <rect x="16.2" y="16.5" width="1.7" height="3.2" rx="0.7" />
                    <rect x="18.8" y="14.6" width="1.7" height="5.1" rx="0.7" />
                    <rect x="21.4" y="15.4" width="1.7" height="4.3" rx="0.7" />
                    <rect x="24.0" y="14.2" width="1.7" height="5.5" rx="0.7" />
                    <rect x="26.6" y="16.0" width="1.7" height="3.7" rx="0.7" />
                  </g>
                ) : isBlinking ? (
                  <g stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round">
                    <line x1="16.4" y1="17.1" x2="19.8" y2="17.1" />
                    <line x1="24.2" y1="17.1" x2="27.6" y2="17.1" />
                  </g>
                ) : (
                  <g fill="#38bdf8">
                    <rect x="16.5" y="15.1" width="3.1" height="4.2" rx="1.4" />
                    <rect x="24.4" y="15.1" width="3.1" height="4.2" rx="1.4" />
                    <circle cx="17.5" cy="16.1" r="0.55" fill="#e0f2fe" />
                    <circle cx="25.4" cy="16.1" r="0.55" fill="#e0f2fe" />
                  </g>
                )}

                {hasBluetooth && (
                  <HeadphonesOverlay
                    cx={22}
                    yBand={7.6}
                    yCup={16.8}
                    radiusX={11.5}
                    accentHex={btLed}
                  />
                )}
              </g>
            </g>
          </>
        );

      case "bunny":
        return (
          <>
            <defs>
              <linearGradient id={`${uid}_bunny`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="72%" stopColor="#f1f5f9" />
                <stop offset="100%" stopColor="#cbd5e1" />
              </linearGradient>
              <linearGradient id={`${uid}_pinkear`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbcfe8" />
                <stop offset="100%" stopColor="#f472b6" />
              </linearGradient>
            </defs>

            <g transform={flipTransform}>
              <g transform={`translate(0, ${sleepSinkY})`}>
                {/* Fluffy Cotton-Ball Tail */}
                <g className={tailClass}>
                  <circle cx="13" cy="32" r="3.4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.6" />
                  <circle cx="12" cy="31" r="1.8" fill="#f8fafc" />
                </g>

                {/* Rounded Bunny Haunch & Plump Body */}
                <ellipse cx="18.2" cy="32.2" rx="4.4" ry="4.6" fill="#cbd5e1" opacity="0.65" />
                <ellipse
                  cx="21.5"
                  cy="31"
                  rx="7.8"
                  ry="6.4"
                  fill={`url(#${uid}_bunny)`}
                  stroke="#cbd5e1"
                  strokeWidth="0.6"
                />
                {/* Soft Chest Fluff */}
                <ellipse cx="25.2" cy="30.6" rx="3.8" ry="4.4" fill="#ffffff" />

                {/* Bunny Paws & Hind Foot */}
                <g className={pawBClass}>
                  <ellipse cx="17.8" cy="37.8" rx="3.4" ry="1.5" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.5" />
                </g>
                <g className={pawAClass}>
                  <ellipse cx="25.8" cy="37.6" rx="2.7" ry="1.4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.5" />
                </g>

                {/* Tall Articulated Ears (slight adorable tilt) */}
                <g
                  transform={
                    mood === "sleeping"
                      ? "rotate(-16 19 15)"
                      : mood === "startled"
                        ? "rotate(-2 19 15)"
                        : "rotate(-7 19 15)"
                  }
                >
                  <ellipse cx="19" cy="9.4" rx="2.7" ry="7" fill={`url(#${uid}_bunny)`} stroke="#cbd5e1" strokeWidth="0.5" />
                  <ellipse cx="19" cy="10" rx="1.25" ry="4.5" fill={`url(#${uid}_pinkear)`} />
                </g>
                <g
                  transform={
                    mood === "sleeping"
                      ? "rotate(18 26.8 15)"
                      : mood === "petted" || mood === "grooving"
                        ? "rotate(12 26.8 15)"
                        : "rotate(7 26.8 15)"
                  }
                >
                  <ellipse cx="26.8" cy="9.4" rx="2.7" ry="7" fill={`url(#${uid}_bunny)`} stroke="#cbd5e1" strokeWidth="0.5" />
                  <ellipse cx="26.8" cy="10" rx="1.25" ry="4.5" fill={`url(#${uid}_pinkear)`} />
                </g>

                {/* Head */}
                <ellipse
                  cx="23.8"
                  cy="20.4"
                  rx="8.6"
                  ry="6.8"
                  fill={`url(#${uid}_bunny)`}
                  stroke="#cbd5e1"
                  strokeWidth="0.6"
                />

                {/* Blush + Whiskers */}
                <ellipse cx="18.2" cy="22.4" rx="1.8" ry="1.0" fill="#fbcfe8" />
                <ellipse cx="30" cy="22.4" rx="1.8" ry="1.0" fill="#fbcfe8" />
                <path
                  d="M 13.5 21.2 L 16.5 21.6 M 13.7 22.8 L 16.5 22.5 M 31 21.6 L 34 21.2 M 31 22.5 L 33.8 22.8"
                  stroke="#94a3b8"
                  strokeWidth="0.65"
                  strokeLinecap="round"
                  opacity="0.7"
                />

                {/* Eyes */}
                {renderAnimalEyes(20.6, 27.6, 19.6, mood, isBlinking, "#1e293b")}

                {/* Twitchy Pink Nose + Mouth */}
                <ellipse cx="24.5" cy="21.4" rx="1.3" ry="0.9" fill="#f472b6" />
                <path
                  d="M 23.2 22.8 Q 23.9 23.5 24.5 22.8 Q 25.1 23.5 25.8 22.8"
                  fill="none"
                  stroke="#64748b"
                  strokeWidth="0.9"
                  strokeLinecap="round"
                />

                {hasBluetooth && (
                  <HeadphonesOverlay
                    cx={23.8}
                    yBand={13.5}
                    yCup={20.2}
                    radiusX={9.2}
                    accentHex={btLed}
                  />
                )}
              </g>
            </g>
          </>
        );
    }
  };

  const tooltip =
    title ??
    (mood === "sleeping"
      ? "Resting (click to wake & pet)"
      : mood === "grooving"
        ? hasBluetooth
          ? "Jamming on Bluetooth"
          : "Grooving to playback"
        : mood === "petted"
          ? "Happy companion!"
          : mood === "celebrating"
            ? "Timer complete!"
            : mood === "startled"
              ? "Hit limit!"
              : "Click to pet companion");

  return (
    <div
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      data-tip={tooltip}
      aria-label={tooltip}
      className={`relative inline-flex items-end justify-center select-none shrink-0 ${
        onClick ? "cursor-pointer pointer-events-auto" : "pointer-events-none"
      }`}
      style={{ width: `${px}px`, height: `${px}px` }}
    >
      {showGroundShadow && (
        <div
          className="absolute bottom-[1px] rounded-full bg-black/45 blur-[1.5px] pointer-events-none"
          style={{
            width: `${Math.round(px * 0.62)}px`,
            height: "3px",
          }}
        />
      )}

      <svg
        viewBox="0 0 44 44"
        className={`w-full h-full overflow-visible ${motionClass}`}
      >
        {renderSvgContent()}
      </svg>

      <MoodFloaters
        mood={mood}
        isCharging={isCharging}
        batteryLow={batteryLow}
        accentHex={accentHex}
        compact={compact}
      />
    </div>
  );
};

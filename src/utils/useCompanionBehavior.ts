import { useCallback, useEffect, useRef, useState } from "react";
import type { CompanionPet } from "../types";

export type PetMood =
  | "idle"
  | "walking"
  | "sitting"
  | "sleeping"
  | "grooving"
  | "petted"
  | "startled"
  | "celebrating";

export interface CompanionStateInput {
  pet: CompanionPet;
  stageWidth: number;
  roamingActive: boolean;
  isPlaying: boolean;
  muted: boolean;
  batteryPercent: number | null;
  isCharging: boolean;
  hasBluetooth: boolean;
}

export interface CompanionBehaviorState {
  mood: PetMood;
  x: number;
  facing: "left" | "right";
  isBlinking: boolean;
  isWalking: boolean;
  hasBluetooth: boolean;
  isCharging: boolean;
  batteryLow: boolean;
  triggerPet: () => void;
  triggerStartle: (dir?: "left" | "right") => void;
  triggerCelebrate: () => void;
  wakeUp: () => void;
}

const PET_SPEED_PX_SEC: Record<CompanionPet, number> = {
  none: 0,
  mochi: 26,
  shiba: 33,
  cyberbot: 36,
  bunny: 28,
};

export function useCompanionBehavior({
  pet,
  stageWidth,
  roamingActive,
  isPlaying,
  muted,
  batteryPercent,
  isCharging,
  hasBluetooth,
}: CompanionStateInput): CompanionBehaviorState {
  const [x, setX] = useState(28);
  const [facing, setFacing] = useState<"left" | "right">("right");
  const [baseActivity, setBaseActivity] = useState<"walking" | "sitting" | "sleeping">("sitting");
  const [reaction, setReaction] = useState<"petted" | "startled" | "celebrating" | null>(null);
  const [isBlinking, setIsBlinking] = useState(false);

  const xRef = useRef(28);
  const targetXRef = useRef(28);
  const stageWidthRef = useRef(stageWidth);
  const lastInteractionRef = useRef(Date.now());
  const reactionTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);

  stageWidthRef.current = Math.max(36, stageWidth);
  const maxTravelX = Math.max(12, stageWidth - 30);

  const batteryLow = batteryPercent !== null && batteryPercent <= 20 && !isCharging;

  const setTimedReaction = useCallback(
    (kind: "petted" | "startled" | "celebrating", durationMs: number) => {
      lastInteractionRef.current = Date.now();
      setReaction(kind);
      setBaseActivity((prev) => (prev === "sleeping" ? "sitting" : prev));
      if (reactionTimerRef.current !== null) {
        clearTimeout(reactionTimerRef.current);
      }
      reactionTimerRef.current = window.setTimeout(() => {
        setReaction(null);
        reactionTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  const wakeUp = useCallback(() => {
    lastInteractionRef.current = Date.now();
    setBaseActivity((prev) => (prev === "sleeping" ? "sitting" : prev));
  }, []);

  const triggerPet = useCallback(() => {
    setTimedReaction("petted", 2200);
  }, [setTimedReaction]);

  const triggerStartle = useCallback(
    (dir?: "left" | "right") => {
      if (dir) setFacing(dir === "left" ? "left" : "right");
      setTimedReaction("startled", 1250);
    },
    [setTimedReaction]
  );

  const triggerCelebrate = useCallback(() => {
    setTimedReaction("celebrating", 3800);
  }, [setTimedReaction]);

  // Keep pet clamped safely whenever the stage width resizes (collapsed <-> expanded)
  useEffect(() => {
    if (xRef.current > maxTravelX) {
      xRef.current = maxTravelX;
      targetXRef.current = Math.min(targetXRef.current, maxTravelX);
      setX(maxTravelX);
    }
  }, [maxTravelX]);

  // Reset reaction timers on unmount or disabling companion
  useEffect(() => {
    if (pet === "none") {
      setReaction(null);
      return;
    }
    return () => {
      if (reactionTimerRef.current !== null) clearTimeout(reactionTimerRef.current);
      if (blinkTimerRef.current !== null) clearTimeout(blinkTimerRef.current);
    };
  }, [pet]);

  // Wake immediately whenever playback starts
  useEffect(() => {
    if (isPlaying) {
      lastInteractionRef.current = Date.now();
      setBaseActivity((prev) => (prev === "sleeping" ? "sitting" : prev));
    }
  }, [isPlaying]);

  // Natural blinking loop
  useEffect(() => {
    if (pet === "none") return;
    let alive = true;
    const scheduleBlink = () => {
      const waitMs = 2600 + Math.random() * 2800;
      blinkTimerRef.current = window.setTimeout(() => {
        if (!alive) return;
        setIsBlinking(true);
        window.setTimeout(() => {
          if (!alive) return;
          setIsBlinking(false);
          scheduleBlink();
        }, 145);
      }, waitMs);
    };
    scheduleBlink();
    return () => {
      alive = false;
      if (blinkTimerRef.current !== null) clearTimeout(blinkTimerRef.current);
    };
  }, [pet]);

  // Autonomous stroll / perch / nap AI loop
  useEffect(() => {
    if (pet === "none") return;

    const decideNextState = () => {
      const idleMs = Date.now() - lastInteractionRef.current;
      const sleepThresholdMs = batteryLow || muted ? 9_000 : 18_000;

      if (!isPlaying && idleMs >= sleepThresholdMs) {
        setBaseActivity("sleeping");
        return;
      }

      if (reaction !== null) return;

      const usableMax = Math.max(12, stageWidthRef.current - 30);
      const canRoamFar = roamingActive && usableMax > 26;

      if (canRoamFar && (isPlaying ? Math.random() < 0.35 : Math.random() < 0.56)) {
        const minX = 6;
        let nextTarget = minX + Math.random() * Math.max(8, usableMax - minX);
        if (Math.abs(nextTarget - xRef.current) < 16 && usableMax > 36) {
          nextTarget =
            xRef.current > usableMax * 0.5
              ? minX + Math.random() * (usableMax * 0.35)
              : usableMax - Math.random() * (usableMax * 0.35);
        }
        targetXRef.current = Math.min(usableMax, Math.max(minX, nextTarget));
        setFacing(targetXRef.current >= xRef.current ? "right" : "left");
        setBaseActivity("walking");
      } else {
        setBaseActivity("sitting");
      }
    };

    const interval = window.setInterval(decideNextState, 3200);
    return () => clearInterval(interval);
  }, [pet, roamingActive, isPlaying, muted, batteryLow, reaction]);

  // Smooth horizontal locomotion only while walking
  useEffect(() => {
    if (pet === "none" || !roamingActive || baseActivity !== "walking" || reaction !== null) {
      return;
    }

    let raf = 0;
    let lastTs = performance.now();
    const speed = PET_SPEED_PX_SEC[pet] || 28;

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const diff = targetXRef.current - xRef.current;

      if (Math.abs(diff) <= 1.2) {
        xRef.current = targetXRef.current;
        setX(xRef.current);
        setBaseActivity("sitting");
        return;
      }

      const dir = diff > 0 ? 1 : -1;
      const nextX = xRef.current + dir * speed * dt;
      xRef.current = dir > 0 ? Math.min(targetXRef.current, nextX) : Math.max(targetXRef.current, nextX);
      setX(xRef.current);
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [pet, roamingActive, baseActivity, reaction]);

  const isWalking =
    roamingActive && baseActivity === "walking" && reaction === null;

  let mood: PetMood;
  if (reaction === "startled") {
    mood = "startled";
  } else if (reaction === "celebrating") {
    mood = "celebrating";
  } else if (reaction === "petted") {
    mood = "petted";
  } else if (isWalking) {
    mood = "walking";
  } else if (isPlaying && !muted) {
    mood = "grooving";
  } else if (baseActivity === "sleeping" || (batteryLow && !isPlaying)) {
    mood = "sleeping";
  } else {
    mood = "idle";
  }

  return {
    mood,
    x,
    facing,
    isBlinking,
    isWalking,
    hasBluetooth,
    isCharging,
    batteryLow,
    triggerPet,
    triggerStartle,
    triggerCelebrate,
    wakeUp,
  };
}

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import BlizzardLogoHero from "./BlizzardLogoHero";
import { SLIDES } from "@/lib/slides";
import { HERO_BG, HERO_FG } from "./blizzardPalette";

/* ------------------------------------------------------------------ *
 *  TRANSITION TIMING (ms)                                             *
 *  Adjust these to taste without touching any other logic.            *
 * ------------------------------------------------------------------ */
const BLOWUP_MS = 700;     // ramp 0→1: storm picks up, image dissolves
const HOLD_MS = 100;       // peak whiteout: slide swaps here
const BLOWDOWN_MS = 1200;  // ramp 1→0: storm clears, new slide reveals

type Phase = "playing" | "blowup" | "hold" | "blowdown";

/**
 * SliderShell
 *
 * One continuous rAF loop drives both the progress ticker (in "playing"
 * phase) and the blizzard transition (in blowup / hold / blowdown phases).
 * The canvas remounts via `key={slide.id}` during the "hold" phase at full
 * whiteout — completely invisible to the viewer.
 *
 * Supabase: replace the static SLIDES import with a fetch that returns
 * Slide[] and this component needs no other changes.
 */
export default function SliderShell() {
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);           // 0..100
  const [blizzardIntensity, setBlizzardIntensity] = useState(0); // 0..1
  const [barVisible, setBarVisible] = useState(true);    // hard on/off (master switch)
  const [barOpacity, setBarOpacity] = useState(1);       // 0..1 (for fade-out)

  // Mutable refs used inside the rAF loop (avoid stale closures).
  const phaseRef = useRef<Phase>("playing");
  const phaseStartRef = useRef<number>(0);
  const progressRef = useRef(0);
  const indexRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const targetIndexRef = useRef<number | null>(null); // For manual navigation

  // Manual navigation handlers - trigger blizzard transition
  const goToNext = () => {
    if (phaseRef.current === "playing") {
      const next = (index + 1) % SLIDES.length;
      targetIndexRef.current = next;
      phaseRef.current = "blowup";
      phaseStartRef.current = performance.now();
      lastTimeRef.current = null;
    }
  };

  const goToPrev = () => {
    if (phaseRef.current === "playing") {
      const prev = (index - 1 + SLIDES.length) % SLIDES.length;
      targetIndexRef.current = prev;
      phaseRef.current = "blowup";
      phaseStartRef.current = performance.now();
      lastTimeRef.current = null;
    }
  };

  // Keep indexRef in sync with state. useLayoutEffect fires synchronously
  // before paint so the rAF loop always reads the current index.
  useLayoutEffect(() => {
    indexRef.current = index;
  }, [index]);

  const slide = SLIDES[index];

  // Single always-running rAF loop.
  useEffect(() => {
    const tick = (now: number) => {
      const phase = phaseRef.current;

      if (phase === "playing") {
        if (lastTimeRef.current === null) lastTimeRef.current = now;
        const delta = now - lastTimeRef.current;
        lastTimeRef.current = now;

        const cur = SLIDES[indexRef.current];
        progressRef.current = Math.min(
          100,
          progressRef.current + (delta / cur.durationMs) * 100
        );
        setProgress(progressRef.current);

        // Show bar only after progress starts moving (1% threshold to avoid flash).
        if (progressRef.current > 1) {
          setBarVisible(true);
        }

        // Fade out bar as it approaches 100%.
        if (progressRef.current >= 97) {
          setBarOpacity((100 - progressRef.current) / 3);
        } else {
          setBarOpacity(1);
        }

        if (progressRef.current >= 100) {
          // Kick off the blowup transition.
          phaseRef.current = "blowup";
          phaseStartRef.current = now;
          lastTimeRef.current = null;
        }
      } else if (phase === "blowup") {
        const elapsed = now - phaseStartRef.current;
        const t = Math.min(1, elapsed / BLOWUP_MS);
        // Cubic ease-in: slow start, fast finish — gust accelerates.
        const eased = t * t * t;
        setBlizzardIntensity(eased);
        setBarVisible(false);  // hide bar immediately at transition start

        if (elapsed >= BLOWUP_MS) {
          phaseRef.current = "hold";
          phaseStartRef.current = now;
          setBlizzardIntensity(1);
          setBarVisible(false);
          // Advance slide at peak whiteout — canvas remounts invisibly.
          // Use manual navigation target if set, otherwise auto-advance.
          const next = targetIndexRef.current !== null 
            ? targetIndexRef.current 
            : (indexRef.current + 1) % SLIDES.length;
          targetIndexRef.current = null; // Clear the target
          indexRef.current = next;
          setIndex(next);
        }
      } else if (phase === "hold") {
        const elapsed = now - phaseStartRef.current;
        if (elapsed >= HOLD_MS) {
          phaseRef.current = "blowdown";
          phaseStartRef.current = now;
        }
        // Keep intensity at 1, bar at 0.
      } else if (phase === "blowdown") {
        const elapsed = now - phaseStartRef.current;
        const t = Math.min(1, elapsed / BLOWDOWN_MS);
        // Quadratic ease-out: storm settles gradually.
        const eased = 1 - (1 - t) * (1 - t);
        setBlizzardIntensity(1 - eased);
        setBarVisible(false);

        if (elapsed >= BLOWDOWN_MS) {
          phaseRef.current = "playing";
          progressRef.current = 0;
          lastTimeRef.current = null;
          setBlizzardIntensity(0);
          setProgress(0);
          setBarVisible(false);  // explicitly keep hidden until progress > 1%
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  return (
    <div className="flex flex-col items-start w-[min(80vw,80vh)] md:w-[min(40vw,80vh)]">
      {/* Header text — constant across all slides */}
      {/* <div
        className="mb-2 font-mono text-[10px] uppercase font-bold tracking-[0.22em]"
        style={{ color: HERO_FG }}
      >
        W4TH RECORDS
      </div> */}

      {/* Canvas frame - aspect-square keeps it a perfect square */}
      <div className="relative overflow-hidden w-full aspect-square">
        {/* key forces a clean canvas remount for each slide */}
        <BlizzardLogoHero
          key={slide.id}
          src={slide.src}
          coverCanvas={slide.coverCanvas}
          invertImage={slide.invertImage}
          blizzardIntensity={blizzardIntensity}
        />
      </div>

      {/* Progress bar — 1px border, inner fill grows with the rAF ticker.
          Fades out during the transition and back in on the new slide. */}
      <div
        className="mt-1 w-full overflow-hidden"
        style={{
          border: `0px solid ${HERO_FG}`,
          height: "1px",
          background: HERO_BG,
          opacity: barVisible ? barOpacity : 0,
        }}
      >
        <div
          style={{
            width: `${progress}%`,
            height: "100%",
            background: HERO_FG,
          }}
        />
      </div>

      {/* Artist name and navigation buttons */}
      <div className="mt-2 w-full flex items-center justify-between">
        <div
          className="font-mono text-[10px] uppercase tracking-[0.22em]"
          style={{ color: HERO_FG }}
        >
          {slide.label}
        </div>
        
        <div className="flex gap-2">
          <button
            onClick={goToPrev}
            className="font-mono text-[10px] uppercase tracking-[0.22em] hover:opacity-70 transition-opacity"
            style={{ color: HERO_FG }}
            aria-label="Previous slide"
          >
            ←
          </button>
          <button
            onClick={goToNext}
            className="font-mono text-[10px] uppercase tracking-[0.22em] hover:opacity-70 transition-opacity"
            style={{ color: HERO_FG }}
            aria-label="Next slide"
          >
            →
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useId, useRef } from "react";
import { cn } from "cn";
import { useReducedMotion } from "@/components/landing/use-reduced-motion";

export type RheiumOrbProps = {
  /** Intrinsic SVG pixel size (can also be styled via className). Default: 42. */
  size?: number;
  /** Change this value (e.g. current pathname) to morph into a fresh liquid state. */
  morphKey?: string | number;
  /** Keep gentle ambient liquid flow & droplet buoyancy active while idle. Default: true. */
  ambient?: boolean;
  /** Loading mode: faster flow and periodic automatic morphing. Default: false. */
  loading?: boolean;
  /** Clicking the orb manually triggers a morph. Default: false. */
  interactive?: boolean;
  /** Optional accessible label. When omitted, the SVG is aria-hidden. */
  label?: string;
  className?: string;
};

type OrbState = {
  level: number;
  tilt: number;
  amp: number;
  freq: number;
  ph: number;
  d1x: number;
  d1y: number;
  d1r: number;
  d2x: number;
  d2y: number;
  d2r: number;
};

const INITIAL_STATE: OrbState = {
  level: 66,
  tilt: -5,
  amp: 2.3,
  freq: 1.5,
  ph: 0.65,
  d1x: 42,
  d1y: 46,
  d1r: 5.6,
  d2x: 61,
  d2y: 38,
  d2r: 3.6,
};

// Editorial Calm motion + low-tide vessel form
const MORPH_DURATION_MS = 980;
const LOADING_MORPH_INTERVAL_MS = 1800;
const AMBIENT_SPEED = 0.6;
const LOADING_SPEED = 1.05;
const SAFE_INNER_RADIUS = 31.5;
const MIN_WAVE_CLEARANCE = 6.5;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp(t, 0, 1)) - 1) / 2;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function safeTopCeilingY(x: number, r: number): number {
  const dx = x - 50;
  const maxSpan = Math.sqrt(Math.max(0, SAFE_INNER_RADIUS * SAFE_INNER_RADIUS - dx * dx));
  return 50 - maxSpan + r;
}

function clampDropY(
  x: number,
  y: number,
  r: number,
  wavePeakY: number,
  clearance: number,
): number {
  const minY = safeTopCeilingY(x, r);
  const maxY = wavePeakY - r - clearance;
  if (maxY <= minY) {
    return minY;
  }
  return clamp(y, minY, maxY);
}

function generateOrbState(): OrbState {
  const level = rand(63, 70);
  const tilt = rand(-10, 10);
  const amp = rand(1.8, 3.1);
  const freq = rand(1.3, 1.8);
  const ph = rand(0, Math.PI * 2);
  const wavePeakY = level - amp;

  const d1r = rand(4.6, 6.4);
  const d1x = rand(35, 65);
  const d1MinY = safeTopCeilingY(d1x, d1r);
  const d1MaxY = Math.max(d1MinY, wavePeakY - d1r - (MIN_WAVE_CLEARANCE + 2));
  const d1y = rand(d1MinY + 2, d1MaxY);

  const hasSecond = Math.random() < 0.72;
  const d2r = hasSecond ? rand(2.9, 4.3) : 0;
  const d2x = d1x > 50 ? rand(30, 42) : rand(58, 70);
  const d2MinY = safeTopCeilingY(d2x, Math.max(d2r, 3));
  const d2MaxY = Math.max(
    d2MinY,
    wavePeakY - Math.max(d2r, 3) - (MIN_WAVE_CLEARANCE + 2),
  );
  const d2y = rand(d2MinY + 1, d2MaxY);

  return { level, tilt, amp, freq, ph, d1x, d1y, d1r, d2x, d2y, d2r };
}

function lerpOrbState(a: OrbState, b: OrbState, t: number): OrbState {
  return {
    level: lerp(a.level, b.level, t),
    tilt: lerp(a.tilt, b.tilt, t),
    amp: lerp(a.amp, b.amp, t),
    freq: lerp(a.freq, b.freq, t),
    ph: lerp(a.ph, b.ph, t),
    d1x: lerp(a.d1x, b.d1x, t),
    d1y: lerp(a.d1y, b.d1y, t),
    d1r: Math.max(0, lerp(a.d1r, b.d1r, t)),
    d2x: lerp(a.d2x, b.d2x, t),
    d2y: lerp(a.d2y, b.d2y, t),
    d2r: Math.max(0, lerp(a.d2r, b.d2r, t)),
  };
}

function sampleWaveY(
  x: number,
  level: number,
  amp: number,
  phase: number,
  freq: number,
): number {
  const u = (x + 12) / 124;
  return level + Math.sin(u * Math.PI * freq + phase) * amp;
}

/**
 * Pure vector quadratic-midpoint spline for razor-sharp, anti-aliased liquid edges.
 */
function buildSmoothWavePath(
  level: number,
  amp: number,
  phase: number,
  freq: number,
  samples = 34,
): string {
  const x0 = -12;
  const x1 = 112;
  const bottom = 116;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < samples; i++) {
    const x = x0 + (i / (samples - 1)) * (x1 - x0);
    pts.push([x, sampleWaveY(x, level, amp, phase, freq)]);
  }

  let d = `M ${x0} ${bottom} L ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
    const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
    d += ` Q ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0].toFixed(2)} ${last[1].toFixed(2)} L ${x1} ${bottom} Z`;
  return d;
}

const INITIAL_FRONT_WAVE = buildSmoothWavePath(
  INITIAL_STATE.level,
  INITIAL_STATE.amp,
  INITIAL_STATE.ph,
  INITIAL_STATE.freq,
);

export function RheiumOrb({
  size = 42,
  morphKey,
  ambient = true,
  loading = false,
  interactive = false,
  label,
  className,
}: RheiumOrbProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `rheium-clip-${safeId}`;

  const reducedMotion = useReducedMotion();

  const tiltGroupRef = useRef<SVGGElement>(null);
  const frontWaveRef = useRef<SVGPathElement>(null);
  const drop1Ref = useRef<SVGCircleElement>(null);
  const drop2Ref = useRef<SVGCircleElement>(null);

  const fromStateRef = useRef<OrbState>(INITIAL_STATE);
  const toStateRef = useRef<OrbState>(INITIAL_STATE);
  const currentStateRef = useRef<OrbState>(INITIAL_STATE);
  const animStartRef = useRef<number>(0);
  const phaseRef = useRef<number>(0);
  const prevMorphKeyRef = useRef<string | number | undefined>(morphKey);
  const isFirstMountRef = useRef<boolean>(true);

  const applyFrame = useCallback(
    (state: OrbState, phase: number, isActiveLoading: boolean, hasMotion: boolean) => {
      const wavePhase = hasMotion ? phase * 1.9 : 0;
      const slosh = hasMotion
        ? Math.sin(phase * 0.9) * (isActiveLoading ? 8.5 : 3.2)
        : 0;
      const tilt = state.tilt + slosh;

      tiltGroupRef.current?.setAttribute(
        "transform",
        `rotate(${tilt.toFixed(2)} 50 50)`,
      );

      frontWaveRef.current?.setAttribute(
        "d",
        buildSmoothWavePath(state.level, state.amp, state.ph + wavePhase, state.freq),
      );

      // Strictly enforce clear separation between the wave crest and both droplets
      const wavePeakY = state.level - state.amp;
      const bobAmp = hasMotion ? (isActiveLoading ? 3.1 : 1.4) : 0;
      const rawD1y = state.d1y + bobAmp * Math.sin(phase * 1.7 + 1.5);
      const rawD2y = state.d2y + bobAmp * Math.cos(phase * 1.95 + 0.4);
      const d1y = clampDropY(state.d1x, rawD1y, state.d1r, wavePeakY, MIN_WAVE_CLEARANCE);
      const d2y = clampDropY(state.d2x, rawD2y, state.d2r, wavePeakY, MIN_WAVE_CLEARANCE);

      if (drop1Ref.current) {
        drop1Ref.current.setAttribute("cx", state.d1x.toFixed(2));
        drop1Ref.current.setAttribute("cy", d1y.toFixed(2));
        drop1Ref.current.setAttribute("r", state.d1r.toFixed(2));
      }

      if (drop2Ref.current) {
        drop2Ref.current.setAttribute("cx", state.d2x.toFixed(2));
        drop2Ref.current.setAttribute("cy", d2y.toFixed(2));
        drop2Ref.current.setAttribute("r", state.d2r.toFixed(2));
      }
    },
    [],
  );

  const triggerMorph = useCallback(() => {
    const next = generateOrbState();
    if (reducedMotion) {
      fromStateRef.current = next;
      toStateRef.current = next;
      currentStateRef.current = next;
      applyFrame(next, 0, false, false);
      return;
    }
    fromStateRef.current = currentStateRef.current;
    toStateRef.current = next;
    animStartRef.current = performance.now();
  }, [applyFrame, reducedMotion]);

  // Morph into a fresh variation whenever morphKey changes (e.g. route navigation)
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      prevMorphKeyRef.current = morphKey;
      return;
    }
    if (morphKey !== prevMorphKeyRef.current) {
      prevMorphKeyRef.current = morphKey;
      triggerMorph();
    }
  }, [morphKey, triggerMorph]);

  // Trigger an immediate morph when entering loading mode
  useEffect(() => {
    if (loading) {
      triggerMorph();
    }
  }, [loading, triggerMorph]);

  // 60fps ref-driven animation loop (pauses when hidden or reduced motion)
  useEffect(() => {
    if (reducedMotion) {
      applyFrame(currentStateRef.current, 0, false, false);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastAutoMorph = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (!document.hidden) {
        const rawT =
          animStartRef.current > 0
            ? clamp((now - animStartRef.current) / MORPH_DURATION_MS, 0, 1)
            : 1;
        const eased = easeInOutSine(rawT);
        currentStateRef.current = lerpOrbState(
          fromStateRef.current,
          toStateRef.current,
          eased,
        );

        const hasMotion = ambient || loading;
        if (hasMotion) {
          phaseRef.current += dt * (loading ? LOADING_SPEED : AMBIENT_SPEED);
        }

        if (loading && now - lastAutoMorph > LOADING_MORPH_INTERVAL_MS) {
          lastAutoMorph = now;
          fromStateRef.current = currentStateRef.current;
          toStateRef.current = generateOrbState();
          animStartRef.current = now;
        }

        if (hasMotion || rawT < 1 || now - animStartRef.current < MORPH_DURATION_MS + 32) {
          applyFrame(currentStateRef.current, phaseRef.current, loading, hasMotion);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [ambient, loading, reducedMotion, applyFrame]);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      shapeRendering="geometricPrecision"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      onClick={interactive ? triggerMorph : undefined}
      className={cn(
        "block shrink-0 overflow-visible text-foreground",
        interactive && "cursor-pointer",
        className,
      )}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="50" cy="50" r="35.5" />
        </clipPath>
      </defs>

      {/* Subtle glass interior tint that adapts across paper, light, and obsidian */}
      <circle
        cx="50"
        cy="50"
        r="37"
        fill="currentColor"
        className="opacity-[0.045] dark:opacity-[0.075]"
      />

      <g clipPath={`url(#${clipId})`}>
        <g ref={tiltGroupRef} transform={`rotate(${INITIAL_STATE.tilt} 50 50)`}>
          <path
            ref={frontWaveRef}
            d={INITIAL_FRONT_WAVE}
            fill="currentColor"
          />
          <circle
            ref={drop1Ref}
            cx={INITIAL_STATE.d1x}
            cy={INITIAL_STATE.d1y}
            r={INITIAL_STATE.d1r}
            fill="currentColor"
          />
          <circle
            ref={drop2Ref}
            cx={INITIAL_STATE.d2x}
            cy={INITIAL_STATE.d2y}
            r={INITIAL_STATE.d2r}
            fill="currentColor"
          />
        </g>
      </g>

      <circle
        cx="50"
        cy="50"
        r="38"
        fill="none"
        stroke="currentColor"
        strokeWidth="5.6"
        className="opacity-85 dark:opacity-80"
      />
    </svg>
  );
}

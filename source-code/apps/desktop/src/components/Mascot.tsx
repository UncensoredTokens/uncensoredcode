import { useEffect, useId, useState } from "react";
import type { CSSProperties } from "react";
import { useMotionSetting } from "../hooks/useMotion";
import type { MotionSetting } from "../hooks/useMotion";
import { clamp } from "../lib/format";

export type MascotState =
  | "idle"
  | "thinking"
  | "reading"
  | "editing"
  | "running"
  | "planning"
  | "compacting"
  | "waiting"
  | "swarming"
  | "success"
  | "error";

export type { MotionSetting };
export type MascotSize = "xs" | "sm" | "md" | "lg" | "xl" | number;

export const MASCOT_STATE_LABELS: Record<MascotState, string> = {
  idle: "Idle",
  thinking: "Thinking",
  reading: "Reading",
  editing: "Writing",
  running: "Running",
  planning: "Planning",
  compacting: "Compacting",
  waiting: "Waiting for approval",
  swarming: "Swarming",
  success: "Done",
  error: "Needs attention",
};

const SIZES: Record<string, number> = { xs: 32, sm: 46, md: 70, lg: 112, xl: 192 };

const BODY_PATH =
  "M100 56 C128 56 146 66 146 88 L146 150 C146 168 132 179 114 179 L86 179 C68 179 54 168 54 150 L54 88 C54 66 72 56 100 56 Z";

const SPARK_PATH = "M0 -7 Q1 -1 7 0 Q1 1 0 7 Q-1 1 -7 0 Q-1 -1 0 -7 Z";

type Flourish = "orbit" | "ripple" | "helix" | "scan" | "spark";

const BUSY_STATES: ReadonlySet<MascotState> = new Set<MascotState>([
  "thinking",
  "reading",
  "editing",
  "running",
  "planning",
  "compacting",
  "swarming",
]);

const FLOURISH_CYCLE: readonly Flourish[] = ["orbit", "ripple", "helix", "scan", "spark"];

const FLOURISH_DEFAULT: Record<MascotState, Flourish> = {
  idle: "ripple",
  thinking: "orbit",
  reading: "scan",
  editing: "ripple",
  running: "orbit",
  planning: "helix",
  compacting: "ripple",
  waiting: "ripple",
  swarming: "orbit",
  success: "spark",
  error: "ripple",
};

const FLOURISH_INTERVAL: Partial<Record<MascotState, number>> = {
  thinking: 5800,
  reading: 5600,
  editing: 5000,
  running: 4000,
  planning: 5800,
  compacting: 5200,
  swarming: 4600,
};

const SPARK_ORBIT = [
  { x: 176, y: 102, scale: 1, fill: "#9DB2F7" },
  { x: 123.5, y: 174.3, scale: 0.78, fill: "#5570D2" },
  { x: 38.5, y: 146.7, scale: 0.9, fill: "#9DB2F7" },
  { x: 38.5, y: 57.3, scale: 0.72, fill: "#9DB2F7" },
  { x: 123.5, y: 29.7, scale: 0.84, fill: "#5570D2" },
] as const;

const INK = "#1E2A5E";
const PRIMARY = "#3B57C6";
const BRIGHT = "#5570D2";
const SOFT = "#9DB2F7";
const ICE = "#C7D2FE";
const ICE_LIGHT = "#EEF2FF";

function buildWave(y: number, closed: boolean): string {
  const startX = -60;
  const segments = 16;
  const step = 20;
  let d = `M${startX} ${y}`;
  for (let i = 0; i < segments; i++) {
    const x0 = startX + i * step;
    const cx = x0 + step / 2;
    const cy = y + (i % 2 === 0 ? -4 : 4);
    d += ` Q${cx} ${cy} ${x0 + step} ${y}`;
  }
  if (closed) d += " L260 215 L-60 215 Z";
  return d;
}

interface Kernel {
  x: number;
  y: number;
  r: number;
}

function buildKernels(): Kernel[] {
  const kernels: Kernel[] = [];
  let seed = 20260417;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let row = 0; row < 10; row++) {
    const y = 92 + row * 9;
    for (let col = 0; col < 7; col++) {
      const x = 64 + col * 12 + (row % 2) * 5 + (next() - 0.5) * 5;
      const jitter = (next() - 0.5) * 5;
      kernels.push({ x: clamp(x, 62, 138), y: y + jitter, r: -24 + next() * 48 });
    }
  }
  return kernels;
}

const KERNELS = buildKernels();

const ORBIT_POINTS = [90, 210, 330].map((deg) => {
  const rad = (deg * Math.PI) / 180;
  return { x: 100 + 84 * Math.cos(rad), y: 104 + 32 * Math.sin(rad) };
});

export interface MascotProps {
  state?: MascotState;
  size?: MascotSize;
  grain?: number;
  motion?: MotionSetting;
  /** "amber" switches the blue palette to warm yellow for Plan mode. */
  tone?: "blue" | "amber";
  className?: string;
  label?: string;
  style?: CSSProperties;
  decorative?: boolean;
}

function MiniUncensoredCode() {
  return (
    <g className="m-mini">
      <rect x="-11" y="-8" width="22" height="26" rx="8" fill={ICE_LIGHT} stroke={INK} strokeWidth="2.6" />
      <path d="M-13 -8 C-13 -16 -6 -20 0 -20 C6 -20 13 -16 13 -8 Z" fill={BRIGHT} stroke={INK} strokeWidth="2.6" strokeLinejoin="round" />
      <rect x="-14" y="-11" width="28" height="6" rx="3" fill={PRIMARY} stroke={INK} strokeWidth="2.4" />
      <circle cx="-4.2" cy="-1" r="1.7" fill={INK} />
      <circle cx="4.2" cy="-1" r="1.7" fill={INK} />
      <path d="M-2.5 3.5 Q0 6 2.5 3.5" fill="none" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M0 -20 C0 -25 0 -27 0 -29" fill="none" stroke={BRIGHT} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M0 -25 C-3 -30 -8 -30 -10 -28 C-8 -24 -4 -23 0 -25 Z" fill={BRIGHT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M0 -27 C3 -32 8 -32 10 -30 C8 -26 4 -25 0 -27 Z" fill={SOFT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
    </g>
  );
}

export function Mascot({
  state = "idle",
  size = "md",
  grain = 0.35,
  motion,
  tone = "blue",
  className,
  label,
  style,
  decorative = false,
}: MascotProps) {
  const contextMotion = useMotionSetting();
  const anim = motion ?? contextMotion;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const px = typeof size === "number" ? size : (SIZES[size] ?? SIZES.md);
  const level = clamp(Number.isFinite(grain) ? grain : 0.35, 0, 1);
  const surfaceY = 166 - level * 82;
  const waveFill = buildWave(surfaceY, true);
  const waveLine = buildWave(surfaceY, false);
  const kernels = KERNELS.filter((kernel) => kernel.y >= surfaceY + 7 && kernel.y <= 172);

  const busy = BUSY_STATES.has(state);
  const cycleKey = `${state}:${anim}`;
  const [cycle, setCycle] = useState<{ key: string; step: number }>({ key: "", step: 0 });
  const step = cycle.key === cycleKey ? cycle.step : 0;

  useEffect(() => {
    if (!busy || anim !== "full") return;
    const period = FLOURISH_INTERVAL[state] ?? 5000;
    const timer = window.setInterval(() => {
      setCycle((current) => ({
        key: cycleKey,
        step: current.key === cycleKey ? (current.step + 1) % FLOURISH_CYCLE.length : 1,
      }));
    }, period);
    return () => window.clearInterval(timer);
  }, [busy, anim, state, cycleKey]);

  const flourish: Flourish =
    busy && anim === "full"
      ? FLOURISH_CYCLE[(FLOURISH_CYCLE.indexOf(FLOURISH_DEFAULT[state]) + step) % FLOURISH_CYCLE.length]
      : FLOURISH_DEFAULT[state];

  const a11y = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": label ?? `UncensoredCode mascot: ${MASCOT_STATE_LABELS[state]}` } as const);

  return (
    <span
      className={["mascot", className].filter(Boolean).join(" ")}
      data-state={state}
      data-anim={anim}
      data-tone={tone}
      data-high={level >= 0.8 ? "true" : "false"}
      data-flourish={flourish}
      style={{ width: px, height: px, ...style }}
      {...a11y}
    >
      <svg viewBox="0 0 200 200" width="100%" height="100%" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F7F8FF" />
            <stop offset="0.55" stopColor="#E4E9FF" />
            <stop offset="1" stopColor="#C9D3FA" />
          </linearGradient>
          <linearGradient id={`${uid}-roof`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={BRIGHT} />
            <stop offset="1" stopColor={PRIMARY} />
          </linearGradient>
          <linearGradient id={`${uid}-grain`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={SOFT} />
            <stop offset="0.5" stopColor={BRIGHT} />
            <stop offset="1" stopColor={PRIMARY} />
          </linearGradient>
          <radialGradient id={`${uid}-aura`} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor={BRIGHT} stopOpacity="0.55" />
            <stop offset="0.58" stopColor={PRIMARY} stopOpacity="0.22" />
            <stop offset="1" stopColor={PRIMARY} stopOpacity="0" />
          </radialGradient>
          <clipPath id={`${uid}-clip`}>
            <path d={BODY_PATH} />
          </clipPath>
        </defs>

        <g className="m-aura">
          <ellipse className="m-aura-glow" cx="100" cy="108" rx="88" ry="82" fill={`url(#${uid}-aura)`} />
          <circle className="m-aura-ring-soft" cx="100" cy="106" r="94" fill="none" stroke={PRIMARY} strokeWidth="1" strokeOpacity="0.45" />
          <circle className="m-aura-ring" cx="100" cy="106" r="88" fill="none" stroke={BRIGHT} strokeWidth="1.8" strokeDasharray="7 11" strokeLinecap="round" />
          <g className="m-aura-orbit">
            <g transform="translate(148.9 43.8) scale(0.9)">
              <path className="m-aura-spark" d={SPARK_PATH} fill={SOFT} />
            </g>
            <circle cx="158.2" cy="150.9" r="3.4" fill={BRIGHT} />
            <g transform="translate(51.1 160.2) scale(0.7)">
              <path className="m-aura-spark" d={SPARK_PATH} fill={SOFT} />
            </g>
            <circle cx="41.8" cy="53.1" r="2.6" fill={PRIMARY} />
          </g>

          <g className="m-fl m-fl-orbit">
            <g className="m-fl-orbit-fwd">
              <circle cx="100" cy="102" r="72" fill="none" stroke={SOFT} strokeWidth="1.6" strokeDasharray="4 10" strokeOpacity="0.75" />
              <circle cx="172" cy="102" r="4.2" fill={BRIGHT} />
              <circle cx="64" cy="164.4" r="3" fill={SOFT} />
              <circle cx="64" cy="39.6" r="3.6" fill={PRIMARY} />
            </g>
            <g className="m-fl-orbit-rev">
              <ellipse cx="100" cy="102" rx="80" ry="38" fill="none" stroke={BRIGHT} strokeWidth="1.4" strokeOpacity="0.65" />
              <g transform="translate(20 102) scale(0.8)">
                <path d={SPARK_PATH} fill={SOFT} />
              </g>
            </g>
          </g>

          <g className="m-fl m-fl-ripple">
            <circle className="m-ripple-ring m-ripple-1" cx="100" cy="106" r="58" fill="none" stroke={BRIGHT} strokeWidth="2.4" />
            <circle className="m-ripple-ring m-ripple-2" cx="100" cy="106" r="68" fill="none" stroke={SOFT} strokeWidth="2" />
            <circle className="m-ripple-ring m-ripple-3" cx="100" cy="106" r="78" fill="none" stroke={PRIMARY} strokeWidth="2.2" />
          </g>

          <g className="m-fl m-fl-helix">
            <g className="m-fl-helix-spin">
              <path d="M100 18 C160 58 40 142 100 184" fill="none" stroke={BRIGHT} strokeWidth="3.4" strokeLinecap="round" />
              <path d="M100 18 C40 58 160 142 100 184" fill="none" stroke={SOFT} strokeWidth="3.4" strokeLinecap="round" strokeDasharray="14 9" />
              <circle cx="100" cy="18" r="4" fill={SOFT} />
              <circle cx="100" cy="184" r="4" fill={BRIGHT} />
            </g>
          </g>

          <g className="m-fl m-fl-scan">
            <g className="m-fl-scan-sweep">
              <rect x="10" y="109" width="180" height="12" rx="6" fill={BRIGHT} fillOpacity="0.18" />
              <rect x="10" y="113.5" width="180" height="2.6" rx="1.3" fill={SOFT} />
            </g>
          </g>

          <g className="m-fl m-fl-spark">
            <g className="m-fl-spark-orbit">
              {SPARK_ORBIT.map((item, index) => (
                <g key={index} transform={`translate(${item.x} ${item.y}) scale(${item.scale})`}>
                  <path className="m-fl-spark-item" d={SPARK_PATH} fill={item.fill} style={{ animationDelay: `${index * 0.22}s` }} />
                </g>
              ))}
            </g>
          </g>

          <g className="m-funnel">
            <ellipse className="m-funnel-ring m-funnel-1" cx="100" cy="112" rx="84" ry="68" fill="none" stroke={BRIGHT} strokeWidth="2.6" />
            <ellipse className="m-funnel-ring m-funnel-2" cx="100" cy="112" rx="72" ry="58" fill="none" stroke={SOFT} strokeWidth="2.2" />
            <ellipse className="m-funnel-ring m-funnel-3" cx="100" cy="112" rx="60" ry="48" fill="none" stroke={PRIMARY} strokeWidth="2.4" />
          </g>

          <g className="m-plan">
            <path className="m-plan-link" d="M20 126 L24 156 L44 176" fill="none" stroke={BRIGHT} strokeWidth="2.2" strokeDasharray="5 5" strokeLinecap="round" strokeLinejoin="round" />
            <path className="m-plan-link m-plan-link-2" d="M44 176 L156 176 L178 154 L180 128" fill="none" stroke={SOFT} strokeWidth="2.2" strokeDasharray="5 5" strokeLinecap="round" strokeLinejoin="round" />
            <circle className="m-plan-node m-plan-node-1" cx="20" cy="126" r="4.6" fill={SOFT} stroke={INK} strokeWidth="2" />
            <circle className="m-plan-node m-plan-node-2" cx="24" cy="156" r="3.2" fill={BRIGHT} stroke={INK} strokeWidth="1.8" />
            <circle className="m-plan-node m-plan-node-3" cx="44" cy="176" r="4" fill={SOFT} stroke={INK} strokeWidth="2" />
            <circle className="m-plan-node m-plan-node-4" cx="156" cy="176" r="4" fill={SOFT} stroke={INK} strokeWidth="2" />
            <circle className="m-plan-node m-plan-node-5" cx="178" cy="154" r="3.2" fill={BRIGHT} stroke={INK} strokeWidth="1.8" />
            <circle className="m-plan-node m-plan-node-6" cx="180" cy="128" r="4.6" fill={SOFT} stroke={INK} strokeWidth="2" />
          </g>

          <g className="m-halo">
            <circle className="m-halo-ring m-halo-1" cx="100" cy="52" r="30" fill="none" stroke={BRIGHT} strokeWidth="2.6" />
            <circle className="m-halo-ring m-halo-2" cx="100" cy="52" r="40" fill="none" stroke={SOFT} strokeWidth="2" />
          </g>
        </g>

        <ellipse className="m-shadow" cx="100" cy="190" rx="48" ry="6.5" />

        <g className="m-bob">
          <g className="m-swarm-trails">
            <ellipse className="m-swarm-trail-1" cx="100" cy="104" rx="84" ry="32" fill="none" stroke={BRIGHT} strokeWidth="3.2" strokeLinecap="round" strokeDasharray="26 108" />
            <ellipse className="m-swarm-trail-2" cx="100" cy="104" rx="92" ry="38" fill="none" stroke={SOFT} strokeWidth="1.8" strokeLinecap="round" strokeDasharray="10 18" strokeOpacity="0.65" />
          </g>

          <g className="m-orbit">
            {ORBIT_POINTS.map((point, index) => (
              <g key={index} transform={`translate(${point.x.toFixed(2)} ${point.y.toFixed(2)})`}>
                <MiniUncensoredCode />
              </g>
            ))}
          </g>

          <g className="m-body-wrap">
            <g className="m-speed">
              <path className="m-speed-line m-speed-1" d="M12 92 H46" fill="none" stroke={SOFT} strokeWidth="3.2" strokeLinecap="round" />
              <path className="m-speed-line m-speed-2" d="M2 112 H38" fill="none" stroke={BRIGHT} strokeWidth="3.6" strokeLinecap="round" />
              <path className="m-speed-line m-speed-3" d="M14 132 H48" fill="none" stroke={SOFT} strokeWidth="3" strokeLinecap="round" />
              <path className="m-speed-line m-speed-4" d="M6 152 H34" fill="none" stroke={ICE} strokeWidth="2.6" strokeLinecap="round" />
            </g>

            <g className="m-feet">
              <rect x="71" y="171" width="21" height="15" rx="7.5" fill={ICE_LIGHT} stroke={INK} strokeWidth="3.2" />
              <rect x="108" y="171" width="21" height="15" rx="7.5" fill={ICE_LIGHT} stroke={INK} strokeWidth="3.2" />
            </g>

            <path d={BODY_PATH} fill={`url(#${uid}-body)`} />

            <g clipPath={`url(#${uid}-clip)`}>
              <g className="m-grain">
                <path className="m-grain-wave" d={waveFill} fill={`url(#${uid}-grain)`} />
                <g className="m-kernels">
                  {kernels.map((kernel, index) => (
                    <ellipse
                      key={index}
                      className="m-kernel"
                      cx={kernel.x.toFixed(1)}
                      cy={kernel.y.toFixed(1)}
                      rx="2.4"
                      ry="1.5"
                      fill={ICE_LIGHT}
                      opacity="0.85"
                      transform={`rotate(${kernel.r.toFixed(0)} ${kernel.x.toFixed(1)} ${kernel.y.toFixed(1)})`}
                      style={{ animationDelay: `${((index * 137) % 900) / 1000}s` }}
                    />
                  ))}
                </g>
                <path className="m-grain-line" d={waveLine} fill="none" stroke={ICE_LIGHT} strokeWidth="2.2" strokeOpacity="0.7" />
              </g>

              <g className="m-swirl">
                <g className="m-swirl-a">
                  <path d="M64 136 A38 38 0 0 1 124 104" fill="none" stroke={ICE_LIGHT} strokeWidth="4.5" strokeLinecap="round" strokeOpacity="0.85" />
                </g>
                <g className="m-swirl-b">
                  <path d="M136 130 A38 38 0 0 1 98 162" fill="none" stroke={ICE_LIGHT} strokeWidth="4" strokeLinecap="round" strokeOpacity="0.75" />
                </g>
                <path d="M78 158 A26 26 0 0 1 112 154" fill="none" stroke={ICE_LIGHT} strokeWidth="3.6" strokeLinecap="round" strokeOpacity="0.6" />
                <circle cx="100" cy="136" r="3.4" fill={ICE_LIGHT} fillOpacity="0.85" />
                <circle cx="88" cy="122" r="2.2" fill={ICE_LIGHT} fillOpacity="0.7" />
                <circle cx="114" cy="148" r="2.6" fill={ICE_LIGHT} fillOpacity="0.7" />
              </g>
            </g>

            <rect className="m-shine" x="64" y="70" width="9" height="88" rx="4.5" fill="#FFFFFF" fillOpacity="0.35" />
            <circle cx="68.5" cy="68" r="3.2" fill="#FFFFFF" fillOpacity="0.45" />

            <path d={BODY_PATH} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />

            <g className="m-face">
              <ellipse cx="68" cy="109" rx="6.6" ry="3.7" fill="#8EA2F2" fillOpacity="0.55" />
              <ellipse cx="132" cy="109" rx="6.6" ry="3.7" fill="#8EA2F2" fillOpacity="0.55" />

              <g className="m-eye-pos m-eye-pos-l">
                <g className="m-eye">
                  <ellipse cx="83" cy="98" rx="5.2" ry="6.4" fill={INK} />
                  <circle cx="84.9" cy="95.7" r="1.9" fill="#F4F7FF" />
                </g>
              </g>
              <g className="m-eye-pos m-eye-pos-r">
                <g className="m-eye">
                  <ellipse cx="117" cy="98" rx="5.2" ry="6.4" fill={INK} />
                  <circle cx="118.9" cy="95.7" r="1.9" fill="#F4F7FF" />
                </g>
              </g>

              <g className="m-eyes-closed">
                <path d="M76 99 Q83 92 90 99" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
                <path d="M110 99 Q117 92 124 99" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
              </g>

              <g className="m-brows m-brows-worried">
                <path d="M74 90 L89 86" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
                <path d="M126 90 L111 86" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
              </g>
              <g className="m-brows m-brows-focused">
                <path d="M74 86 L89 90" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
                <path d="M126 86 L111 90" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
              </g>

              {(state === "idle" || state === "reading" || state === "planning" || state === "compacting" || state === "swarming" || state === "waiting" || state === "editing") && (
                <path className="m-mouth" d="M92 108 Q100 115 108 108" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
              )}
              {state === "thinking" && <ellipse className="m-mouth" cx="100" cy="110" rx="2.7" ry="3.2" fill={INK} />}
              {state === "error" && (
                <path className="m-mouth" d="M92 113 Q100 106 108 113" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
              )}
              {state === "success" && (
                <path className="m-mouth" d="M90 106 Q100 120 110 106 Z" fill="#283569" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />
              )}
              {state === "running" && (
                <path className="m-mouth" d="M93 107 Q100 117 107 107 Z" fill="#283569" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />
              )}
            </g>

            <rect className="m-arm m-arm-l" x="28" y="112" width="30" height="13" rx="6.5" fill={ICE_LIGHT} stroke={INK} strokeWidth="3.2" />
            <rect className="m-arm m-arm-r" x="142" y="112" width="30" height="13" rx="6.5" fill={ICE_LIGHT} stroke={INK} strokeWidth="3.2" />

            <g className="m-prop m-book">
              <path d="M63 132 Q81 125 100 134 Q119 125 137 132 L137 162 Q119 155 100 164 Q81 155 63 162 Z" fill={ICE_LIGHT} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
              <path d="M100 134 L100 164" fill="none" stroke={INK} strokeWidth="3" />
              <path d="M72 140 Q81 137 92 141 M72 147 Q81 144 92 148 M108 141 Q119 137 128 140 M108 148 Q119 144 128 147" fill="none" stroke={BRIGHT} strokeWidth="2.2" strokeLinecap="round" />
            </g>

            <g className="m-prop m-blueprint">
              <rect x="61" y="127" width="78" height="40" rx="9" fill="#E4E9FF" stroke={INK} strokeWidth="3" />
              <rect className="m-bp-node" x="70" y="135" width="13" height="13" rx="3.5" fill={BRIGHT} stroke={INK} strokeWidth="2.2" />
              <path className="m-bp-line" d="M91 139 L129 139 M91 145 L118 145" fill="none" stroke={PRIMARY} strokeWidth="3" strokeLinecap="round" strokeDasharray="5 5" />
              <rect x="70" y="152" width="10" height="10" rx="2.5" fill="none" stroke={BRIGHT} strokeWidth="2.4" />
              <path className="m-bp-line m-bp-line-2" d="M87 157 L123 157" fill="none" stroke={PRIMARY} strokeWidth="3" strokeLinecap="round" strokeDasharray="5 5" />
            </g>

            <g className="m-prop m-pencil">
              <g className="m-pencil-inner">
                <rect x="163" y="96" width="12" height="58" rx="4" fill={BRIGHT} stroke={INK} strokeWidth="3" />
                <rect x="163" y="96" width="12" height="11" rx="4" fill={SOFT} stroke={INK} strokeWidth="3" />
                <path d="M163 154 L169 173 L175 154 Z" fill={ICE_LIGHT} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
                <path d="M167 164 L169 173 L171 164 Z" fill={INK} />
              </g>
            </g>

            <g className="m-prop m-diff">
              <rect x="22" y="134" width="44" height="36" rx="9" fill={ICE_LIGHT} stroke={INK} strokeWidth="2.8" />
              <rect className="m-diff-bar m-diff-add" x="30" y="143" width="24" height="4.6" rx="2.3" fill={BRIGHT} />
              <rect className="m-diff-bar m-diff-del" x="36" y="151" width="18" height="4.6" rx="2.3" fill={SOFT} />
              <rect className="m-diff-cursor" x="30" y="159" width="10" height="5.4" rx="1.8" fill={PRIMARY} />
            </g>

            <g className="m-scan" clipPath={`url(#${uid}-clip)`}>
              <g className="m-scan-sweep">
                <rect x="50" y="99" width="100" height="16" fill={ICE} fillOpacity="0.28" />
                <rect x="50" y="106" width="100" height="2.6" fill={ICE_LIGHT} fillOpacity="0.95" />
              </g>
            </g>

            <g className="m-cap">
              <path className="m-dome" d="M40 68 C40 44 68 30 100 30 C132 30 160 44 160 68 Z" fill={`url(#${uid}-roof)`} stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
              <path d="M58 52 C66 42 80 37 94 36" fill="none" stroke={ICE} strokeWidth="5" strokeLinecap="round" strokeOpacity="0.85" />
              <g className="m-hardhat">
                <path d="M100 31 L100 62" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeOpacity="0.5" />
                <circle cx="100" cy="51" r="9.5" fill={ICE_LIGHT} stroke={INK} strokeWidth="3" />
                <circle className="m-beacon-core" cx="100" cy="51" r="4.4" fill={SOFT} stroke={INK} strokeWidth="2" />
              </g>
              <g className="m-beacon">
                <circle className="m-beacon-halo" cx="100" cy="51" r="14" fill={BRIGHT} fillOpacity="0.35" />
                <circle className="m-beacon-dot" cx="100" cy="51" r="4.4" fill={SOFT} stroke={INK} strokeWidth="2" />
              </g>
              <rect x="36" y="61" width="128" height="14" rx="7" fill={PRIMARY} stroke={INK} strokeWidth="3.5" />
            </g>

            <g className="m-sprout">
              <path d="M100 36 C100 28 100 22 100 14" fill="none" stroke={INK} strokeWidth="6.5" strokeLinecap="round" />
              <path d="M100 36 C100 28 100 22 100 14" fill="none" stroke={BRIGHT} strokeWidth="3.2" strokeLinecap="round" />
              <path d="M100 23 C92 13 82 11 75 15 C77 23 88 27 100 23 Z" fill={BRIGHT} stroke={INK} strokeWidth="2.8" strokeLinejoin="round" />
              <path d="M100 19 C108 9 120 7 127 11 C125 19 112 23 100 19 Z" fill={SOFT} stroke={INK} strokeWidth="2.8" strokeLinejoin="round" />
              <path d="M84 16 C90 18 95 20 100 23 M116 12 C110 14 105 16 100 19" fill="none" stroke={ICE} strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.8" />
            </g>

            <g className="m-bloom">
              {[0, 72, 144, 216, 288].map((angle) => (
                <ellipse key={angle} cx="100" cy="3.4" rx="5.2" ry="6.4" fill={ICE} stroke={INK} strokeWidth="2.4" transform={`rotate(${angle} 100 10)`} />
              ))}
              <circle cx="100" cy="10" r="4.6" fill={BRIGHT} stroke={INK} strokeWidth="2.4" />
            </g>

            <g className="m-sweat">
              <g className="m-sweat-inner">
                <path d="M160 72 C164 78 166 83 164 88 C161 92 155 90 155 85 C155 81 157 77 160 72 Z" fill="#E07070" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />
              </g>
            </g>

            <g className="m-dots">
              <circle className="m-dot" cx="150" cy="46" r="4" fill={SOFT} stroke={INK} strokeWidth="2.2" />
              <circle className="m-dot" cx="163" cy="33" r="4.8" fill={BRIGHT} stroke={INK} strokeWidth="2.2" />
              <circle className="m-dot" cx="178" cy="20" r="4.2" fill={ICE} stroke={INK} strokeWidth="2.2" />
            </g>

            <g className="m-constellation">
              <path className="m-constellation-lines" d="M18 44 L32 22 L50 14 M32 22 L26 54" fill="none" stroke={BRIGHT} strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 4" />
              <circle className="m-star-node" cx="18" cy="44" r="2.8" fill={SOFT} stroke={INK} strokeWidth="1.4" />
              <circle className="m-star-node" cx="32" cy="22" r="3.4" fill={ICE} stroke={INK} strokeWidth="1.4" />
              <circle className="m-star-node" cx="50" cy="14" r="2.4" fill={SOFT} stroke={INK} strokeWidth="1.4" />
              <circle className="m-star-node" cx="26" cy="54" r="2.4" fill={ICE} stroke={INK} strokeWidth="1.4" />
            </g>

            <g className="m-sparkles">
              <g transform="translate(36 64)">
                <path className="m-spark" d={SPARK_PATH} fill={ICE} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
              </g>
              <g transform="translate(166 56) scale(0.82)">
                <path className="m-spark" d={SPARK_PATH} fill={SOFT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
              </g>
              <g transform="translate(176 120) scale(0.62)">
                <path className="m-spark" d={SPARK_PATH} fill={ICE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
              </g>
              <g transform="translate(24 126) scale(0.7)">
                <path className="m-spark" d={SPARK_PATH} fill={SOFT} stroke={INK} strokeWidth="1.9" strokeLinejoin="round" />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </span>
  );
}

export default Mascot;

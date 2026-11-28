import React, { useMemo } from "react";
import { AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/fonts";

// Self-hosted fonts (public/fonts) — no runtime dependency on Google Fonts CDN.
const OSWALD = "OswaldLocal";
const BEBAS = "BebasLocal";
loadFont({ family: OSWALD, url: staticFile("fonts/oswald-latin-500-normal.woff2"), format: "woff2", weight: "500" });
loadFont({ family: OSWALD, url: staticFile("fonts/oswald-latin-600-normal.woff2"), format: "woff2", weight: "600" });
loadFont({ family: OSWALD, url: staticFile("fonts/oswald-latin-700-normal.woff2"), format: "woff2", weight: "700" });
loadFont({ family: BEBAS, url: staticFile("fonts/bebas-neue-latin-400-normal.woff2"), format: "woff2", weight: "400" });

// ---------------- helpers ----------------
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, t: number) => {
  const x = clamp((t - a) / (b - a), 0, 1);
  return x * x * (3 - 2 * x);
};
export const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// piecewise-linear keyframed value
export function kf(t: number, keys: [number, number][]): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t <= t1) return lerp(v0, v1, (t - t0) / (t1 - t0));
  }
  return keys[keys.length - 1][1];
}

type Pt = { x: number; y: number };
const P = (x: number, y: number): Pt => ({ x, y });
const lerpPt = (a: Pt, b: Pt, t: number): Pt => P(lerp(a.x, b.x, t), lerp(a.y, b.y, t));

// 2-bone IK: returns joint (elbow/knee). bend=+1 rotates joint clockwise (screen coords, y down)
export function ikJoint(root: Pt, target: Pt, l1: number, l2: number, bend: number): Pt {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  let d = Math.sqrt(dx * dx + dy * dy);
  d = clamp(d, 1, l1 + l2 - 0.5);
  const a = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const base = Math.atan2(dy, dx);
  const ang = base + bend * a;
  return P(root.x + l1 * Math.cos(ang), root.y + l1 * Math.sin(ang));
}

// ---------------- punch phase (integrated rate) ----------------
export type CharCfg = {
  seed: number;
  crackKeys: [number, number][];
  rateKeys: [number, number][];
  zeroWindows: [number, number][];
};

const DT = 1 / 240;
export function buildPhase(cfg: CharCfg) {
  const rate = (t: number) => {
    let r = kf(t, cfg.rateKeys);
    for (const [a, b] of cfg.zeroWindows) if (t >= a && t < b) r = 0;
    return r;
  };
  const n = Math.ceil(42 / DT);
  const table = new Float32Array(n + 1);
  for (let i = 1; i <= n; i++) table[i] = table[i - 1] + rate((i - 0.5) * DT) * DT;
  const phaseAt = (t: number) => {
    const f = clamp(t / DT, 0, n - 1);
    const i = Math.floor(f);
    return lerp(table[i], table[i + 1], f - i);
  };
  const impacts: number[] = [];
  for (let i = 1; i <= n; i++) {
    const prev = Math.floor(table[i - 1] - 0.52);
    const cur = Math.floor(table[i] - 0.52);
    if (cur > prev && table[i] > 0.6) impacts.push(i * DT);
  }
  return { phaseAt, impacts };
}

// ---------------- cracks ----------------
export type Seg = { a: Pt; b: Pt; cum0: number; cum1: number };
export function buildCracks(seed: number, ox: number, oy: number, wallW: number) {
  const rnd = mulberry32(seed);
  const lines: Pt[][] = [];
  // star rays around impact point (first to appear)
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + rnd() * 0.5;
    const len = 16 + rnd() * 22;
    lines.push([P(ox, oy), P(ox + Math.cos(ang) * len, oy + Math.sin(ang) * len * 0.8)]);
  }
  // main crack walking right
  const main: Pt[] = [P(ox, oy)];
  let x = ox, y = oy;
  while (x < ox + wallW - 14) {
    x += 20 + rnd() * 16;
    y += (rnd() - 0.46) * 26;
    y = clamp(y, oy - 120, oy + 120);
    main.push(P(x, y));
  }
  lines.push(main);
  // branches off the main crack
  for (let i = 2; i < main.length - 1; i += 2) {
    const dir = rnd() > 0.5 ? 1 : -1;
    const br: Pt[] = [main[i]];
    let bx = main[i].x, by = main[i].y;
    const steps = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < steps; s++) {
      bx += 10 + rnd() * 14;
      by += dir * (14 + rnd() * 20);
      br.push(P(bx, by));
    }
    lines.push(br);
  }
  // vertical cracks from top edge (start AT the wall top, y=162 in lane coords)
  for (let i = 0; i < 3; i++) {
    const vx = ox + 40 + rnd() * (wallW - 80);
    const vt: Pt[] = [P(vx, oy - 132)];
    let px = vx, py = oy - 132;
    for (let s = 0; s < 3; s++) { px += (rnd() - 0.5) * 18; py += 26 + rnd() * 18; vt.push(P(px, py)); }
    lines.push(vt);
  }
  const segs: Seg[] = [];
  let cum = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      segs.push({ a, b, cum0: cum, cum1: cum + len });
      cum += len;
    }
  }
  return { segs, total: cum };
}

export function CrackLayer({ cracks, pct, goldAmt, clipId }: { cracks: { segs: Seg[]; total: number }; pct: number; goldAmt: number; clipId: string }) {
  const reveal = (pct / 100) * cracks.total;
  const els: React.ReactNode[] = [];
  cracks.segs.forEach((s, i) => {
    if (reveal <= s.cum0) return;
    const f = clamp((reveal - s.cum0) / (s.cum1 - s.cum0), 0, 1);
    const end = lerpPt(s.a, s.b, f);
    if (goldAmt > 0.01) {
      els.push(<line key={`g${i}`} x1={s.a.x} y1={s.a.y} x2={end.x} y2={end.y} stroke="#f5b921" strokeWidth={7} strokeLinecap="round" opacity={0.55 * goldAmt} />);
    }
    els.push(<line key={i} x1={s.a.x} y1={s.a.y} x2={end.x} y2={end.y} stroke="#040406" strokeWidth={3.2} strokeLinecap="round" />);
  });
  return <g clipPath={`url(#${clipId})`}>{els}</g>;
}

// ---------------- figure ----------------
export type Joints = {
  hip: Pt; shoulder: Pt; head: Pt;
  elbowF: Pt; handF: Pt; elbowB: Pt; handB: Pt;
  kneeF: Pt; footF: Pt; kneeB: Pt; footB: Pt;
};

const LIMB = 17;
const HEAD_R = 26;

// standing/guard/punch pose in local coords: feet near x=0, ground y=0, facing +x
export function standingPose(opts: {
  phase: number; // punch cycle position (continuous)
  punching: boolean;
  strikeTarget: Pt;
  shakeHand: boolean;
  t: number;
}): Joints {
  const { phase, punching, strikeTarget, shakeHand, t } = opts;
  const breathe = Math.sin(t * Math.PI * 2 * 0.4) * 2;
  const cyc = Math.floor(phase);
  const p = phase - cyc;
  // punch envelope: hand position factor 0=guard, 1=strike
  let ext = 0;
  let handPos: Pt;
  const guardPos = P(30, -214);
  const windPos = P(-22, -196);
  if (punching) {
    if (p < 0.38) {
      const e = easeInOutSine(p / 0.38);
      handPos = lerpPt(guardPos, windPos, e);
    } else if (p < 0.52) {
      const e = easeOutCubic((p - 0.38) / 0.14);
      handPos = lerpPt(windPos, strikeTarget, e);
      ext = e;
    } else if (p < 0.62) {
      handPos = strikeTarget;
      ext = 1;
    } else {
      const e = easeInOutSine((p - 0.62) / 0.38);
      handPos = lerpPt(strikeTarget, guardPos, e);
      ext = 1 - e;
    }
  } else {
    handPos = guardPos;
  }
  const lean = 4 + ext * 13;
  const crouch = ext * 4;
  const shoulder = P(lean, -230 + breathe + crouch);
  const hip = P(0, -112 + crouch * 0.5);
  const head = P(lean + 5, -230 - 40 + breathe + crouch);
  // alternate arms: even cycle -> front arm punches, odd -> back arm (offset slightly lower/farther)
  const frontPunches = cyc % 2 === 0;
  let handF: Pt, handB: Pt;
  if (shakeHand) {
    handF = P(38 + Math.sin(t * 55) * 7, -150 + Math.cos(t * 47) * 5);
    handB = guardPos;
  } else if (frontPunches) {
    handF = handPos;
    handB = P(16, -206 + breathe);
  } else {
    handB = handPos;
    handF = P(38, -208 + breathe);
  }
  const elbowF = ikJoint(shoulder, handF, 56, 56, 1);
  const elbowB = ikJoint(shoulder, handB, 56, 56, 1);
  const footF = P(34, 0);
  const footB = P(-36, 0);
  const kneeF = ikJoint(hip, footF, 58, 58, -1);
  const kneeB = ikJoint(hip, footB, 58, 58, -1);
  return { hip, shoulder, head, elbowF, handF, elbowB, handB, kneeF, footF, kneeB, footB };
}

export function seatedPose(): Joints {
  const hip = P(78, -20);
  const shoulder = P(60, -128);
  const head = P(56, -168);
  const kneeF = P(140, -52);
  const footF = P(152, -2);
  const kneeB = P(118, -34);
  const footB = P(178, -2);
  const elbowF = P(104, -84);
  const handF = P(138, -56);
  const elbowB = P(88, -70);
  const handB = P(116, -38);
  return { hip, shoulder, head, elbowF, handF, elbowB, handB, kneeF, footF, kneeB, footB };
}

export function kneelPose(): Joints {
  const hip = P(6, -60);
  const shoulder = P(28, -152);
  const head = P(40, -186);
  const kneeF = P(52, -56);
  const footF = P(56, 0);
  const kneeB = P(-36, -4);
  const footB = P(-78, -2);
  const elbowF = P(48, -104);
  const handF = P(46, -58);
  const elbowB = P(22, -100);
  const handB = P(14, -54);
  return { hip, shoulder, head, elbowF, handF, elbowB, handB, kneeF, footF, kneeB, footB };
}

// walking / standing-through pose, stepPhase drives legs when walking
export function walkPose(stepPhase: number, walking: boolean): Joints {
  const s1 = walking ? Math.sin(stepPhase) : 0;
  const s2 = walking ? Math.sin(stepPhase + Math.PI) : 0;
  const hip = P(0, -114 - (walking ? Math.abs(Math.cos(stepPhase)) * 3 : 0));
  const shoulder = P(4, -232);
  const head = P(8, -272);
  const footF = P(16 + s1 * 34, walking ? -Math.max(0, Math.sin(stepPhase)) * 15 : 0);
  const footB = P(-16 + s2 * 34, walking ? -Math.max(0, Math.sin(stepPhase + Math.PI)) * 15 : 0);
  const kneeF = ikJoint(hip, footF, 58, 58, -1);
  const kneeB = ikJoint(hip, footB, 58, 58, -1);
  const handF = P(16 + s2 * 10, -128);
  const handB = P(-8 + s1 * 10, -128);
  const elbowF = ikJoint(shoulder, handF, 56, 56, 1);
  const elbowB = ikJoint(shoulder, handB, 56, 56, 1);
  return { hip, shoulder, head, elbowF, handF, elbowB, handB, kneeF, footF, kneeB, footB };
}

export function blendJoints(a: Joints, b: Joints, t: number): Joints {
  const keys = Object.keys(a) as (keyof Joints)[];
  const out = {} as Joints;
  for (const k of keys) out[k] = lerpPt(a[k], b[k], t);
  return out;
}

export function Figure({ j, color, glowAmt }: { j: Joints; color: string; glowAmt: number }) {
  const line = (a: Pt, b: Pt, key: string) => (
    <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={LIMB} strokeLinecap="round" />
  );
  const style: React.CSSProperties =
    glowAmt > 0.01
      ? { filter: `drop-shadow(0 0 ${Math.round(20 * glowAmt)}px rgba(255,32,32,${0.85 * glowAmt}))` }
      : {};
  return (
    <g style={style}>
      {line(j.hip, j.kneeB, "lb1")}
      {line(j.kneeB, j.footB, "lb2")}
      {line(j.shoulder, j.elbowB, "ab1")}
      {line(j.elbowB, j.handB, "ab2")}
      {line(j.hip, j.shoulder, "torso")}
      {line(j.hip, j.kneeF, "lf1")}
      {line(j.kneeF, j.footF, "lf2")}
      {line(j.shoulder, j.elbowF, "af1")}
      {line(j.elbowF, j.handF, "af2")}
      <circle cx={j.head.x} cy={j.head.y} r={HEAD_R} fill={color} />
    </g>
  );
}

// ---------------- lanes ----------------
const LANE_H = 600;
const GROUND = 520; // lane-local ground y
const BASE_X = 562;
const WALL_X = 668;
const WALL_R = 940;
const WALL_TOP = 160;
const IMPACT: Pt = P(WALL_X + 4, 294); // lane coords
const WEAK: Pt = P(WALL_X + 4, 370);

function rateAt(cfg: CharCfg, t: number): number {
  let r = kf(t, cfg.rateKeys);
  for (const [a, b] of cfg.zeroWindows) if (t >= a && t < b) r = 0;
  return r;
}

function lerpColor(c1: string, c2: string, t: number): string {
  const p = (c: string, i: number) => parseInt(c.slice(i, i + 2), 16);
  const r = Math.round(lerp(p(c1, 1), p(c2, 1), t));
  const g = Math.round(lerp(p(c1, 3), p(c2, 3), t));
  const b = Math.round(lerp(p(c1, 5), p(c2, 5), t));
  return `rgb(${r},${g},${b})`;
}

const CFGS: (CharCfg & { label: string })[] = [
  {
    label: "STRENGTH", seed: 11,
    crackKeys: [[0, 0], [2, 0], [13, 18], [25, 34], [42, 34]],
    rateKeys: [[0, 0], [2, 0], [2.01, 1.6], [13, 1.6], [25, 0.7], [26, 0], [42, 0]],
    zeroWindows: [[16.5, 17.5], [20, 21], [23.5, 24.5]],
  },
  {
    label: "TECHNIQUE", seed: 23,
    crackKeys: [[0, 0], [2, 0], [13, 18], [25, 52], [31, 78], [34, 88], [42, 88]],
    rateKeys: [[0, 0], [2, 0], [2.01, 1.6], [13, 1.6], [25, 1.3], [31, 1.4], [33.5, 0.5], [34.2, 0], [42, 0]],
    zeroWindows: [[14, 15.2]],
  },
  {
    label: "WILLPOWER", seed: 37,
    crackKeys: [[0, 0], [2, 0], [13, 18], [25, 47], [31, 72], [38.2, 100], [42, 100]],
    rateKeys: [[0, 0], [2, 0], [2.01, 1.6], [13, 1.6], [31, 1.6], [38, 2.6], [38.3, 0], [42, 0]],
    zeroWindows: [],
  },
];

type Block = { x: number; y: number; w: number; h: number; pts: string; vx: number; vy: number; rv: number; delay: number; maxDy: number };
function buildBlocks(): Block[] {
  const rnd = mulberry32(77);
  const blocks: Block[] = [];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 4; c++) {
      const x = WALL_X + c * 68, y = WALL_TOP + r * 72, w = 68, h = 72;
      const j = () => (rnd() - 0.5) * 7;
      const pts = `${x + j()},${y + j()} ${x + w + j()},${y + j()} ${x + w + j()},${y + h + j()} ${x + j()},${y + h + j()}`;
      const cx = x + w / 2, cy = y + h / 2;
      const dist = Math.hypot(cx - IMPACT.x, cy - IMPACT.y);
      blocks.push({
        x, y, w, h, pts,
        vx: 50 + rnd() * 170,
        vy: -(30 + rnd() * 130),
        rv: (rnd() - 0.5) * 260,
        delay: dist * 0.0006 + rnd() * 0.12,
        maxDy: GROUND - (y + h) + rnd() * 10,
      });
    }
  }
  return blocks;
}

function Lane({ idx, top, t }: { idx: number; top: number; t: number }) {
  const cfg = CFGS[idx];
  const phase = useMemo(() => buildPhase(cfg), [cfg]);
  const cracks = useMemo(() => buildCracks(cfg.seed, IMPACT.x, IMPACT.y, WALL_R - WALL_X - 12), [cfg]);
  const blocks = useMemo(() => buildBlocks(), []);
  const pct = kf(t, cfg.crackKeys);
  const rate = rateAt(cfg, t);
  const isStr = idx === 0, isTec = idx === 1, isWil = idx === 2;

  // ----- pose -----
  const centerTarget = P(100, -226);
  const weakTarget = P(100, -150);
  const studying = isTec && t >= 14 && t < 15.2;
  const strikeTarget = isTec && t >= 15.2 ? weakTarget : centerTarget;
  const shakeHand = isStr && cfg.zeroWindows.some(([a, b]) => t >= a && t < b);
  let joints = standingPose({ phase: phase.phaseAt(t), punching: rate > 0.02, strikeTarget, shakeHand, t });
  let baseX = BASE_X;
  let color = "#F5F6FA";
  let glowAmt = 0;

  if (isStr) {
    const grey = smoothstep(26.3, 27.3, t);
    color = lerpColor("#F5F6FA", "#83838b", grey);
    const sit = smoothstep(27, 28.6, t);
    if (sit > 0) joints = blendJoints(joints, seatedPose(), easeInOut(sit));
  }
  if (isTec) {
    if (studying) {
      const target = P(100, -150);
      joints = { ...joints, handF: target, elbowF: ikJoint(joints.shoulder, target, 56, 56, 1), head: P(joints.head.x + 8, joints.head.y + 3) };
    }
    const kneel = smoothstep(34.3, 35.3, t);
    if (kneel > 0) joints = blendJoints(joints, kneelPose(), easeInOut(kneel));
    if (t >= 36 && t < 38) {
      const s = Math.sin((t - 36) * 8) * 3.5 * (1 - (t - 36) / 2);
      joints = { ...joints, head: P(joints.head.x + s, joints.head.y) };
    }
  }
  if (isWil) {
    glowAmt = smoothstep(31, 36, t) * (1 - 0.55 * smoothstep(38.3, 40, t));
    if (t >= 38.3) {
      const guard = standingPose({ phase: 0, punching: false, strikeTarget: centerTarget, shakeHand: false, t });
      const walking = t >= 39.2 && t < 40.8;
      const stepPhase = (t - 39.2) * Math.PI * 2 * 1.7;
      const walk = walkPose(stepPhase, walking);
      const wb = smoothstep(38.8, 39.4, t);
      joints = blendJoints(guard, walk, easeInOut(wb));
      baseX = lerp(BASE_X, 800, easeInOut(smoothstep(39.2, 40.8, t)));
    }
  }

  // ----- lane screen shake (Willpower phase 4 impacts) -----
  let shX = 0, shY = 0;
  if (isWil) {
    for (const ti of phase.impacts) {
      if (ti < 31) continue;
      const age = t - ti;
      if (age >= 0 && age < 0.3) {
        shX += Math.sin(age * 70) * 3.5 * Math.exp(-age * 9);
        shY += Math.cos(age * 63) * 2.5 * Math.exp(-age * 9);
      }
    }
  }

  // ----- dust + impact flashes -----
  const fx: React.ReactNode[] = [];
  phase.impacts.forEach((ti, ii) => {
    const age = t - ti;
    if (age < 0 || age > 0.4) return;
    const contact = isTec && ti >= 15.2 ? WEAK : IMPACT;
    if (age < 0.13) {
      const col = isStr && ti >= 13 && ti <= 25 ? "#ff2d2d" : "#ffffff";
      [-0.9, -0.3, 0.3, 0.9].forEach((a, k) => {
        fx.push(
          <line key={`f${ii}-${k}`} x1={contact.x - 4} y1={contact.y} x2={contact.x - 4 - Math.cos(a) * 17} y2={contact.y + Math.sin(a) * 17}
            stroke={col} strokeWidth={3} strokeLinecap="round" opacity={(1 - age / 0.13) * 0.9} />
        );
      });
    }
    const big = isWil && ti >= 31;
    const n = big ? 10 : 5;
    const rnd = mulberry32(idx * 100003 + ii * 131 + 7);
    for (let k = 0; k < n; k++) {
      const ang = Math.PI + (rnd() - 0.5) * 1.7;
      const spd = (big ? 130 : 70) + rnd() * (big ? 260 : 150);
      const px = contact.x - 4 + Math.cos(ang) * spd * age;
      const py = contact.y + Math.sin(ang) * spd * age + 90 * age * age;
      fx.push(<circle key={`d${ii}-${k}`} cx={px} cy={py} r={2 + rnd() * 2.6} fill="#c9c9cf" opacity={(1 - age / 0.4) * 0.75} />);
    }
  });

  // ----- wall -----
  const collapsed = isWil && t >= 38.2;
  const goldLeak = isWil && !collapsed ? smoothstep(72, 100, pct) * 0.9 : 0;
  const burst = isWil ? easeOutCubic(smoothstep(38.2, 39.4, t)) : 0;

  return (
    <div style={{ position: "absolute", top, left: 0, width: 1080, height: LANE_H, overflow: "hidden", transform: `translate(${shX}px, ${shY}px)` }}>
      <svg width={1080} height={LANE_H} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <radialGradient id={`gold-${idx}`}>
            <stop offset="0%" stopColor="#ffd34d" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#f5b921" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#f5b921" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`aura-${idx}`}>
            <stop offset="0%" stopColor="#ff2020" stopOpacity="0.38" />
            <stop offset="60%" stopColor="#ff2020" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#ff2020" stopOpacity="0" />
          </radialGradient>
          <clipPath id={`wallclip-${idx}`}>
            <rect x={WALL_X} y={WALL_TOP} width={WALL_R - WALL_X} height={GROUND - WALL_TOP} />
          </clipPath>
        </defs>
        {/* ground */}
        <rect x={0} y={GROUND} width={1080} height={6} fill="#17171d" />
        <line x1={0} y1={GROUND} x2={1080} y2={GROUND} stroke="#43434c" strokeWidth={2} />
        {/* gold burst behind wall */}
        {burst > 0 && (
          <circle cx={710} cy={294} r={60 + 430 * burst} fill={`url(#gold-${idx})`} opacity={0.9 * burst} />
        )}
        {/* wall */}
        {!collapsed ? (
          <g>
            <rect x={WALL_X} y={WALL_TOP} width={WALL_R - WALL_X} height={GROUND - WALL_TOP} fill="#22222a" />
            {[1, 2, 3].map((c) => (
              <line key={`v${c}`} x1={WALL_X + c * 68} y1={WALL_TOP} x2={WALL_X + c * 68} y2={GROUND} stroke="#101014" strokeWidth={2} />
            ))}
            {[1, 2, 3, 4].map((r) => (
              <line key={`h${r}`} x1={WALL_X} y1={WALL_TOP + r * 72} x2={WALL_R} y2={WALL_TOP + r * 72} stroke="#101014" strokeWidth={2} />
            ))}
            <line x1={WALL_X} y1={WALL_TOP} x2={WALL_R} y2={WALL_TOP} stroke="#7a7a84" strokeWidth={3} />
            <line x1={WALL_X} y1={WALL_TOP} x2={WALL_X} y2={GROUND} stroke="#7a7a84" strokeWidth={3} />
            <CrackLayer cracks={cracks} pct={pct} goldAmt={goldLeak} clipId={`wallclip-${idx}`} />
            {isTec && t >= 15.2 && (
              <circle cx={WEAK.x} cy={WEAK.y} r={10} fill="none" stroke="#55555e" strokeWidth={2} />
            )}
          </g>
        ) : (
          <g>
            {blocks.map((b, i) => {
              const te = t - 38.2 - b.delay;
              if (te <= 0) return <polygon key={i} points={b.pts} fill="#22222a" stroke="#101014" strokeWidth={2} />;
              const dy = Math.min(b.vy * te + 0.5 * 980 * te * te, b.maxDy);
              const dx = b.vx * te;
              const rot = b.rv * Math.min(te, 0.55);
              const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
              return <polygon key={i} points={b.pts} fill="#22222a" stroke="#101014" strokeWidth={2} transform={`translate(${dx} ${dy}) rotate(${rot} ${cx} ${cy})`} />;
            })}
          </g>
        )}
        {/* red glow aura behind Willpower (follows him, soft radial falloff) */}
        {isWil && glowAmt > 0.01 && (
          <ellipse cx={baseX + 10} cy={GROUND - 150} rx={170} ry={210} fill={`url(#aura-${idx})`} opacity={glowAmt} />
        )}
        {/* figure */}
        <g transform={`translate(${baseX} ${GROUND})`}>
          <Figure j={joints} color={color} glowAmt={isWil ? glowAmt : 0} />
        </g>
        {fx}
        {/* sting accents while Strength shakes his hand */}
        {shakeHand && (
          <g opacity={0.55 + 0.35 * Math.sin(t * 30)}>
            {[0, 1, 2].map((k) => {
              const hx = baseX + joints.handF.x, hy = GROUND + joints.handF.y;
              const a = -0.6 + k * 0.55;
              return <line key={k} x1={hx + Math.cos(a) * 20} y1={hy + Math.sin(a) * 20} x2={hx + Math.cos(a) * 32} y2={hy + Math.sin(a) * 32} stroke="#ff2d2d" strokeWidth={3.5} strokeLinecap="round" />;
            })}
          </g>
        )}
      </svg>
      {/* label + HUD */}
      <div style={{
        position: "absolute", left: 56, top: 30, fontFamily: OSWALD, fontWeight: 700, fontSize: 44,
        letterSpacing: 4, color: isWil ? "#ff3030" : "#F5F6FA",
        textShadow: isWil ? "0 0 18px rgba(255,40,40,0.85), 0 0 46px rgba(255,40,40,0.45)" : "0 0 12px rgba(245,246,250,0.25)",
      }}>
        {cfg.label}
      </div>
      <div style={{
        position: "absolute", left: 58, top: 90, fontFamily: OSWALD, fontWeight: 600, fontSize: 29,
        letterSpacing: 3, color: "#b9b9c0",
      }}>
        CRACK {Math.round(pct)}%
      </div>
      {/* speech bubble — Strength quits */}
      {isStr && t >= 26 && t < 31 && (
        <div style={{
          position: "absolute", left: 330, top: 118, backgroundColor: "#F5F6FA", borderRadius: 14,
          padding: "9px 16px", fontFamily: OSWALD, fontWeight: 700, fontSize: 27, letterSpacing: 1,
          color: "#0a0a0c", opacity: Math.min(smoothstep(26, 26.35, t), 1 - smoothstep(30.5, 31, t)),
        }}>
          CAN'T FEEL MY <span style={{ color: "#e01414" }}>HANDS</span>
          <div style={{
            position: "absolute", right: 34, bottom: -9, width: 18, height: 18,
            backgroundColor: "#F5F6FA", transform: "rotate(45deg)",
          }} />
        </div>
      )}
    </div>
  );
}

// ---------------- main ----------------
export const WallVs: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  const lanesOpacity = lerp(0.32, 1, smoothstep(1.7, 2.3, t));
  const night = 0.26 * smoothstep(13, 25, t);
  const rainAmt = smoothstep(16.8, 19.5, t);
  const titleOpacity = 1 - smoothstep(1.7, 2.15, t);
  const titleScale = lerp(0.94, 1, easeOutCubic(clamp(t / 0.6, 0, 1)));
  const endDim = 0.5 * smoothstep(40, 41.2, t);

  const drops = useMemo(() => {
    const rnd = mulberry32(999);
    return Array.from({ length: 130 }, () => ({ x: rnd() * 1140 - 30, len: 26 + rnd() * 20, spd: 950 + rnd() * 420, off: rnd() * 2100 }));
  }, []);

  return (
    <AbsoluteFill style={{ backgroundColor: "#050508" }}>
      {/* warm central glow */}
      <div style={{
        position: "absolute", inset: 0,
        background: "radial-gradient(ellipse 950px 1150px at 50% 46%, rgba(92,66,32,0.20), rgba(0,0,0,0) 70%)",
      }} />
      <div style={{ position: "absolute", inset: 0, opacity: lanesOpacity }}>
        <Lane idx={0} top={60} t={t} />
        <Lane idx={1} top={660} t={t} />
        <Lane idx={2} top={1260} t={t} />
      </div>
      {/* night dim */}
      <div style={{ position: "absolute", inset: 0, backgroundColor: "#000", opacity: night }} />
      {/* end dim on lanes 1-2 */}
      <div style={{ position: "absolute", top: 60, left: 0, width: 1080, height: 600, backgroundColor: "#000", opacity: endDim }} />
      <div style={{ position: "absolute", top: 660, left: 0, width: 1080, height: 600, backgroundColor: "#000", opacity: endDim }} />
      {/* rain */}
      {rainAmt > 0.01 && (
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
          {drops.map((d, i) => {
            const y = ((d.off + t * d.spd) % 2080) - 90;
            return <line key={i} x1={d.x} y1={y} x2={d.x - 7} y2={y + d.len} stroke="#9a9aa2" strokeWidth={2} opacity={0.32 * rainAmt} />;
          })}
        </svg>
      )}
      {/* title */}
      {titleOpacity > 0.01 && (
        <div style={{
          position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center",
          opacity: titleOpacity,
        }}>
          <div style={{
            fontFamily: BEBAS, fontSize: 96, letterSpacing: 2, color: "#F5F6FA", whiteSpace: "nowrap",
            transform: `scale(${titleScale}) scaleX(0.94)`,
            textShadow: "0 0 26px rgba(245,246,250,0.30)",
          }}>
            WHO BREAKS THE{" "}
            <span style={{ color: "#ff2020", textShadow: "0 0 22px rgba(255,32,32,0.9), 0 0 55px rgba(255,32,32,0.5)" }}>WALL?</span>
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};

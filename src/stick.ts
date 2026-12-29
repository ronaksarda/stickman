// The drawing. He is a few lines and a circle. A "pose" is a list of angles: how far each arm and leg is bent.
//   target   which pose fits what he is doing
//   step     move a little from the pose he has toward the pose he should have. That makes it look smooth.
//   draw     paint the lines
// Fun to play with: change a number in STAND or in target, save, and look.
//
// The stickman: clean vector lines on a canvas, no image assets. He stands, walks, points and gestures. He never sits.
// Coordinates are window pixels. SHOULDER and the arm length must match electron/drive.ts, which parks him by them.
import type { GuyState, Prop } from '../electron/preload';

const GROUND = 203;
const HIP = { x: 120, y: 168 };
const SHOULDER_Y = 138;
const HEAD_R = 13;
const ARM = 16; // each half: 32 in total
const LEG = 17.5;

const INK = '#1d1b19';
const PAPER = '#fff';
const ACCENT = '#2563eb';
const YELLOW = '#fbbf24';

type P = { x: number; y: number };

/** Angles in radians from straight down. Positive swings toward the way he faces. */
interface Pose {
  lean: number;
  drop: number; // hips down, px
  head: number; // head tilt forward, px
  armA: number; // front arm: upper, lower
  foreA: number;
  armB: number; // back arm
  foreB: number;
  thighA: number;
  shinA: number;
  thighB: number;
  shinB: number;
}

const STAND: Pose = { lean: 0, drop: 0, head: 0, armA: 0.28, foreA: 0.42, armB: -0.28, foreB: -0.12, thighA: 0.16, shinA: 0.12, thighB: -0.16, shinB: -0.2 };

export interface Look {
  state: GuyState;
  vel: number;
  facing: 1 | -1;
  mouth: number; // 0..1 from the voice
  point: P | null; // window coordinates
  prop: Prop | null;
  still: boolean; // reduced motion
}

const pose: Pose = { ...STAND };
let walk = 0;
let nextBlink = 2;
let fidget: { kind: 'wave' | 'look' | 'stretch' | 'nod'; from: number } | null = null;
let nextFidget = 14;
let worn: Prop | null = null;
let wornFrom = 0;
let arm = ARM; // longer while he covers his eyes, or his elbows would be in his face

const WALKING: GuyState[] = ['departing', 'driving', 'returning'];

function target(l: Look, t: number): Pose {
  const s = Math.sin;
  if (WALKING.includes(l.state) && !l.still) {
    const a = s(walk);
    const lift = (x: number) => Math.max(0, Math.cos(x)) * 0.95; // knee bends while that leg swings forward
    return {
      lean: 0.13, drop: Math.abs(Math.cos(walk)) * 1.6, head: 1,
      armA: -a * 0.65, foreA: -a * 0.65 + 0.6, armB: a * 0.65, foreB: a * 0.65 + 0.6,
      thighA: a * 0.62, shinA: a * 0.62 - lift(walk), thighB: -a * 0.62, shinB: -a * 0.62 - lift(walk + Math.PI),
    };
  }
  switch (l.state) {
    case 'held': {
      // Hanging by the scruff: legs trail behind the swing and kick.
      const swing = Math.max(-0.9, Math.min(0.9, (-l.vel * l.facing) / 900));
      const kick = l.still ? 0 : s(t * 13) * 0.35;
      return { lean: swing * 0.35, drop: 0, head: -1, armA: 2.3 + s(t * 11) * 0.35, foreA: 2.7 - s(t * 11) * 0.5, armB: -2.2 + s(t * 12) * 0.35, foreB: -2.6 - s(t * 12) * 0.5, thighA: swing + 0.3 + kick, shinA: swing * 1.3 - 0.1 + kick, thighB: swing - 0.3 - kick, shinB: swing * 1.3 - 0.5 - kick };
    }
    case 'falling':
      return { lean: -0.15, drop: -4, head: -2, armA: 2.5, foreA: 2.9, armB: -2.5, foreB: -2.9, thighA: 0.75, shinA: 0.2, thighB: -0.75, shinB: -0.9 };
    case 'crawling': {
      // On hands and knees. The opposite arm and knee move together.
      const a = l.vel ? s(walk * 0.7) : 0;
      return { lean: 1.36, drop: 16.5, head: 0, armA: -0.45 + a * 0.4, foreA: 0.75 + a * 0.3, armB: -0.45 - a * 0.4, foreB: 0.75 - a * 0.3, thighA: -a * 0.38, shinA: -1.45, thighB: a * 0.38, shinB: -1.5 };
    }
    case 'listening':
      return { ...STAND, lean: 0.12, head: 2, armA: 1.1, foreA: 2.95 }; // hand to the ear
    case 'thinking':
      return { ...STAND, head: 1, armA: 1, foreA: 3.55 + s(t * 5) * 0.08, armB: 0.35, foreB: 1.3 }; // hand on the chin
    case 'talking':
      return { ...STAND, armA: 0.6 + s(t * 5) * 0.18, foreA: 1.75 + s(t * 7) * 0.3 };
    case 'delivering':
      return { ...STAND, armA: 0.95, foreA: 1.75, armB: 0.8, foreB: 1.6 };
    case 'working':
      return { ...STAND, armA: 0.85, foreA: 1.6 + s(t * 16) * 0.12, armB: 0.7, foreB: 1.5 - s(t * 16) * 0.12 }; // typing in the air
    case 'sulking':
      return { ...STAND, lean: 0.06, head: 4, armA: 0.75, foreA: -1.9, armB: -0.75, foreB: 1.9 }; // arms crossed
    case 'asleep':
      return { ...STAND, lean: 0.12, head: 6, drop: 1.5 + s(t * 1.4) * 0.6, armA: 0.12, foreA: 0.06, armB: -0.05, foreB: 0.02 };
  }
  const breath = { ...STAND, drop: 0.5 + s(t * 1.8) * 0.5 };
  if (l.still || !fidget) return breath;
  if (fidget.kind === 'wave') return { ...breath, armA: 2.5, foreA: 2.9 + s(t * 11) * 0.42 };
  if (fidget.kind === 'nod') return { ...breath, head: 6 - 6 * Math.cos((t - fidget.from) * 7) };
  if (fidget.kind === 'stretch') return { ...breath, drop: -2, head: -1, armA: 2.75, foreA: 3.0, armB: -2.75, foreB: -3.0 };
  return breath;
}

// ---------- what he holds or wears: one thing for each kind of job ----------

type Part = [path: string, fill?: string, width?: number, line?: string];
/**
 * Paths are drawn as if he looks to the right. hand: 0,0 is his hand. head: 0,0 is the middle of his head.
 * a, b = where his hands go, from the shoulder. w = a wave from -1 to 1, tilt = how far the thing in his hand is turned.
 */
interface Kit {
  speed: number;
  a?: (w: number) => P;
  b?: (w: number) => P;
  tilt?: (w: number) => number;
  head?: Part[];
  hand?: Part[];
  front?: Part[]; // more in his hand, but only in the front one
}
const at = (x: number, y: number): P => ({ x, y });
const KITS: Record<Prop, Kit> = {
  magnifier: {
    speed: 2.2,
    a: (w) => at(21.5 + w * 1.5, 2 + w),
    hand: [['M1,4 L-4,-8', undefined, 5], ['M-17,-18 a10.5,10.5 0 1 0 21,0 a10.5,10.5 0 1 0 -21,0Z', '#dbeafe', 3], ['M-13.5,-21 q1.5,-3 4,-3.8', undefined, 2, PAPER]],
    front: [['M-10,-17.5 a3.4,4.6 0 1 0 6.8,0 a3.4,4.6 0 1 0 -6.8,0Z', INK, 0.5]], // his own eye, big
  },
  teacher: {
    speed: 2.5,
    a: (w) => at(22, -2 + w * 2),
    tilt: (w) => w * 0.12,
    head: [['M-10,-6 V-14 H10 V-6 Q0,-10 -10,-6Z', INK, 2], ['M-20,-14.5 L0,-21 L20,-14.5 L0,-8Z', INK, 2], ['M0,-14.5 L-15,-12 V-4', undefined, 2.2, YELLOW], ['M-15,-4 V1', undefined, 4, YELLOW]],
    front: [['M-3,3 L20,-20', undefined, 3]],
  },
  builder: {
    speed: 9,
    a: () => at(21, 3),
    tilt: (w) => 0.55 + w * 0.35,
    head: [['M-14.5,-7 C-14.5,-26 14.5,-26 14.5,-7Z', YELLOW, 2.6], ['M-4,-20.5 V-11 M4,-20.5 V-11', undefined, 2], ['M-16,-8 H20', undefined, 6], ['M-15.5,-8 H19.5', undefined, 2, YELLOW]],
    hand: [['M0,6 V-15', undefined, 5], ['M-7,-22 H6 L9,-20 V-16 L6,-14 H-7Z', '#9aa7b8', 2.4]],
  },
  clock: {
    speed: 1,
    a: () => at(21, 2),
    hand: [['M-4,-1 L-6,3 M12,-1 L14,3', undefined, 3], ['M-7,-19 a5,5 0 0 1 8,-6Z M15,-19 a5,5 0 0 0 -8,-6Z', ACCENT, 2.4], ['M-9,-11 a13,13 0 1 0 26,0 a13,13 0 1 0 -26,0Z', PAPER, 3]],
  },
  broom: {
    speed: 4,
    a: (w) => at(21 + w * 3, 5),
    b: (w) => at(20 + w * 1.5, 18),
    tilt: (w) => 0.12 - w * 0.13,
    hand: [['M-3,-22 L3,38', undefined, 4], ['M-3,37 H9 L16,55 Q3,60 -10,55Z', YELLOW, 2.6], ['M-1,45 L-3,54 M3,45 V55 M7,45 L9,54', undefined, 1.6]],
  },
  letter: {
    speed: 2.5,
    a: (w) => at(19, 4 + w),
    tilt: (w) => w * 0.05,
    hand: [['M-3,-17 H25 V2 H-3Z', PAPER, 2.8], ['M-3,-17 L11,-6 L25,-17', undefined, 2.4], ['M8.4,-6.5 a2.8,2.8 0 1 0 5.6,0 a2.8,2.8 0 1 0 -5.6,0Z', ACCENT, 1]],
  },
  headphones: {
    speed: 7,
    head: [['M-15,-2 C-16,-23 16,-23 15,-2', undefined, 4.5], ['M-19,-6 Q-19,-8 -16,-8 H-12 V7 H-16 Q-19,7 -19,5Z', ACCENT, 2.4], ['M19,-6 Q19,-8 16,-8 H12 V7 H16 Q19,7 19,5Z', ACCENT, 2.4]],
  },
  wrench: {
    speed: 4,
    a: () => at(20, 1),
    tilt: (w) => 0.55 + w * 0.3,
    hand: [['M-3,7 V-12 C-10,-15 -10,-26 -4,-28.5 V-20 L0,-17.5 L4,-20 V-28.5 C10,-26 10,-15 3,-12 V7 Q0,10 -3,7Z', '#b6c4d6', 2.6]],
  },
  medic: {
    speed: 2,
    a: (w) => at(17, 23 + w * 0.8),
    hand: [['M-5,7 V3 Q-5,0 -2,0 H4 Q7,0 7,3 V7', undefined, 3], ['M-13,7 H15 V27 H-13Z', '#16a34a', 2.8], ['M1,11 V23 M-5,17 H7', undefined, 4.5, PAPER]],
  },
  blind: { speed: 0 }, // no thing, only a pose
};
const NO_PROP: GuyState[] = ['held', 'falling', 'crawling', 'asleep'];
const wave = (l: Look, t: number) => (l.still || !l.prop ? 0 : Math.sin(t * KITS[l.prop].speed));
/** His front hand is at his ear or points at something: the thing goes to the other one. */
const taken = (l: Look) => l.point !== null || l.state === 'listening';

/** The two angles that bring a hand to a point, given from the shoulder. The elbow hangs down, or up with bend = 1. */
function reach(p: P, bend: 1 | -1 = -1): [number, number] {
  const a = Math.atan2(p.x, p.y);
  const b = Math.acos(Math.min(1, Math.hypot(p.x, p.y) / (2 * arm)));
  return [a + bend * b, a - bend * b];
}

/** edge = only the pale edge of a hat, which goes behind his head. */
function props(c: CanvasRenderingContext2D, l: Look, j: ReturnType<typeof joints>, t: number, edge = false) {
  if (!l.prop || NO_PROP.includes(l.state)) return;
  if (l.prop === 'blind') {
    const f = l.facing;
    // His lower arms again, this time in front of his face, with white hands: black ones would look like sunglasses.
    for (const [elbow, hand, side] of edge ? [] : ([[j.elbowB, j.handB, -f], [j.elbowA, j.handA, f]] as const)) {
      c.strokeStyle = INK;
      c.lineWidth = 4.5;
      c.beginPath();
      c.moveTo(elbow.x, elbow.y);
      c.lineTo(hand.x, hand.y);
      c.stroke();
      // Flat hands, with the fingertips together over his nose. The thin line is the gap between two fingers.
      const tip = { x: hand.x - side * 5.4, y: hand.y - 6 };
      for (const [color, w, x, y] of [[INK, 11.5, hand.x, hand.y], [PAPER, 7.8, hand.x, hand.y], [INK, 1.3, (hand.x + tip.x) / 2, (hand.y + tip.y) / 2]] as const) {
        c.strokeStyle = color;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(tip.x - (w < 2 ? side * 2 : 0), tip.y);
        c.stroke();
      }
    }
    return;
  }
  const kit = KITS[l.prop];
  const w = wave(l, t);
  const p = l.still ? 1 : Math.min(1, (t - wornFrom) / 0.25);
  const pop = p < 0.6 ? (p / 0.6) * 1.15 : 1.15 - ((p - 0.6) / 0.4) * 0.15;
  const within = (o: P, tilt: number, paint: () => void) => {
    c.save();
    c.translate(o.x, o.y);
    c.scale(l.facing * pop, pop);
    c.rotate(tilt);
    paint();
    c.restore();
  };
  // For all parts at once, so that no part cuts into another one.
  const pale = (parts: Part[]) => {
    for (const [d, , width = 2.6] of parts) (c.strokeStyle = PAPER), (c.lineWidth = width + 4), c.stroke(new Path2D(d));
  };
  const paint = (parts: Part[]) => {
    for (const [d, fill, width = 2.6, line = INK] of parts) {
      const path = new Path2D(d);
      if (fill) (c.fillStyle = fill), c.fill(path);
      c.strokeStyle = line;
      c.lineWidth = width;
      c.stroke(path);
    }
    if (l.prop === 'clock') {
      // Its hands turn clockwise, also when he looks to the left.
      c.translate(4, -11);
      c.scale(l.facing, 1);
      const turn = l.still ? 0 : t * 2.4;
      for (const [a, len, color] of [[1.05 + turn, 8.5, ACCENT], [-1.05 + turn / 12, 5.5, INK]] as const) {
        c.strokeStyle = color;
        c.lineWidth = 2.4;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(Math.sin(a) * len, -Math.cos(a) * len);
        c.stroke();
      }
    }
  };
  if (kit.head) within(j.head, 0, () => (edge ? pale : paint)(kit.head!));
  const parts = [...(kit.hand ?? []), ...((!taken(l) && kit.front) || [])];
  if (!parts.length || edge) return;
  const hand = taken(l) ? j.handB : j.handA;
  const tilt = kit.tilt?.(w) ?? 0;
  within(hand, tilt, () => pale(parts));
  // The pale edge went over his arms: draw those again, so that he really holds it.
  c.strokeStyle = INK;
  c.lineWidth = 4.5;
  c.beginPath();
  if (!taken(l)) c.moveTo(j.elbowA.x, j.elbowA.y), c.lineTo(j.handA.x, j.handA.y);
  if (taken(l) || kit.b) c.moveTo(j.elbowB.x, j.elbowB.y), c.lineTo(j.handB.x, j.handB.y);
  c.stroke();
  within(hand, tilt, () => paint(parts));
}
let nodAt = -10;
/** Yes, understood. Still walking home? Then when he is there. */
export const nod = (t: number) => void (nodAt = t);

/** Moves the pose toward its target. Returns true while anything is still moving, so the caller keeps the frame rate up. */
export function step(l: Look, t: number, dt: number): boolean {
  if (l.state !== 'idle') (fidget = null), (nextFidget = t + 12);
  else if (t - nodAt < 4) (fidget = { kind: 'nod', from: t }), (nodAt = -10);
  else if (fidget && t - fidget.from > 1.8) (fidget = null), (nextFidget = t + 14 + Math.random() * 16);
  else if (!fidget && t > nextFidget) fidget = { kind: (['wave', 'look', 'stretch'] as const)[Math.floor(Math.random() * 3)], from: t };
  if (l.state === 'crawling') walk += (Math.abs(l.vel) * dt) / 15;
  if (WALKING.includes(l.state)) walk += (Math.max(Math.abs(l.vel), 260) * dt) / 24;

  if (l.prop !== worn) (worn = l.prop), (wornFrom = t);

  const to = target(l, t);
  if (l.prop && !NO_PROP.includes(l.state)) {
    const { a, b } = KITS[l.prop];
    const w = wave(l, t);
    if (a || taken(l)) (to.armB = STAND.armB), (to.foreB = STAND.foreB);
    if (a && !taken(l)) [to.armA, to.foreA] = reach(a(w));
    if (a && b) [to.armB, to.foreB] = reach((taken(l) ? a : b)(w));
    if (l.prop === 'headphones') to.head = 1 + w * 1.5;
    if (l.prop === 'blind') {
      // One hand over each eye, the elbows out.
      const { head, shoulder } = joints(l.facing);
      const eye = (dx: number) => at((head.x - shoulder.x) * l.facing + 2.5 + dx, head.y + 1.5 - shoulder.y);
      [to.armA, to.foreA] = reach(eye(9));
      [to.armB, to.foreB] = reach(eye(-9), 1).map((a) => a - Math.PI * 2);
      to.head = 1;
    }
  }
  if (l.point) {
    // Straight arm from the shoulder to the thing he is showing.
    const sh = joints(l.facing).shoulder;
    to.armA = to.foreA = Math.atan2((l.point.x - sh.x) * l.facing, l.point.y - sh.y);
    if (!l.prop) (to.armB = STAND.armB), (to.foreB = STAND.foreB);
    to.head = 1;
  }
  const k = l.still ? 1 : 1 - Math.exp(-dt * (WALKING.includes(l.state) ? 22 : 13));
  arm += ((l.prop === 'blind' && !NO_PROP.includes(l.state) ? 23 : ARM) - arm) * k;
  let moving = 0;
  for (const key of Object.keys(pose) as (keyof Pose)[]) {
    const d = to[key] - pose[key];
    pose[key] += d * k;
    moving = Math.max(moving, Math.abs(d));
  }
  // Standing he only breathes, and that is never quite still: 8 pictures a second do. At 60 he took a third of a core all day.
  return !l.still && (moving > (l.state === 'idle' || l.state === 'asleep' ? 0.25 : 0.02) || fidget !== null || l.point !== null || worn !== null);
}

const from = (o: P, len: number, a: number, f: number): P => ({ x: o.x + Math.sin(a) * len * f, y: o.y + Math.cos(a) * len });

function joints(f: 1 | -1) {
  const hip = { x: HIP.x, y: HIP.y + pose.drop };
  const up = hip.y - pose.drop - SHOULDER_Y;
  const shoulder = { x: hip.x + Math.sin(pose.lean) * up * f, y: hip.y - Math.cos(pose.lean) * up };
  const head = { x: shoulder.x + (pose.head * 0.6 + Math.sin(pose.lean) * 14) * f, y: shoulder.y - HEAD_R - 5 + Math.max(0, pose.head) * 0.6 };
  const elbowA = from(shoulder, arm, pose.armA, f);
  const elbowB = from(shoulder, arm, pose.armB, f);
  const kneeA = from(hip, LEG, pose.thighA, f);
  const kneeB = from(hip, LEG, pose.thighB, f);
  return {
    hip, shoulder, head, elbowA, elbowB, kneeA, kneeB,
    handA: from(elbowA, arm, pose.foreA, f),
    handB: from(elbowB, arm, pose.foreB, f),
    footA: from(kneeA, LEG, pose.shinA, f),
    footB: from(kneeB, LEG, pose.shinB, f),
  };
}

export function draw(c: CanvasRenderingContext2D, l: Look, t: number) {
  const f = l.facing;
  const j = joints(f);
  c.save();
  c.lineCap = c.lineJoin = 'round';

  if (l.state !== 'held' && l.state !== 'falling') {
    c.fillStyle = 'rgba(0,0,0,0.13)';
    c.beginPath();
    c.ellipse(HIP.x + (l.state === 'crawling' ? 12 * f : 0), GROUND + 1.5, l.state === 'crawling' ? 34 : 19, 3, 0, 0, Math.PI * 2);
    c.fill();
  }

  const toe = (p: P): P => ({ x: p.x + 5 * f, y: p.y });
  const limbs: P[][] = [
    [j.shoulder, j.elbowB, j.handB],
    [j.hip, j.kneeB, j.footB, toe(j.footB)],
    [j.hip, j.kneeA, j.footA, toe(j.footA)],
    [{ x: j.head.x, y: j.head.y + HEAD_R - 2 }, j.shoulder, j.hip],
    [j.shoulder, j.elbowA, j.handA],
  ];
  const lines = (color: string, w: number) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    for (const pts of limbs) {
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke();
    }
  };
  const circle = (p: P, r: number) => (c.beginPath(), c.arc(p.x, p.y, r, 0, Math.PI * 2));

  props(c, l, j, t, true);
  // A pale edge around every line keeps him readable on dark wallpapers too.
  circle(j.head, HEAD_R + 4);
  c.fillStyle = PAPER;
  c.fill();
  lines(PAPER, 9);
  lines(INK, 4.5);
  circle(j.head, HEAD_R);
  c.fillStyle = PAPER;
  c.fill();
  c.strokeStyle = l.state === 'listening' ? ACCENT : INK;
  c.lineWidth = 3.8;
  c.stroke();

  face(c, l, j.head, t);
  props(c, l, j, t);
  extras(c, l, j, t);
  c.restore();
}

function face(c: CanvasRenderingContext2D, l: Look, h: P, t: number) {
  const f = l.facing;
  if (!l.still && t > nextBlink) nextBlink = t + 2.5 + Math.random() * 3;
  const shut = l.state === 'asleep' || (!l.still && nextBlink - t < 0.12);
  const glance = fidget?.kind === 'look' ? Math.sin((t - fidget.from) * 3.5) * 3 : 0;
  const ex = h.x + 3 * f + glance;
  const ey = h.y - 1.5 + (l.state === 'thinking' ? -1.5 : 0);
  c.strokeStyle = c.fillStyle = INK;
  c.lineWidth = 1.8;
  for (const dx of [-4, 4]) {
    c.beginPath();
    if (shut) c.moveTo(ex + dx - 2, ey), c.lineTo(ex + dx + 2, ey), c.stroke();
    else c.ellipse(ex + dx, ey, 1.6, 2.3, 0, 0, Math.PI * 2), c.fill();
    if (l.state === 'sulking') c.beginPath(), c.moveTo(ex + dx - 2.5, ey - 5 + Math.sign(dx) * -1), c.lineTo(ex + dx + 2.5, ey - 5 + Math.sign(dx)), c.stroke();
  }
  const m = { x: h.x + 3 * f, y: h.y + 6 };
  c.beginPath();
  if (l.state === 'held' || l.state === 'falling') c.ellipse(m.x, m.y + 1, 2.6, 3.4, 0, 0, Math.PI * 2), c.fill();
  else if (l.mouth > 0.05) c.ellipse(m.x, m.y, 2.8, 1 + l.mouth * 3, 0, 0, Math.PI * 2), c.fill();
  else if (l.state === 'sulking') c.arc(m.x, m.y + 3, 3.5, Math.PI * 1.2, Math.PI * 1.8), c.stroke();
  else if (l.state === 'thinking' || l.state === 'asleep') c.moveTo(m.x - 2, m.y), c.lineTo(m.x + 2, m.y), c.stroke();
  else c.arc(m.x, m.y - 3, 4, Math.PI * 0.2, Math.PI * 0.8), c.stroke();
}

function extras(c: CanvasRenderingContext2D, l: Look, j: ReturnType<typeof joints>, t: number) {
  const f = l.facing;
  const time = l.still ? 0 : t;
  if (l.point) {
    // A soft pulse at the fingertip: "this one".
    const p = l.still ? 0.5 : (t * 1.3) % 1;
    c.strokeStyle = ACCENT;
    c.lineWidth = 2.5;
    c.globalAlpha = 1 - p;
    c.beginPath();
    c.arc(j.handA.x, j.handA.y, 4 + p * 9, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = ACCENT;
    c.beginPath();
    c.arc(j.handA.x, j.handA.y, 3.4, 0, Math.PI * 2);
    c.fill();
  }
  if (l.state === 'listening') {
    c.strokeStyle = ACCENT;
    c.lineWidth = 2.2;
    for (let i = 0; i < 3; i++) {
      c.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(time * 4 - i * 0.7));
      c.beginPath();
      c.arc(j.head.x + 14 * f, j.head.y, 7 + i * 5, f > 0 ? -0.6 : Math.PI - 0.6, f > 0 ? 0.6 : Math.PI + 0.6);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  if (l.state === 'asleep') {
    c.font = '700 12px system-ui';
    c.lineWidth = 3;
    c.strokeStyle = PAPER;
    c.fillStyle = INK;
    for (let i = 0; i < 2; i++) {
      const p = (time * 0.45 + i * 0.5) % 1;
      const at = [j.head.x + (14 + p * 12) * f, j.head.y - 12 - p * 18] as const;
      c.globalAlpha = 1 - p;
      c.strokeText('z', ...at);
      c.fillText('z', ...at);
    }
    c.globalAlpha = 1;
  }
}

/** Is this window point on him? A box, not the thin lines: nobody can click a 4 px arm. */
export const onHim = (x: number, y: number, state: GuyState) => Math.abs(x - HIP.x) <= (state === 'crawling' ? 52 : 24) && y >= GROUND - 100 && y <= GROUND + 4;

// PRACTICE (user: "endless deliveries one after another, the full range of
// possible angles, heights, speeds, defenders"): a seeded random situation in
// the same shape as SITUATIONS[] (deliveries.js), so deliveries / defender /
// main.js play it like a level. Same seed = the same ball (□ again, replays).
// Every ball is reachable: you're put close enough to get to its spot with
// time to spare (RUN_SPEED / REACT below, like the levels' tests).
import { BALL_R } from './ball.js';

const RUN_SPEED = 3.2;     // m/s you can count on over a couple of metres from standing
const REACT = 0.45;        // s to see it and get going
const SPARE = 0.15;        // s spare at the spot, at least
const GOAL_Z = -11;

// small, fast, repeatable random numbers
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// kinds, with how often they come up
const KINDS = [
  ['cross', 4], ['behind', 2], ['rolled', 2], ['drop', 1.2], ['driven', 1.5],
];
const HEIGHT_NAME = (y) => (y < 0.35 ? 'low' : y < 0.75 ? 'knee high' : y < 1.15 ? 'waist high' : y < 1.55 ? 'chest high' : y < 1.95 ? 'head high' : 'high');
const SIDE_NAME = (s) => (s > 0 ? 'right' : 'left');

export function practiceSituation(seed, opts = {}) {
  const r = rng(seed), u = (a, b) => a + (b - a) * r(), pick = (list) => {
    let w = r() * list.reduce((s, k) => s + k[1], 0);
    for (const k of list) if ((w -= k[1]) <= 0) return k[0];
    return list[0][0];
  };
  const kind = pick(KINDS);
  const s = r() < 0.5 ? -1 : 1;
  let start, target, T, ground = false, desc, back = false;
  if (kind === 'cross') {
    target = { x: u(-2.6, 2.6), y: u(0.35, 2.2), z: u(-8.5, -2.5) };
    start = { x: s * u(12, 16), y: 0.3, z: u(-10, -2) };
    T = Math.max(1.15, Math.min(2.1, Math.hypot(target.x - start.x, target.z - start.z) / u(8, 12.5)));
    desc = `${HEIGHT_NAME(target.y)} cross from the ${SIDE_NAME(s)}`;
  } else if (kind === 'driven') {
    target = { x: u(-2, 2), y: u(0.25, 1.3), z: u(-8, -4) };
    start = { x: s * u(11, 14), y: 0.2, z: u(-10.3, -8) };
    T = u(1.1, 1.4);
    desc = `driven ${HEIGHT_NAME(target.y)} across from the ${SIDE_NAME(s)}`;
  } else if (kind === 'behind') {
    target = { x: u(-2, 2), y: u(0.5, 1.7), z: u(-7, 0) };
    start = { x: u(-9, 9), y: 0.3, z: u(9, 15) };
    T = u(1.6, 2.1);
    back = r() < 0.3;   // (sometimes with your back to goal: overhead kicks)
    desc = `lofted in from behind, ${HEIGHT_NAME(target.y)}${back ? ' - back to goal' : ''}`;
  } else if (kind === 'rolled') {
    ground = true;
    target = { x: u(-2.2, 2.2), y: BALL_R, z: u(-7.5, 4) };
    start = r() < 0.7 ? { x: s * u(6, 9), y: BALL_R, z: target.z + u(-3, 3) } : { x: u(-3, 3), y: BALL_R, z: target.z + u(6, 8) };
    T = u(1.5, 2.1);
    desc = start.z > target.z + 4 ? 'rolled in from behind' : `rolled across from the ${SIDE_NAME(Math.sign(start.x))}`;
  } else {   // drop: headed / chipped down to bounce in front of you
    target = { x: u(-1.8, 1.8), y: BALL_R, z: u(-5, 1.5) };
    start = { x: target.x + u(-1.5, 1.5), y: u(2.6, 3.6), z: target.z - u(3, 4) };
    T = u(1.2, 1.45);
    desc = 'dropped in to bounce - half-volley it';
  }
  // where you start: close enough to get to the spot in time, never between the
  // spot and the goal (facing the goal you'd run away from it)
  const reach = Math.max(0.8, (T - REACT - SPARE) * RUN_SPEED);
  const d = u(0.8, Math.min(3.2, reach));
  const ang = u(-1.25, 1.25) + (r() < 0.5 ? 0 : Math.PI * 0.15 * s);
  let player = { x: target.x + Math.sin(ang) * d, z: target.z + Math.cos(ang) * d };
  player.x = Math.max(-7, Math.min(7, player.x)); player.z = Math.max(GOAL_Z + 1.5, Math.min(6, player.z));
  if (back) player.yaw = Math.PI;

  // a defender, now and then (opts.defender: chance, 0-1)
  let defender = null;
  if (r() < (opts.defender ?? 0.35)) {
    const toGoal = norm(0 - target.x, GOAL_Z - target.z);
    if (!ground && target.y > 1.5 && kind !== 'behind') {
      // attacking a high cross from the far side, like Marked
      const fl = norm(target.x - start.x, target.z - start.z), to = { x: target.x + fl.x * 0.6, z: target.z + fl.z * 0.6 };
      defender = { mode: 'jump', at: { x: to.x + fl.x * 2.2 + toGoal.x * 0.8, z: to.z + fl.z * 2.2 + toGoal.z * 0.8 }, to, go: 0.2, gap: 1.2, range: 1.2, speed: 3.2, react: 0.3, reach: 0.9 };
      desc += ', a defender attacking it';
    } else if (ground && r() < 0.5) {
      const g = u(3.5, 5);
      defender = { mode: 'press', at: { x: target.x + toGoal.x * g, z: target.z + toGoal.z * g }, go: u(0.3, 0.8), gap: 1.4, speed: u(3.2, 4), acc: 7, react: 0.3, reach: 1.0 };
      desc += ', a defender closing you down';
    } else {
      const g = u(3, 4.5);
      defender = { mode: 'block', at: { x: target.x + toGoal.x * g, z: target.z + toGoal.z * g }, gap: g, range: 1.8, speed: 3, react: 0.3, reach: 0.9, slides: r() < 0.5 };
      desc += ', a defender to beat';
    }
  }
  // (window 99: a go never runs out - play it out as long as you like, ○ for the next)
  const sit = { name: 'Practice', practice: true, desc, kind, player, start, target, T, seed, window: 99 };
  if (ground) sit.ground = true;
  if (defender) sit.defender = defender;
  return sit;
}

function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

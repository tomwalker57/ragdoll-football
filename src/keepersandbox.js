// KEEPER SANDBOX (only on the dev server for now - user: "so I can test it out
// without Sam getting it"): you're in goal, a striker runs up and shoots, over
// and over. Try the hands (R1 + sticks, L2 / R2 gloves), dives (L1 lean + X),
// leg blocks (L2 / R2) and the star (both).
//
// A catch: L2 + R2 pressed as the ball reaches your hands (between / at both gloves,
// or gathered at the chest) - within a window that shrinks with the shot's pace - or
// one trigger with the ball right in that palm (half the window). A squeeze pulls the
// arms in; letting go quickly throws them out (a punch: the ball comes off livelier).
// It's only CAUGHT once he's landed and settled with the trigger(s) still held (let go
// mid-dive = spilled). Then it's held to your chest until the next go (once CAUGHT! letting go of the triggers no longer drops it).
import { launchVelocity } from './deliveries.js';
import { handPoints } from './keeperplayer.js';
import { BALL_R, BALL_DRAG } from './ball.js';
import { WINGER_WINDUP } from './scramble.js';

export const KINDS = ['Mixed', 'Low', 'Mid height', 'High', 'At you', 'Penalty', 'Close range', 'Swerve', 'Header', 'Volley'];
// crosses (user: "more interesting shots like crosses and headers… read volleys and headers"): a
// winger crosses it in, an attacker meets it - head (HEADER) or volley (VOLLEY) - and it's a shot
// from there. at: where he meets it (x across, d m out from the goal line, y up), T1 s in the air,
// speed of the finish (× difficulty CROSS_DIFF), where in the goal (y). Crossed from `from`
// (x out wide, m out). Come for it yourself: touch the cross first and there's no finish.
export const CROSS = {
  Header: { x: [-2.6, 2.6], d: [5, 11], y: [1.75, 2.35], T1: [1.1, 1.6], speed: [10, 15], ty: [0.15, 1.7] },
  Volley: { x: [-3.2, 3.2], d: [7, 14], y: [0.45, 1.0], T1: [1.0, 1.5], speed: [17, 24], ty: [0.15, 2.2] },
};
const CROSS_FROM = { x: [13, 19], d: [1, 15] }, CROSS_DIFF = [0.85, 1, 1.12];
const CROSS_MEET = 0.9;   // m: the attacker only gets it if it's still this near where he meets it
// shot speeds (m/s) by difficulty: easy / medium / hard
const SPEEDS = [[12, 16], [16, 21], [20, 26]];
// a catch = pressing the trigger(s) as the ball reaches your hands: the window (± s of
// game time) is CATCH_W_K / pace (m/s), at most CATCH_W_MAX, × CATCH_DIFF by difficulty
// (36 km/h ±0.14 s, 72 km/h ±0.07, 100 km/h ±0.05 on medium); one hand × ONE_HAND_K
const CATCH_W_K = 1.4, CATCH_W_MAX = 0.2, CATCH_DIFF = [1.3, 1, 0.75], ONE_HAND_K = 0.5;
const PRESS_AT = 0.5;               // trigger amount that counts as the press
const CATCH_R = 0.22;               // m from the ball's centre to the line between the gloves...
const CATCH_SPAN = 0.85;            // ...with the gloves at most this far apart
const TWO_R = 0.3;                  // m: or within this of both gloves
const CHEST_R = 0.38, CHEST_GLOVES = 0.5;   // m: or at the chest with both gloves round it
const ONE_R = 0.24;                 // m from a glove's centre: right in the palm (touching = glove 0.075 + ball 0.11; a fast ball moves ~0.2 m a step)
const ONE_LAT = 0.11;              // m: ...with the glove at most this far off the ball's line of flight
const KEEP_NEAR = 0.9;              // m: a late grab (inside the window) still counts while the ball is this near a glove (0.5: at 90 km/h it had bounced past that 0.03 s after)
const READY_TIME = 1.0;             // s on your line before the striker starts his run
const RESULT_WAIT = 1.6;            // s after the result before the next shot
const PARRY_E = 0.35;               // how much of its pace into the glove comes back off it
const PUNCH_E = 0.7;                // ...off a glove being thrown out (a punch: released squeeze)
const DANGER_AT = 0.8;             // s after a parry it's judged (away from danger or not)...
const DANGER_LOOK = 0.5;            // ...from where it'll be this much later
const ROLL_OUT = 7;                // m/s a caught ball is rolled out at
// (user: "to count as a catch you should also have to hold on to it all the way through
// the dive as you hit the ground"): a grabbed ball only becomes CAUGHT! once he's down
// and settled - not airborne, his centre of mass slower than SECURE_SPEED for
// SECURE_STILL s (after at least SECURE_MIN held, at most SECURE_MAX) - with the
// trigger(s) that caught it still squeezed past HOLD_AT; easing off before that spills it
const SECURE_MIN = 0.25, SECURE_STILL = 0.2, SECURE_SPEED = 1.2, SECURE_MAX = 3, HOLD_AT = 0.35;
const HOLD_FWD = 0.1;   // m the held ball sits in front of the gloves (palms out, the W)
const SPILL_OUT = 2.2, SPILL_UP = 1.2;   // m/s a spilled ball comes out of his hands (forward, up) on top of his own speed
export const KEEPER_SPOT = 0.6;     // m in front of the goal line he starts

// (user: "a measure of how close to the top and bottom corners that shot is so we can
// use that in future to grade difficulty"): where a shot crosses the goal line (x
// across, y up), as seen from the keeper. `corner` = metres from the ball's centre to
// the nearest corner it could be in (post / bar / grass), `score` 1 = right in the
// corner .. 0 = dead centre of the goal (by distance from the corner, over the centre's);
// `post` / `edge` = metres in from the post / up from the grass or down from the bar.
// null if it's off target.
export function shotPlacement(x, y, G) {
  if (Math.abs(x) > G.halfW || y > G.h || y < 0) return null;
  const fromPost = Math.max(0, G.halfW - BALL_R - Math.abs(x));
  const top = y > G.h / 2, fromEdge = Math.max(0, top ? G.h - BALL_R - y : y - BALL_R);
  const corner = Math.hypot(fromPost, fromEdge);
  const centre = Math.hypot(G.halfW - BALL_R, G.h / 2 - BALL_R);
  // (the keeper faces +z: x < 0 is his right)
  return { x, y, corner, post: fromPost, edge: fromEdge, score: Math.max(0, Math.min(1, 1 - corner / centre)),
    which: `${top ? 'top' : 'bottom'} ${x < 0 ? 'right' : 'left'}` };
}
// where a ball from p with velocity v crosses the goal plane (gravity + the ball's air
// drag, as Rapier steps it), or null if it doesn't get there. fx = the swerve (curve /
// knuckle, shotForce) as KeeperSandbox.step applies it.
export function goalCrossing(p, v, G, step = 1 / 120, fx = null) {
  let x = p.x, y = p.y, z = p.z, vx = v.x, vy = v.y, vz = v.z;
  for (let i = 0; i < 1200 && z > G.z; i++) {
    if (fx && i > 0) { const a = fx(i * step, vx, vz); vx += a.x * step; vy += a.y * step; vz += a.z * step; }
    vy -= 9.81 * step; const k = 1 / (1 + step * BALL_DRAG); vx *= k; vy *= k; vz *= k;
    const nz = z + vz * step;
    if (nz <= G.z) { const f = (z - G.z) / (z - nz || 1); return { x: x + vx * step * f, y: y + vy * step * f, t: (i + f) * step }; }
    x += vx * step; y += vy * step; z = nz;
    if (y < BALL_R) { y = BALL_R; vy = Math.abs(vy) * 0.65; }   // (a bounce on the way)
  }
  return null;
}

// (user: "a difficulty rating for all shots based on the speed, closeness and top
// cornerness… frame this around xG… whatever the keeper measure for xG is"): post-shot
// xG (PSxG), the chance a shot ON TARGET goes in, from where it crosses the line (`cr`,
// goalCrossing: x, y, t = seconds to get there). How far a keeper standing in the middle
// (XG_FROM) has to get beyond his own reach (XG_REACH; going up counts XG_UP ×: a top
// corner is the hardest place to get to), over the time he has after reacting
// (XG_REACT): the speed he'd need. ~XG_MID m/s = a coin flip; XG_MIN..XG_MAX.
// Straight at him ~0.05, a 72 km/h shot from 16 m into the bottom corner ~0.5, top corner ~0.85.
// The keeper's measure is goals prevented = PSxG faced − goals let in.
const XG_FROM = { x: 0, y: 1.0 }, XG_REACH = 0.7, XG_UP = 1.3, XG_REACT = 0.25, XG_MID = 3.4, XG_SPREAD = 0.8, XG_MIN = 0.03, XG_MAX = 0.97;
export function shotXg(cr, G) {
  if (!cr || Math.abs(cr.x) > G.halfW || cr.y > G.h || cr.y < 0) return 0;
  const dy = cr.y - XG_FROM.y, reach = Math.max(0, Math.hypot(cr.x - XG_FROM.x, dy > 0 ? dy * XG_UP : dy) - XG_REACH);
  const need = reach / Math.max(0.05, cr.t - XG_REACT);
  return XG_MIN + (XG_MAX - XG_MIN) / (1 + Math.exp(-(need - XG_MID) / XG_SPREAD));
}

// (user: "the xg for the goalkeeper should be based on Expected Goals on Target (xGOT)
// because that rates how hard the save is") - shotXg above IS that: it only looks at
// where a shot on target crosses the line and how long it takes to get there. Named so:
export const shotXgot = shotXg;

// ---- swerve (user: "add some curve or knuckle to the flight of the ball") ----
// curve = m/s² sideways to its flight (+ = towards +x for a shot going -z), steady; knuckle = a few wobbles side to side
// and up / down (m/s², rad/s, phase). Applied each step until it's touched.
export function shotForce(curve = 0, knuckle = null) {
  if (!curve && !knuckle) return null;
  return (t, vx, vz) => {
    const h = Math.hypot(vx, vz) || 1, px = -vz / h, pz = vx / h;   // (perpendicular, flat)
    let side = curve, up = 0;
    for (const k of knuckle ?? []) { const s = Math.sin(k.w * t + k.ph); side += k.ax * s; up += k.ay * Math.cos(k.w * 0.8 * t + k.ph); }
    return { x: px * side, y: up, z: pz * side };
  };
}

// ---- keeper levels: a shot of a given difficulty, somewhere new each go ----
// (user: "a few different shots in each level on a random cycle so you can't just get
// used to where it's going... where the striker is and the speed, but it can go anywhere
// in the goal that leads to a similar xGOT... or even the power and position could vary
// a little"). cfg (deliveries.js SITUATIONS[].keeper): d / ang (m out, rad off centre;
// ang ±: either side), speed (m/s), y (where in the goal it may go, m up), xgot band,
// curve (m/s², either way), knuckle (wobble m/s²). Difficulty: × speed, + band.
const LEVEL_SPEED = [0.88, 1, 1.08], LEVEL_BAND = [-0.08, 0, 0.06];
const AIM_FIX = 4;   // passes correcting the aim for the swerve
export function planShot(cfg, r, G, diff = 1) {
  const band = cfg.xgot.map((v) => Math.max(0.03, Math.min(0.95, v + LEVEL_BAND[diff])));
  const mid = (band[0] + band[1]) / 2;
  let best = null;
  for (let tries = 0; tries < 120; tries++) {
    const d = rnd(r, ...cfg.d), side = cfg.ang[0] < 0 ? 1 : r() < 0.5 ? -1 : 1;
    const ang = side * rnd(r, ...cfg.ang);
    const spot = { x: Math.sin(ang) * d, z: G.z + Math.cos(ang) * d };
    const v = rnd(r, ...cfg.speed) * LEVEL_SPEED[diff];
    const [ylo, yhi] = cfg.y ?? [0.15, G.h - 0.22];
    const target = { x: rnd(r, -1, 1) * (G.halfW - 0.25), y: rnd(r, ylo, yhi), z: G.z };
    const curve = cfg.curve ? (r() < 0.5 ? -1 : 1) * rnd(r, ...cfg.curve) : 0;
    const knuckle = cfg.knuckle ? [0, 1].map(() => ({ ax: rnd(r, 0.6, 1) * cfg.knuckle * (r() < 0.5 ? -1 : 1), ay: rnd(r, 0.3, 0.6) * cfg.knuckle, w: rnd(r, 5, 8), ph: rnd(r, 0, 6.28) })) : null;
    const fx = shotForce(curve, knuckle);
    const p0 = { x: spot.x, y: BALL_R, z: spot.z };
    const T = Math.hypot(target.x - p0.x, target.z - p0.z) / v;
    // aim off so the swerve brings it back onto the target
    const aim = { ...target };
    let v0, cr;
    for (let k = 0; k <= AIM_FIX; k++) {
      v0 = launchVelocity({ x: aim.x - p0.x, y: aim.y - p0.y, z: aim.z - p0.z }, T);
      cr = goalCrossing(p0, v0, G, 1 / 120, fx);
      if (!cr || !fx) break;
      aim.x += target.x - cr.x; aim.y += target.y - cr.y;
    }
    if (!cr) continue;
    const xg = shotXg(cr, G);
    if (xg <= 0) continue;
    const shot = { spot, target, T, speed: v, v0, curve, knuckle, xg, cr };
    if (xg >= band[0] && xg <= band[1]) return shot;
    if (!best || Math.abs(xg - mid) < Math.abs(best.xg - mid)) best = shot;
  }
  return best;
}

// a cross + finish (CROSS-shaped cfg: x, d, y, T1, speed, ty; optional from { x, d } and,
// for a level, xgot band and side ±1 = the cross only from that wing): tries until the finish's
// xGOT is in the band (difficulty: speed × CROSS_DIFF, band + LEVEL_BAND), else the nearest
export function planCross(c, r, G, diff = 1, banded = false) {
  const band = c.xgot ? c.xgot.map((v) => Math.max(0.03, Math.min(0.95, v + (banded ? LEVEL_BAND[diff] : 0)))) : null;
  const fromR = c.from ?? CROSS_FROM;
  let best = null;
  for (let tries = 0; tries < (band ? 150 : 1); tries++) {
    const side = c.side ?? (r() < 0.5 ? -1 : 1);
    const at = { x: rnd(r, ...c.x), y: rnd(r, ...c.y), z: G.z + rnd(r, ...c.d) };
    const from = { x: side * rnd(r, ...fromR.x), z: G.z + rnd(r, ...fromR.d) };
    const T1 = rnd(r, ...c.T1);
    const target = { x: rnd(r, -1, 1) * (G.halfW - 0.3), y: rnd(r, ...c.ty), z: G.z };
    const speed = rnd(r, ...c.speed) * CROSS_DIFF[diff];
    const T2 = Math.hypot(target.x - at.x, target.y - at.y, target.z - at.z) / speed;
    const v1 = launchVelocity({ x: at.x - from.x, y: at.y - BALL_R, z: at.z - from.z }, T1);
    const v2 = launchVelocity({ x: target.x - at.x, y: target.y - at.y, z: target.z - at.z }, T2);
    const cr = goalCrossing(at, v2, G), xg = shotXg(cr, G);
    const p = { from, at, T1, target, speed, T2, v1, v2, cr, xg };
    if (!band) return p;
    if (xg > 0 && xg >= band[0] && xg <= band[1]) return p;
    const mid = (band[0] + band[1]) / 2;
    if (xg > 0 && (!best || Math.abs(xg - mid) < Math.abs(best.xg - mid))) best = p;
  }
  return best;
}
// a planned cross from the other wing to the other side (xGOT the same)
function mirrorCross(p) {
  const fx = (o) => o && { ...o, x: -o.x };
  return { ...p, from: fx(p.from), at: fx(p.at), target: fx(p.target), v1: fx(p.v1), v2: fx(p.v2), cr: fx(p.cr) };
}

// the same shot from the other side, to the other side (left <-> right)
function mirrorShot(p) {
  const fx = (o) => o && { ...o, x: -o.x };
  return { ...p, spot: fx(p.spot), target: fx(p.target), v0: fx(p.v0), cr: fx(p.cr), curve: -(p.curve ?? 0),
    knuckle: p.knuckle?.map((k) => ({ ...k, ax: -k.ax })) ?? null };
}

const rnd = (r, a, b) => a + (b - a) * r();
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class KeeperSandbox {
  // ctx: { world, ball, player, controller, wingers, goal: { z, halfW, h }, toast(t, s), sound }
  constructor(ctx) {
    Object.assign(this, ctx);
    this.kind = 0; this.n = 0; this.base = 1;
    this.tally = { shots: 0, saves: 0, catches: 0, goals: 0, safe: 0 };
    this.s = null;
  }

  // a new shot (n = which one: the same n is the same shot)
  setup(n = this.n) {
    // (the last one's result is final now: main.js keeper records)
    if (this.s?.launched && !this.s.recDone) this.onFinal?.(this.s);
    // a shot you've had before (□ same shot / ← back): you know where it's going - no records
    const key = `${this.base}:${n}:${this.kind}:${this.level ? 'L' : 'P'}`;
    const repeat = (this.seen ??= new Set()).has(key);
    this.seen.add(key);
    this.setupShot(n);
    if (this.s) this.s.repeat = repeat;
  }
  setupShot(n) {
    this.n = n;
    this.attacker(null);
    this.release();
    this.onShot?.();   // (main.js: back on your line, facing out)
    // shots off (D-pad ↓, user: "literally just practice diving and movement"): no
    // shot, the ball and the striker wait out on the pitch
    if (this.noShots) {
      this.s = null;
      this.ball.place(0, BALL_R, this.goal.z + 22);
      const w = this.wingers.men[0];
      w.home = { x: 0, z: this.goal.z + 24, number: 9 };
      w.x = w.home.x; w.z = w.home.z; w.kick = -1;
      return;
    }
    const r = rng(this.base * 7919 + n * 104729 + this.kind * 31), G = this.goal;
    // a keeper level / the warm-up: a planned shot (planShot), shot = a fixed one
    if (this.level?.cross) { this.setupCross(this.level.cross, r, this.level); return; }
    if (this.level) {
      let p = this.level.shot ?? planShot(this.level, r, G, this.difficulty ?? 1);
      // (user: "which side … doesn't seem to be random, almost always one side"): the planner
      // is 50/50, but never the same side of the goal three times running - mirrored, the
      // shot is just as hard (xGOT is symmetric)
      if (!this.level.shot && p.cr) {
        const side = Math.sign(p.cr.x) || 1, h = (this.sides ??= []);
        if (h.length >= 2 && h.at(-1) === side && h.at(-2) === side) p = mirrorShot(p);
        h.push(Math.sign(p.cr.x) || 1); if (h.length > 4) h.shift();
      }
      this.s = { kind: this.level.kind ?? 'shot', spot: p.spot, target: p.target, T: p.T, speed: p.speed, v0: p.v0, curve: p.curve ?? 0, knuckle: p.knuckle ?? null,
        fx: shotForce(p.curve, p.knuckle), t: -(this.level.ready ?? READY_TIME), launched: false, result: '', resultT: 0, touched: false, caught: false, held: 0 };
      this.ball.place(p.spot.x, BALL_R, p.spot.z);
      const w = this.wingers.men[0];
      w.home = { x: p.spot.x, z: p.spot.z + 1.8, number: 9 };
      w.x = w.home.x; w.z = w.home.z; w.kick = -1;
      return;
    }
    let kind = KINDS[this.kind];
    if (kind === 'Mixed') kind = KINDS[1 + Math.floor(r() * (KINDS.length - 1))];
    if (CROSS[kind]) { this.setupCross(kind, r); return; }
    if (kind === 'Swerve') {   // a curler or a knuckleball, anywhere
      const knuckle = r() < 0.4, [lo, hi] = SPEEDS[this.difficulty ?? 0];
      const p = planShot({ d: [15, 24], ang: [-0.5, 0.5], speed: [lo + 2, hi + 3], xgot: [0.05, 0.95], curve: knuckle ? null : [2.5, 5], knuckle: knuckle ? 7 : null }, r, G, 1);
      this.s = { kind: knuckle ? 'Knuckleball' : 'Curler', spot: p.spot, target: p.target, T: p.T, speed: p.speed, v0: p.v0, fx: shotForce(p.curve, p.knuckle), curve: p.curve,
        t: -READY_TIME, launched: false, result: '', resultT: 0, touched: false, caught: false, held: 0 };
      this.ball.place(p.spot.x, BALL_R, p.spot.z);
      const w = this.wingers.men[0];
      w.home = { x: p.spot.x, z: p.spot.z + 1.8, number: 9 }; w.x = w.home.x; w.z = w.home.z; w.kick = -1;
      return;
    }
    const pen = kind === 'Penalty', close = kind === 'Close range';
    const d = pen ? 11 : close ? rnd(r, 6, 8.5) : rnd(r, 12, 20);
    const ang = pen ? 0 : rnd(r, -0.6, 0.6);
    const spot = { x: Math.sin(ang) * d, z: G.z + Math.cos(ang) * d };
    // where in the goal it's going
    const kp = this.player.pelvisPos;
    let tx = rnd(r, -1, 1) * (G.halfW - 0.4), ty;
    if (kind === 'Low') ty = rnd(r, 0.12, 0.3);
    else if (kind === 'Mid height') ty = rnd(r, 0.7, 1.4);
    else if (kind === 'High') ty = rnd(r, 1.7, G.h - 0.25);
    else if (kind === 'At you') { tx = kp.x + rnd(r, -0.5, 0.5); ty = rnd(r, 0.3, 1.6); }
    else ty = rnd(r, 0.12, G.h - 0.3);
    const [lo, hi] = SPEEDS[this.difficulty ?? 0];
    const v = rnd(r, lo, hi) * (close ? 0.85 : 1);
    const target = { x: tx, y: ty, z: G.z };
    const dist = Math.hypot(target.x - spot.x, target.z - spot.z);
    this.s = { kind, spot, target, T: dist / v, speed: v, t: -READY_TIME, launched: false, result: '', resultT: 0, touched: false, caught: false, held: 0 };
    this.release();
    this.ball.place(spot.x, BALL_R, spot.z);
    // the striker: stands behind the ball, runs up and hits it
    const w = this.wingers.men[0];
    w.home = { x: spot.x, z: spot.z + 1.8, number: 9 };
    w.x = w.home.x; w.z = w.home.z; w.kick = -1;
  }

  // the attacker who meets crosses (Wingers man 1): act = his move, null = hidden
  attacker(act) {
    const w = this.wingers.men[1];
    if (!w) return;
    w.act = act;
    for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = !!act && this.wingers.on;
  }
  // a cross, headed / volleyed at goal (CROSS; a level: its cfg, planned into its xGOT band)
  setupCross(kind, r, level = null) {
    let p = planCross(level ?? CROSS[kind], r, this.goal, this.difficulty ?? 1, !!level);
    // (levels: never the same side of the goal three times running - as the shots)
    if (level && level.side == null) {
      const side = Math.sign(p.cr?.x ?? p.target.x) || 1, h = (this.sides ??= []);
      if (h.length >= 2 && h.at(-1) === side && h.at(-2) === side) p = mirrorCross(p);
      h.push(Math.sign(p.cr?.x ?? p.target.x) || 1); if (h.length > 4) h.shift();
    }
    const { from, at, T1, target, speed, v1, v2 } = p;
    this.s = { kind, spot: from, target, T: T1 + p.T2, speed, v0: v1, cross: { at, T1, v2, met: false },
      t: -(level?.ready ?? READY_TIME), launched: false, result: '', resultT: 0, touched: false, caught: false, held: 0 };
    this.ball.place(from.x, BALL_R, from.z);
    // the crosser stands back from the ball along his cross; the attacker waits for it
    const w = this.wingers.men[0], dl = Math.hypot(at.x - from.x, at.z - from.z) || 1;
    w.home = { x: from.x - (at.x - from.x) / dl * 1.8, z: from.z - (at.z - from.z) / dl * 1.8, number: 7 };
    w.x = w.home.x; w.z = w.home.z; w.kick = -1;
    this.attacker({ kind: kind === 'Header' ? 'header' : 'volley', at, aim: target, T: T1, t: this.s.t });
  }

  // a ball held to your chest goes back to being a ball
  release(throwIt = false, spill = false) {
    if (!this.holding) return;
    this.holding = false; this.controller.holding = false;
    this.ball.collider.setCollisionGroups(this.ballGroups);
    const h = this.controller.heading;
    if (throwIt) this.ball.body.setLinvel({ x: -Math.sin(h) * ROLL_OUT, y: 1.5, z: -Math.cos(h) * ROLL_OUT }, true);
    else if (spill) {
      // out of his hands, away from his chest (the chest faces up / along the grass in a dive)
      const tq = this.player.parts.torso.body.rotation(), pv = this.player.parts.pelvis.body.linvel();
      const x = tq.x, y = tq.y, z = tq.z, w = tq.w;   // chest forward = the torso's -Z
      const fx = -(2 * (x * z + w * y)), fy = -(2 * (y * z - w * x)), fz = -(1 - 2 * (x * x + y * y));
      this.ball.body.setLinvel({ x: pv.x + fx * SPILL_OUT, y: Math.max(0, pv.y) + fy * SPILL_OUT + SPILL_UP, z: pv.z + fz * SPILL_OUT }, true);
    }
  }

  // every physics step, after world.step
  step(dt) {
    const s = this.s;
    if (!s) return;
    s.t += dt;
    const w = this.wingers.men[0];
    // run-up, then the shot
    if (!s.launched && s.t >= -WINGER_WINDUP && w.kick < 0 && !s.ranUp) { this.wingers.runUp(0, s.spot, s.cross ? s.cross.at : s.target); s.ranUp = true; }
    const att = this.wingers.men[1];
    if (s.cross && att?.act) att.act.t = s.t;
    if (!s.launched && s.t < 0) this.ball.place(s.spot.x, BALL_R, s.spot.z);
    if (!s.launched && s.t >= 0) {
      s.launched = true; this.tally.shots++;
      const p0 = { x: s.spot.x, y: BALL_R, z: s.spot.z };
      const v0 = s.v0 ?? launchVelocity({ x: s.target.x - p0.x, y: s.target.y - p0.y, z: s.target.z - p0.z }, s.T);
      this.ball.place(p0.x, p0.y, p0.z, v0);
      // (looks: a curler spins about the upright, a knuckleball barely turns)
      if (s.fx) this.ball.body.setAngvel({ x: 0, y: s.knuckle ? 0.6 : Math.sign(s.curve || 1) * 25, z: 0 }, true);
      this.sound?.kick?.(s.speed);
      if (!s.cross) this.rateShot(p0, v0);   // (a cross: once it's been met)
    }
    if (!s.launched) return;
    let b = this.ball.pos, bv = this.ball.vel;
    // a cross reaching the attacker: headed / volleyed at goal - unless you got there first
    const cx = s.cross;
    if (cx && !cx.met && s.t >= cx.T1) {
      cx.met = true;
      if (!s.touched && !this.holding && Math.hypot(b.x - cx.at.x, b.y - cx.at.y, b.z - cx.at.z) < CROSS_MEET) {
        this.ball.place(b.x, b.y, b.z, cx.v2);
        this.rateShot({ x: b.x, y: b.y, z: b.z }, cx.v2);
        s.prevV = { ...cx.v2 };
        b = this.ball.pos; bv = this.ball.vel;
      } else cx.claimed = true;
    }
    // the swerve, until anything touches it (a sudden change of velocity = it hit something)
    if (s.fx && !s.swerveOff) {
      const pv = s.prevV;
      if (s.touched || s.parried || this.holding || b.z < this.goal.z || (pv && Math.hypot(bv.x - pv.x, bv.y - pv.y, bv.z - pv.z) > 3)) s.swerveOff = true;
      else {
        const a = s.fx(s.t, bv.x, bv.z);
        this.ball.body.setLinvel({ x: bv.x + a.x * dt, y: bv.y + a.y * dt, z: bv.z + a.z * dt }, true);
        bv = this.ball.vel;
      }
    }

    // off a glove: a braced hand. The light glove alone was just pushed back and the
    // ball carried on into the net, so the ball's incoming velocity (last step's) is
    // bounced off the glove's surface here: PARRY_E back along the contact, the rest kept.
    if (!s.parried && !this.holding) {
      const gl = this.gloveHit();
      if (gl) {
        // (relative to the glove's own motion: a hand thrown out at it - releasing a
        // squeeze, keeperplayer.js - sends it away along that swing: a punch / parry)
        const u0 = s.prevV ?? bv, c = gl.translation(), body = gl.parent(), bc = body.translation(), lv = body.linvel(), av = body.angvel();
        const rx = c.x - bc.x, ry = c.y - bc.y, rz = c.z - bc.z;
        const gv = { x: lv.x + av.y * rz - av.z * ry, y: lv.y + av.z * rx - av.x * rz, z: lv.z + av.x * ry - av.y * rx };
        const u = { x: u0.x - gv.x, y: u0.y - gv.y, z: u0.z - gv.z };
        let nx = b.x - c.x, ny = b.y - c.y, nz = b.z - c.z; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const vn = u.x * nx + u.y * ny + u.z * nz;
        if (vn < 0) {
          s.parried = true;
          const k = (1 + (this.controller.gloves?.punching ? PUNCH_E : PARRY_E)) * vn;
          this.ball.body.setLinvel({ x: u.x - k * nx + gv.x, y: u.y - k * ny + gv.y, z: u.z - k * nz + gv.z }, true);
          s.gloveV = Math.hypot(gv.x, gv.y, gv.z);
        }
      }
    }

    // touched by you (any part, hands included)?
    if (!s.touched && this.touchesPlayer()) {
      s.touched = true;
      const u = s.prevV ?? bv; s.hitV = Math.hypot(u.x, u.y, u.z); s.hitT = s.t;   // its pace as it reached you
    }

    // a catch (user: "if he's got two hands on the ball and L2 and R2 are pressed at the
    // right time he should catch it. One hand can work too if the hand is in perfect
    // position. The speed of the shot should just affect the timing"): the ball
    // reaching your hands (`arrive`) and the trigger presses must come within a window
    // of each other - CATCH_W_K / pace, so a fast shot leaves a sliver of time
    const g = this.controller.gloves;
    s.press ??= { L: null, R: null };
    for (const leg of ['L', 'R']) {
      const now = g ? g[leg] : 0;
      if (now > PRESS_AT && !((s.prevG ?? {})[leg] > PRESS_AT)) { s.press[leg] = s.t; (s.pressPos ??= {})[leg] = { ...handPoints(this.player)[leg] }; }
      (s.prevG ??= {})[leg] = now;
    }
    // (a save already called - it came off the gloves - can still become a catch inside the window)
    const lastArrive = Math.max(s.arrive2 ?? -9, ...Object.values(s.arrive1 ?? {}).map((v) => v ?? -9));
    if (!this.holding && (!s.result || (s.result === 'SAVED!' && s.t - lastArrive <= CATCH_W_MAX * 1.3))) {
      const hp = handPoints(this.player), tp = this.player.parts.torso.body.translation();
      const d = (p) => Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z);
      const dL = d(hp.L), dR = d(hp.R);
      // the ball between the gloves: near the line from one to the other, the gloves not too far apart
      const ex = hp.R.x - hp.L.x, ey = hp.R.y - hp.L.y, ez = hp.R.z - hp.L.z, span = Math.hypot(ex, ey, ez);
      const u = Math.max(0, Math.min(1, ((b.x - hp.L.x) * ex + (b.y - hp.L.y) * ey + (b.z - hp.L.z) * ez) / (span * span || 1)));
      const off = Math.hypot(hp.L.x + ex * u - b.x, hp.L.y + ey * u - b.y, hp.L.z + ez * u - b.z);
      const two = (span < CATCH_SPAN && off < CATCH_R) || (dL < TWO_R && dR < TWO_R)
        || (d(tp) < CHEST_R && dL < CHEST_GLOVES && dR < CHEST_GLOVES);   // (gathered in: hugged to the chest)
      const pace = () => { const pv = s.prevV ?? bv; return Math.max(3, Math.hypot(pv.x, pv.y, pv.z)); };
      if (two && s.arrive2 == null) { s.arrive2 = s.t; s.pace2 = pace(); }
      // one hand: right in the palm - the glove close to the ball's line of flight (not a graze)
      const pv0 = s.prevV ?? bv, pm = Math.hypot(pv0.x, pv0.y, pv0.z) || 1;
      const lateral = (p) => { const x = p.x - b.x, y = p.y - b.y, z = p.z - b.z, vx = pv0.x / pm, vy = pv0.y / pm, vz = pv0.z / pm; return Math.hypot(y * vz - z * vy, z * vx - x * vz, x * vy - y * vx); };
      // (judged where the glove was when you pressed too: the squeeze starts pulling it in
      // at once, so a press a moment early took the palm out of the ball's way)
      const palm = (p) => p && d(p) < ONE_R && lateral(p) < ONE_LAT;
      for (const leg of ['L', 'R']) {
        const pp = s.pressPos?.[leg] && s.t - s.press[leg] < CATCH_W_MAX ? s.pressPos[leg] : null;
        if ((palm(hp[leg]) || palm(pp)) && (s.arrive1 ??= {})[leg] == null) { s.arrive1[leg] = s.t; (s.pace1 ??= {})[leg] = pace(); }
      }
      // (catchK: career handling upgrades)
      const W = (p) => Math.min(CATCH_W_MAX, CATCH_W_K / p) * CATCH_DIFF[this.difficulty ?? 0] * (this.catchK ?? 1);
      const near = Math.min(dL, dR) < KEEP_NEAR;   // (a late grab still needs it at your hands)
      const inTime = (pt, at, w) => pt != null && at != null && Math.abs(pt - at) <= w && s.t - at <= w;
      let how = null;
      if (s.arrive2 != null && near) {
        const w = W(s.pace2);
        if (inTime(s.press.L, s.arrive2, w) && inTime(s.press.R, s.arrive2, w)) how = 'two hands';
      }
      let hands = ['L', 'R'];
      for (const leg of ['L', 'R']) {
        const at = s.arrive1?.[leg];
        if (!how && at != null && near && inTime(s.press[leg], at, W(s.pace1[leg]) * ONE_HAND_K)) { how = 'one hand!'; hands = [leg]; }
      }
      if (how && !s.spilled) {
        // in his hands - but not CAUGHT! until he's landed and settled still holding it (below)
        this.holding = true; this.controller.holding = true; s.touched = true;
        this.ballGroups = this.ball.collider.collisionGroups();
        this.ball.collider.setCollisionGroups(0);
        const at = how === 'two hands' ? s.arrive2 : Math.min(...Object.values(s.arrive1).filter((v) => v != null));
        const off = Math.max(...['L', 'R'].map((l) => s.press[l] != null ? Math.abs(s.press[l] - at) : 0));
        if (s.result === 'SAVED!') { s.result = ''; this.tally.saves--; }
        s.grab = { how, hands, off, still: 0 };
      } else if (!s.missToast && !s.spilled && (s.arrive2 != null || s.arrive1) && !near && s.t - (s.arrive2 ?? 0) > 0.05) {
        // it got to your hands and went: say how the timing was
        s.missToast = true;
        const at = s.arrive2 ?? Math.min(...Object.values(s.arrive1 ?? {}).filter((v) => v != null));
        const pr = [s.press.L, s.press.R].filter((v) => v != null && Math.abs(v - at) < 0.8);
        if (pr.length) {
          const dt0 = pr.reduce((a, v) => (Math.abs(v - at) > Math.abs(a - at) ? v : a), pr[0]) - at;
          this.toast?.(dt0 < 0 ? 'Grabbed too early' : 'Grabbed too late', `by ${Math.abs(dt0).toFixed(2)} s · window ±${W(s.pace2 ?? pace()).toFixed(2)} s at ${Math.round((s.pace2 ?? pace()) * 3.6)} km/h`);
        }
      }
    }
    if (this.holding) {
      // in the W: just in front of the palms (the chest's forward - on his side in a dive too)
      const hp = handPoints(this.player), pv = this.player.parts.pelvis.body.linvel();
      const tq = this.player.parts.torso.body.rotation(), qx = tq.x, qy = tq.y, qz = tq.z, qw = tq.w;
      const fx = -(2 * (qx * qz + qw * qy)), fy = -(2 * (qy * qz - qw * qx)), fz = -(1 - 2 * (qx * qx + qy * qy));
      this.ball.body.setTranslation({ x: (hp.L.x + hp.R.x) / 2 + fx * HOLD_FWD, y: (hp.L.y + hp.R.y) / 2 + fy * HOLD_FWD, z: (hp.L.z + hp.R.z) / 2 + fz * HOLD_FWD }, true);
      this.ball.body.setLinvel(pv, true);
      this.ball.body.setAngvel({ x: 0, y: 0, z: 0 }, true);   // (user: it still spun in his hands)
      s.held += dt;
      const gr = s.grab;
      if (gr && !s.caught) {
        // still to make sure of it: let go too soon = spilled; down and settled = CAUGHT!
        const P = this.player, v = P.centreOfMass().vel;
        if (gr.hands.some((l) => !g || g[l] < HOLD_AT)) {
          this.release(false, true); s.spilled = true; s.grab = null;
          this.toast?.('Spilled it!', 'keep L2 + R2 held until you\'ve landed and stopped');
        } else {
          gr.still = !P.airborne && Math.hypot(v.x, v.y, v.z) < SECURE_SPEED ? gr.still + dt : 0;
          if ((s.held >= SECURE_MIN && gr.still >= SECURE_STILL) || s.held >= SECURE_MAX) {
            s.caught = true;
            this.result('CAUGHT!', `${gr.how} · timing ${gr.off < 0.02 ? 'perfect' : gr.off.toFixed(2) + ' s off'} · held on`);
          }
        }
      }
      // (user: "once it says caught he shouldn't let go anymore even if you let go of R2 and L2... save
      // you having to hold onto it until the very end of the chance"): once CAUGHT! it's his - letting go
      // of the triggers no longer rolls it out; it stays in his hands until the next go
    }

    s.prevV = { x: bv.x, y: bv.y, z: bv.z };

    // how it ended (a goal is reported by main.js: conceded())
    if (!s.result && !this.holding) {   // (in his hands, still to be made sure of: decided above)
      const past = b.z < this.goal.z - BALL_R;
      const away = bv.z > 1 && s.touched;
      const slow = Math.hypot(bv.x, bv.z) < 1.5 && b.y < 0.3;
      if (past && !(Math.abs(b.x) < this.goal.halfW && b.y < this.goal.h)) this.result(s.touched ? 'SAVED!' : 'Wide', s.touched ? 'turned it round the post' : 'it missed');
      else if (s.touched && (away || slow) && s.t > 0.15) this.result('SAVED!', away ? 'kept it out' : 'smothered it');
      else if (!s.touched && slow && s.t > s.T + 0.5) this.result('Stopped', 'it never got there');
      else if (s.t > s.T + 4) this.result(s.touched ? 'SAVED!' : 'Missed', '');
    } else if (s.result === 'SAVED!' && s.safe == null && s.resultT > DANGER_AT) {
      // (user's keeper stars: 1 save it, 2 away from danger, 3 catch it) - where's the
      // parry going? A little ahead along its path, in the six-yard box or in front of
      // goal (to the penalty spot) is danger; out of play or out wide is safe.
      const G = this.goal, px = b.x + bv.x * DANGER_LOOK, pz = b.z + bv.z * DANGER_LOOK, d = pz - G.z;
      const danger = b.z > G.z && d > 0 && ((Math.abs(px) < G.halfW + 5.5 && d < 5.5) || (Math.abs(px) < G.halfW + 2 && d < 12));
      s.safe = !danger; if (s.safe) this.tally.safe++;
      this.toast?.(s.safe ? 'Away from danger' : 'Parried into danger', s.safe ? 'out of the danger area' : 'it\'s still in front of goal - push it wide or over');
    } else if ((!this.holding || s.caught) && (s.resultT += dt) > RESULT_WAIT && !this.level) this.setup(this.n + 1);   // (levels: main.js moves on)
    else if (this.holding && !s.caught) s.resultT = 0;
  }

  // where a shot from p0 at v0 is going: placement, xGOT, the tally
  rateShot(p0, v0) {
    const s = this.s;
    // how near the corner it's going (for grading shots later)
    const cr = goalCrossing(p0, v0, this.goal, 1 / 120, s.fx);
    s.place = cr ? shotPlacement(cr.x, cr.y, this.goal) : null;
    s.xg = shotXg(cr, this.goal);   // xGOT (0 off target)
    if (s.xg > 0) { this.tally.onTarget = (this.tally.onTarget ?? 0) + 1; this.tally.xg = (this.tally.xg ?? 0) + s.xg; }
    (this.tally.places ??= []).push(s.place ? +s.place.score.toFixed(2) : null);
  }

  result(what, sub) {
    const s = this.s;
    if (s.result) return;
    s.result = what;
    if (what === 'SAVED!') this.tally.saves++;
    if (what === 'CAUGHT!') { this.tally.saves++; this.tally.catches++; }
    this.toast?.(what, `${sub ? sub + ' · ' : ''}${Math.round(s.speed * 3.6)} km/h ${s.kind.toLowerCase()}${this.placeText()} · ${this.tally.saves} / ${this.tally.shots} kept out`);
  }
  // " · 0.4 m from the top left (corner 82%)" / " · off target"
  placeText() {
    const p = this.s?.place;
    if (!this.s?.launched) return '';
    if (this.s.cross?.claimed) return ' · you got to the cross first';
    return p ? ` · ${p.which}, ${p.corner.toFixed(1)} m from the corner · xGOT ${this.s.xg.toFixed(2)}` : ' · off target';
  }
  // the keeper's measure: xGOT faced − goals let in (+ = better than an average keeper)
  get prevented() { return (this.tally.xg ?? 0) - this.tally.goals; }
  // main.js: the ball went in
  conceded() {
    const s = this.s;
    if (!s || s.result === 'GOAL' || s.result === 'CAUGHT!') return;
    // a save / stop called before the ball crept in after all is overturned (user: "it says
    // saved even though the ball has gone in just because it took a second to go in")
    if (s.result) {
      if (s.result === 'SAVED!') this.tally.saves--;
      if (s.safe) this.tally.safe--;
      s.safe = null; s.result = '';
    }
    this.release();
    s.result = 'GOAL'; this.tally.goals++;
    this.toast?.('GOAL', `${s.touched ? 'got a touch, not enough' : 'beaten'} · ${Math.round(s.speed * 3.6)} km/h ${s.kind.toLowerCase()}${this.placeText()} · ${this.tally.saves} / ${this.tally.shots} kept out`);
  }

  // the glove collider the ball is touching (ragdoll setGloves), or null
  gloveHit() {
    let hit = null;
    for (const gc of this.player.gloveColliders ?? []) {
      if (hit) break;
      this.world.contactPair(this.ball.collider, gc, (m) => { if (m.numContacts() > 0) hit = gc; });
    }
    return hit;
  }

  touchesPlayer() {
    let hit = false;
    const handles = new Set([...Object.values(this.player.parts).map((p) => p.collider.handle), ...(this.player.gloveColliders ?? []).map((c) => c.handle)]);
    this.world.contactPairsWith(this.ball.collider, (other) => {
      if (hit || !handles.has(other.handle)) return;
      this.world.contactPair(this.ball.collider, other, (m) => { if (m.numContacts() > 0) hit = true; });
    });
    return hit;
  }
}

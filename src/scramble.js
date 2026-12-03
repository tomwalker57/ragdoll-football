// SCRAMBLE (user: "last-minute scramble... the ball keeps flicking back into the
// six-yard box if it goes out... players on the wing who cross it back in...
// multiple goes, keep getting chances until the timer runs out").
// One minute in the box with the keeper and two defenders; whenever the ball is
// dead (a goal, out of play, cleared, stopped away from you) one of your
// wingers puts another one in, aimed near where you are now.
import * as THREE from 'three';
import { BALL_R } from './ball.js';
import { keeperBody, kitLeg, defenderArm, PLAYER_KIT } from './looks.js';

export const SCRAMBLE_TIME = 60;     // s (game time) on the clock
export const WINGER_WINDUP = 0.55;   // s from the winger starting his run-up to the ball going in
const GOAL_Z = -11;
// where the ball goes: near you, kept in and around the box
const BOX = { x: 7, zMin: -9.6, zMax: -2.5 };

// a new ball from the wing (side -1 left / +1 right) to near `p` (your hips),
// r = random 0-1 function
export function scrambleBall(p, side, r) {
  const u = (a, b) => a + (b - a) * r();
  const kind = r() < 0.62 ? 'cross' : r() < 0.55 ? 'driven' : 'cutback';
  // land it 0.5-2 m from you, mostly in front (goal-side) or across you
  const ang = u(-1.9, 1.9) + Math.PI, d = u(0.5, 2.0);
  const tx = clamp(p.x + Math.sin(ang) * d, -BOX.x, BOX.x), tz = clamp(p.z + Math.cos(ang) * d, BOX.zMin, BOX.zMax);
  let start, target, T, ground = false, desc;
  if (kind === 'cross') {
    start = { x: side * u(13, 15.5), y: 0.3, z: u(-9.5, -5) };
    target = { x: tx, y: u(0.4, 2.0), z: tz };
    T = clamp(Math.hypot(tx - start.x, tz - start.z) / u(9.5, 12), 1.05, 1.6);
    desc = 'cross';
  } else if (kind === 'driven') {
    start = { x: side * u(12, 14), y: 0.2, z: u(-10.3, -8.5) };
    target = { x: tx, y: u(0.25, 0.9), z: tz };
    T = clamp(Math.hypot(tx - start.x, tz - start.z) / u(13, 16), 0.75, 1.15);
    desc = 'driven across';
  } else {
    ground = true;
    start = { x: side * u(8.5, 10), y: BALL_R, z: u(-10.6, -10) };
    target = { x: tx, y: BALL_R, z: tz };
    T = clamp(Math.hypot(tx - start.x, tz - start.z) / u(7, 9.5), 0.9, 1.5);
    desc = 'cut back';
  }
  const sit = { name: 'Scramble', scramble: true, desc, start, target, T, window: 99, player: { x: p.x, z: p.z } };
  if (ground) sit.ground = true;
  return sit;
}

// the two defenders' orders for a ball: one presses you, one guards the goal
export function scrambleDefenders(p, sit) {
  return [
    { mode: 'press', at: { x: p.x, z: p.z }, gap: 1.3, speed: 3.3, acc: 8, react: 0.3, reach: 1.0 },
    { mode: 'block', at: { x: sit.target.x * 0.35, z: -8.6 }, gap: 1.8, range: 2.4, speed: 3.0, react: 0.35, reach: 0.95, slides: false },
  ];
}

// is the ball done with? (ballOut: out of the box area, past the goal line wide /
// over, or gone off up the pitch)
export function ballOut(b) {
  return Math.abs(b.x) > 10.5 || b.z > 4 || b.z < GOAL_Z - 2.2 || (b.z < GOAL_Z - 0.3 && (Math.abs(b.x) > 3.7 || b.y > 2.6)) || b.y < -1;
}

// small, fast, repeatable random numbers
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Your wingers (looks only, no physics): one out on each wing. The one whose
// turn it is jogs up to the ball and whips it in.
const STAND_Y = 0.97, HIP_X = 0.11, HIP_Y = -0.05, SHOULDER_UP = 0.5, SHOULDER_OUT = 0.24, ARM_HALF = 0.26, ARM_R = 0.06;
const WINGER_KIT = { ...PLAYER_KIT, number: 7 };
export class Wingers {
  constructor(scene) {
    this.men = [-1, 1].map((side) => {
      const body = keeperBody(WINGER_KIT, true);
      const legs = [kitLeg(WINGER_KIT), kitLeg(WINGER_KIT)];
      const arms = [defenderArm(WINGER_KIT), defenderArm(WINGER_KIT)];
      for (const m of [body, ...legs, ...arms]) { m.traverse((o) => { o.castShadow = true; }); scene.add(m); }
      return { side, body, legs, arms, x: side * 14.5, z: -7, yaw: -side * Math.PI / 2, kick: -1, phase: 0, from: null, to: null };
    });
    this.show(false);
  }
  get meshes() { return this.men.flatMap((w) => [w.body, ...w.legs, ...w.arms]); }
  show(on) { for (const m of this.meshes) m.visible = on; this.on = on; }
  // the winger on `side` runs up to a ball at `ball` (kicks it towards `aim`) over WINGER_WINDUP
  runUp(side, ball, aim) {
    const w = this.men[side < 0 ? 0 : 1];
    const dir = norm(aim.x - ball.x, aim.z - ball.z);
    w.to = { x: ball.x - dir.x * 0.45 - side * 0.12, z: ball.z - dir.z * 0.45 };
    w.from = { x: w.to.x - dir.x * 1.6, z: w.to.z - dir.z * 1.6 };
    w.yaw = Math.atan2(dir.x, dir.z); w.kick = 0;
    w.x = w.from.x; w.z = w.from.z;
  }
  step(dt) {
    if (!this.on) return;
    for (const w of this.men) {
      let run = 0, swing = 0;
      if (w.kick >= 0) {
        w.kick += dt;
        const k = Math.min(1, w.kick / WINGER_WINDUP);
        w.x = w.from.x + (w.to.x - w.from.x) * k; w.z = w.from.z + (w.to.z - w.from.z) * k;
        run = k < 1 ? 1 : 0;
        // the kicking leg draws back as he arrives, whips through at the strike
        const t = w.kick - WINGER_WINDUP;
        swing = t < -0.15 ? 0 : t < 0 ? (t + 0.15) / 0.15 * 0.6 : t < 0.12 ? 0.6 - (t / 0.12) * 1.8 : t < 0.5 ? -1.2 * (1 - (t - 0.12) / 0.38) : 0;
        if (t > 0.9) w.kick = -1;
        w.phase += dt * 9 * run;
      }
      this.pose(w, run, swing);
    }
  }
  pose(w, run, swing) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw);
    const c = new THREE.Vector3(w.x, STAND_Y + 0.03 * run * Math.abs(Math.sin(w.phase)), w.z);
    const qb = q.clone().multiply(qx(0.12 * run));
    w.body.position.copy(c); w.body.quaternion.copy(qb);
    w.legs.forEach((leg, i) => {
      const sd = i === 0 ? -1 : 1;
      let th = -0.55 * run * Math.sin(w.phase + (sd > 0 ? 0 : Math.PI)), knee = 0.15 + 0.9 * run * Math.max(0, Math.cos(w.phase + (sd > 0 ? 0 : Math.PI)));
      if (sd > 0 && swing) { th = swing; knee = swing > 0 ? 1.2 * swing / 0.6 : 0.15; }
      const ql = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sd * 0.1)).multiply(qx(th));
      leg.position.copy(new THREE.Vector3(sd * HIP_X, HIP_Y, 0).applyQuaternion(qb).add(c));
      leg.quaternion.copy(ql);
      leg.userData.shin.rotation.x = knee;
    });
    w.arms.forEach((arm, i) => {
      const sd = i === 0 ? -1 : 1;
      const sh = new THREE.Vector3(sd * SHOULDER_OUT, SHOULDER_UP, 0).applyQuaternion(qb).add(c);
      const out = 0.2 + (swing ? 0.5 : 0);
      const dir = new THREE.Vector3(sd * Math.sin(out), -Math.cos(out), 0.1).normalize()
        .applyQuaternion(qx(-0.6 * run * Math.sin(w.phase + (sd > 0 ? Math.PI : 0)))).applyQuaternion(qb);
      arm.position.copy(sh.addScaledVector(dir, ARM_HALF + ARM_R));
      arm.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    });
  }
}

function qx(a) { return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

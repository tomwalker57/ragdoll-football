// SCRAMBLE (user: "last-minute scramble... the ball keeps flicking back into the
// six-yard box if it goes out... players on the wing who cross it back in...
// multiple goes, keep getting chances until the timer runs out").
// One minute in the box with the keeper and two defenders; whenever the ball is
// dead (a goal, out of play, cleared, stopped away from you) one of your
// wingers puts another one in, aimed near where you are now.
import * as THREE from 'three';
import { BALL_R } from './ball.js';
import { keeperBody, kitLeg, defenderArm, PLAYER_KIT, bakeMeshes } from './looks.js';

export const SCRAMBLE_TIME = 60;     // s (game time) on the clock
export const WINGER_WINDUP = 0.55;   // s from the winger starting his run-up to the ball going in
const GOAL_Z = -11;
// where the ball goes: near you, kept in and around the box
const BOX = { x: 7, zMin: -9.6, zMax: -2.5 };
const MOUTH_CHANCE = 0.55;   // share of balls pulled towards the goal mouth

// Your attackers who put the balls in (user: "attackers further out in more of an
// early cross position... whichever the ball is nearest to crosses it in next"):
// two on the byline, two out wide further up (early crosses), one deep behind you.
export const CROSSERS = [
  { role: 'byline', side: -1, x: -14, z: -8.5, number: 7 },
  { role: 'byline', side: 1, x: 14, z: -8.5, number: 11 },
  { role: 'early', side: -1, x: -14.5, z: 1.5, number: 2 },
  { role: 'early', side: 1, x: 14.5, z: 1.5, number: 3 },
  { role: 'deep', side: 0, x: 3, z: 12.5, number: 8 },
];

// who puts the next one in: whoever the dead ball is nearest (mostly - never
// quite certain, and the same man twice running is less likely)
export function pickCrosser(b, last, r) {
  const w = CROSSERS.map((c, i) => Math.exp(-Math.hypot(b.x - c.x, b.z - c.z) / 6) * (i === last ? 0.35 : 1) * (c.role === 'deep' ? 0.7 : 1) + 0.04);
  let k = r() * w.reduce((s, v) => s + v, 0);
  for (let i = 0; i < w.length; i++) if ((k -= w[i]) <= 0) return i;
  return 0;
}

// a new ball from crosser `ci` to near `p` (your hips), `v` your speed (x, z);
// r = random 0-1 function. Mostly about where you are, sometimes out ahead of you
// in the way you're moving (user: "sometimes out ahead in the direction you're
// moving... with a general bias towards your player getting to them")
export function scrambleBall(p, v, ci, r) {
  const u = (a, b) => a + (b - a) * r();
  const c = CROSSERS[ci], side = c.side || (r() < 0.5 ? -1 : 1);
  let kind, start;
  // (user: 'super fast... more of a bias towards slowly looping balls that might
  // stay in play... bit of both'): a good share of high, hanging loops
  const k = r();
  if (c.role === 'byline') {
    kind = k < 0.4 ? 'loop' : k < 0.7 ? 'cross' : k < 0.82 ? 'driven' : 'cutback';
    start = kind === 'cutback' ? { x: side * u(8.5, 10.5), y: BALL_R, z: u(-10.6, -9.6) } : { x: c.x + u(-1, 0.8) * side, y: 0.3, z: c.z + u(-1.5, 2.5) };
  } else if (c.role === 'early') {
    kind = k < 0.45 ? 'loop' : k < 0.85 ? 'early' : 'driven';
    start = { x: c.x + u(-1, 1.5) * side, y: 0.3, z: c.z + u(-3, 3) };
  } else {
    // (a pass rolled ~17 m along the grass missed its spot by up to 1.7 m - the deep man's other ball is a low drive)
    kind = k < 0.8 ? 'lofted' : 'low';
    start = { x: c.x + u(-5, 3), y: 0.3, z: c.z + u(-2, 2) };
  }
  // where it lands: near you (led on by your run, now and then), a little off you
  const lead = r() < 0.45 ? u(0.35, 0.9) : 0;
  const sp = Math.hypot(v.x, v.z), vs = sp > 5 ? 5 / sp : 1;
  const ang = u(-1.9, 1.9) + Math.PI, d = u(0.3, 1.8);
  const prelimT = 1.6;
  let tx = p.x + v.x * vs * prelimT * lead + Math.sin(ang) * d, tz = p.z + v.z * vs * prelimT * lead + Math.cos(ang) * d;
  tx = clamp(tx, -BOX.x, BOX.x); tz = clamp(tz, BOX.zMin, BOX.zMax);
  // (user: "slightly more bias towards the balls being played closer to the goal...
  // more fun when the scramble is right in the goal mouth"): over half are pulled
  // part of the way towards the six-yard box (then still kept reachable, below)
  if (r() < MOUTH_CHANCE) {
    const k = u(0.35, 0.8), mx = clamp(tx * 0.5, -2.8, 2.8), mz = u(-9.5, -7.6);
    tx += (mx - tx) * k; tz += (mz - tz) * k;
  }
  const dist = Math.hypot(tx - start.x, tz - start.z);
  let y, T, ground = false, desc;
  if (kind === 'loop') { y = u(0.5, 1.8); T = clamp(dist / u(6.5, 8.5), 1.7, 2.2); desc = 'looped in'; }
  else if (kind === 'cross') { y = u(0.4, 2.0); T = clamp(dist / u(9.5, 12), 1.05, 1.6); desc = 'cross'; }
  else if (kind === 'driven') { y = u(0.25, 0.9); T = clamp(dist / u(13.5, 16.5), 0.75, 1.3); desc = 'driven across'; }
  else if (kind === 'cutback') { y = BALL_R; ground = true; T = clamp(dist / u(7, 9.5), 0.9, 1.5); desc = 'cut back'; }
  else if (kind === 'early') { y = u(0.5, 2.1); T = clamp(dist / u(11, 14), 1.2, 1.9); desc = 'early cross'; }
  else if (kind === 'lofted') { y = u(0.6, 1.9); T = clamp(dist / u(7.5, 10.5), 1.6, 2.3); desc = 'lofted in from behind'; }
  else { y = u(0.3, 1.0); T = clamp(dist / u(11, 14), 1.1, 1.6); desc = 'driven in from behind'; }
  // ...and never further from you than you can get to in time
  const reach = Math.max(0.6, (T - 0.4) * 3.4), ox = tx - p.x, oz = tz - p.z, ol = Math.hypot(ox, oz);
  if (ol > reach) { tx = p.x + ox / ol * reach; tz = p.z + oz / ol * reach; }
  const sit = { name: 'Scramble', title: 'Goalmouth scramble', scramble: true, desc, kind, crosser: ci, start, target: { x: tx, y, z: tz }, T, window: 99, player: { x: p.x, z: p.z } };
  if (ground) sit.ground = true;
  return sit;
}

// the two defenders' orders for a ball (user: "one more programmed to stay near
// the goal line and clear it, the other chasing actively after you and the ball")
export function scrambleDefenders(p, sit) {
  return [
    // the chaser: no spot to keep, closes right in on the ball
    { mode: 'press', at: { x: p.x, z: p.z }, gap: 0.9, speed: 3.7, acc: 10, react: 0.25, reach: 1.0 },
    // the one on the line: shades across it, sweeps up anything loose near him
    // (on the far post from the ball, where the keeper isn't)
    { mode: 'block', at: { x: -(Math.sign(sit.target.x) || 1) * 1.7, z: -10.2 }, gap: 2.5, range: 1.3, speed: 3.0, react: 0.3, reach: 1.0, slides: false, sweep: 2.6 },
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
const HAIR = [0x3a2618, 0x111111, 0xc89b55, 0x6b3a1e, 0x1a1a1a];
const SKIN = [0xe0ac69, 0x8d5524, 0xf1c27d, 0xc68642, 0x5c3a21];
const BACK_SPEED = 3;   // m/s jogging back to his spot after putting one in
const HEAD_Y = 1.82;    // m: his head's centre standing (keeperBody head 0.85 above STAND_Y)
const ACT_BACK = 2.2, ACT_RUN = 0.7;   // an attacker meeting a cross: m back from it, s run onto it
const BODY_Y = 0.88, BODY_HALF = 0.5, BODY_R = 0.2, HEAD_UP = 0.86;   // his collider: capsule centre (m up), half-length, radius; head above it
export class Wingers {
  // (homes: their spots - CROSSERS for your wingers; career's box players pass their own)
  constructor(scene, homes = CROSSERS, kit = PLAYER_KIT) {
    this.scene = scene;
    this.men = homes.map((c, i) => {
      const w = { home: { ...c }, x: c.x, z: c.z, yaw: 0, kick: -1, phase: 0, from: null, to: null, i };
      this.build(w, kit);
      w.yaw = this.lookIn(w);
      return w;
    });
    this.show(false);
  }
  build(w, kit) {
    const k = { ...PLAYER_KIT, ...kit, number: w.home.number ?? kit.number ?? 7, hair: HAIR[w.i % HAIR.length], skin: SKIN[w.i % SKIN.length] };
    // (merged into a few meshes each: bakeMeshes)
    w.body = bakeMeshes(keeperBody(k, true));
    w.legs = [bakeMeshes(kitLeg(k)), bakeMeshes(kitLeg(k))];
    w.arms = [bakeMeshes(defenderArm(k)), bakeMeshes(defenderArm(k))];
    for (const m of [w.body, ...w.legs, ...w.arms]) { m.traverse((o) => { o.castShadow = true; }); m.visible = !!this.on; this.scene.add(m); }
  }
  // a new kit (career: your club's colours, or the opposition's) - the meshes are rebuilt
  dress(kit) {
    const key = JSON.stringify(kit);
    if (key === this.kitKey) return;
    this.kitKey = key;
    for (const w of this.men) {
      for (const m of [w.body, ...w.legs, ...w.arms]) { this.scene.remove(m); m.traverse((o) => { o.geometry?.dispose?.(); }); }
      this.build(w, kit);
      this.pose(w, 0, 0);
    }
  }
  // facing into the box (or w.look: a point to face while standing)
  lookIn(w) { const l = w.look ?? { x: 0, z: -6 }; return Math.atan2(l.x - w.x, l.z - w.z); }
  get meshes() { return this.men.flatMap((w) => [w.body, ...w.legs, ...w.arms]); }
  show(on) { for (const m of this.meshes) m.visible = on; this.on = on; if (!on) this.park(); }
  // (career box players, user: "real players who the ball could hit"): a kinematic body each -
  // one capsule from shin to shoulder + the head - in a group that meets only the ball (and the
  // goal frame), so a shot can hit him but you never get knocked over by a man who's only scenery
  addBodies(RAPIER, world) {
    const GROUP_BALL_ONLY = (0x0008 << 16) | 0x0001;
    for (const w of this.men) {
      w.rb = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(w.x, -20, w.z));
      const col = (d) => world.createCollider(d.setCollisionGroups(GROUP_BALL_ONLY).setRestitution(0.3).setFriction(0.5), w.rb);
      col(RAPIER.ColliderDesc.capsule(BODY_HALF, BODY_R));
      col(RAPIER.ColliderDesc.ball(0.12).setTranslation(0, HEAD_UP, 0));
    }
  }
  park() { for (const w of this.men) w.rb?.setNextKinematicTranslation({ x: w.x, y: -20, z: w.z }); }
  // everyone back on his spot (a new scramble)
  reset() { for (const w of this.men) { w.act = null; w.x = w.home.x; w.z = w.home.z; w.kick = -1; w.yaw = this.lookIn(w); this.pose(w, 0, 0); } }
  // crosser `i` runs up to a ball at `ball` (kicks it towards `aim`) over WINGER_WINDUP
  runUp(i, ball, aim) {
    const w = this.men[i];
    const dir = norm(aim.x - ball.x, aim.z - ball.z), right = { x: -dir.z, z: dir.x };
    // (right-footed: he stands a little to the left of the ball)
    w.to = { x: ball.x - dir.x * 0.45 - right.x * 0.12, z: ball.z - dir.z * 0.45 - right.z * 0.12 };
    // he runs up from where he is (from his spot - a jump only if he's far off)
    const fx = w.x - w.to.x, fz = w.z - w.to.z, fl = Math.hypot(fx, fz);
    w.from = fl > 0.6 && fl < 3.5 ? { x: w.x, z: w.z } : { x: w.to.x - dir.x * 1.6, z: w.to.z - dir.z * 1.6 };
    w.yaw = Math.atan2(dir.x, dir.z); w.kick = 0;
    w.x = w.from.x; w.z = w.from.z;
  }
  step(dt) {
    if (!this.on) return;
    for (const w of this.men) {
      let run = 0, swing = 0;
      if (w.act) { this.actStep(w, dt); continue; }
      if (w.mob) { this.mobStep(w, dt); continue; }
      if (w.kick < 0) {
        // back to his spot, facing the box
        const hx = w.home.x - w.x, hz = w.home.z - w.z, hl = Math.hypot(hx, hz);
        if (hl > 0.05) {
          const m = Math.min(hl, (w.speed ?? BACK_SPEED) * dt);
          w.x += hx / hl * m; w.z += hz / hl * m; run = w.speed > BACK_SPEED ? 1 : 0.7;
          w.phase += dt * (w.speed > BACK_SPEED ? 10 : 8);
        }
        let dy = (w.speed > BACK_SPEED && hl > 0.3 ? Math.atan2(hx, hz) : this.lookIn(w)) - w.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        w.yaw += clamp(dy, -(w.speed > BACK_SPEED ? 10 : 4) * dt, (w.speed > BACK_SPEED ? 10 : 4) * dt);
      }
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
      // (career box players: a quick strike / clearance where he stands - w.hit counts up from 0)
      if (w.hit >= 0) {
        w.hit += dt;
        const t = w.hit - 0.1;
        swing = t < -0.1 ? 0.6 : t < 0.1 ? 0.6 - (t + 0.1) / 0.2 * 1.8 : t < 0.45 ? -1.2 * (1 - (t - 0.1) / 0.35) : 0;
        if (w.hit > 0.6) w.hit = -1;
      }
      this.pose(w, run, swing);
    }
  }
  // an attacker meeting a cross (keepersandbox.js, user: "crosses and headers… volleys"):
  // w.act = { kind 'header' | 'volley', at (where he meets it), aim (where it's going), T (s
  // from the cross going in to the contact), t (now, same clock - set by the caller) }.
  // He waits ACT_BACK m back, runs onto it over the last ACT_RUN s, and jumps / swings so
  // his head / right foot is at `at` at T. (looks only, like the crosser)
  strikeSpot(w) {
    const a = w.act, dir = norm(a.aim.x - a.at.x, a.aim.z - a.at.z), right = { x: -dir.z, z: dir.x };
    return a.kind === 'header' ? { x: a.at.x - dir.x * 0.1, z: a.at.z - dir.z * 0.1, dir }
      : { x: a.at.x - dir.x * 0.5 - right.x * 0.12, z: a.at.z - dir.z * 0.5 - right.z * 0.12, dir };
  }
  actStep(w, dt) {
    const a = w.act, sp = this.strikeSpot(w), c = (a.t ?? -9) - a.T;
    const k = clamp((c + ACT_RUN) / (ACT_RUN - 0.05), 0, 1), e = k * k * (3 - 2 * k);
    w.x = sp.x - sp.dir.x * ACT_BACK * (1 - e); w.z = sp.z - sp.dir.z * ACT_BACK * (1 - e);
    w.yaw = Math.atan2(sp.dir.x, sp.dir.z);
    const run = k > 0 && k < 1 ? 1 : 0;
    w.phase += dt * 9 * run;
    let swing = 0, lift = 0, pitch = 0;
    if (a.kind === 'header') {
      // a jump peaking at the contact, head back then nodding through
      const jh = Math.max(0, a.at.y - HEAD_Y), u = c / 0.32;
      lift = Math.abs(u) < 1 ? jh * (1 - u * u) : 0;
      pitch = c < -0.35 ? 0 : c < 0 ? -0.35 * (c + 0.35) / 0.35 : c < 0.15 ? -0.35 + 0.85 * c / 0.15 : Math.max(0, 0.5 * (1 - (c - 0.15) / 0.4));
    } else {
      // the crosser's swing, timed so the foot comes through the ball at the contact
      const t = c + 0.04;
      swing = t < -0.15 ? 0 : t < 0 ? (t + 0.15) / 0.15 * 0.6 : t < 0.12 ? 0.6 - (t / 0.12) * 1.8 : t < 0.5 ? -1.2 * (1 - (t - 0.12) / 0.38) : 0;
      pitch = swing < 0 ? 0.25 * swing : 0;   // (leaning back into it)
      lift = Math.max(0, a.at.y - 0.75) * 0.6 * Math.max(0, 1 - Math.abs(c) / 0.25);   // (a little hop for a high one)
    }
    this.pose(w, run, swing, lift, pitch);
  }
  // (career celebrations, user: "your players should join you when you score and run after you and
  // congratulate you"): w.mob = { x, z (where to be - set each step by main.js, round you), look (you),
  // speed, wait (s before he sets off), t }. He sprints there, then jumps about, arms up, facing you.
  mobStep(w, dt) {
    const m = w.mob; m.t = (m.t ?? 0) + dt;
    let run = 0, lift = 0;
    if (m.t > (m.wait ?? 0)) {
      const hx = m.x - w.x, hz = m.z - w.z, hl = Math.hypot(hx, hz);
      if (hl > 0.25) {
        const v = Math.min(m.speed ?? 7, 1.5 + hl * 3), s = Math.min(hl, v * dt);
        w.x += hx / hl * s; w.z += hz / hl * s; run = Math.min(1, v / 4);
        w.phase += dt * 11 * run;
      }
      const near = Math.hypot(m.look.x - w.x, m.look.z - w.z);
      const face = hl > 1.2 ? Math.atan2(hx, hz) : Math.atan2(m.look.x - w.x, m.look.z - w.z);
      let dy = face - w.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); w.yaw += clamp(dy, -10 * dt, 10 * dt);
      w.cheer = near < 2.2 ? 1 : hl < 6 ? 0.5 : 0;
      if (near < 1.6) lift = 0.16 * Math.max(0, Math.sin(m.t * 8 + w.i * 2));   // (jumping about with you)
    }
    this.pose(w, run, 0, lift, near(w, m) < 1.6 ? 0.15 : 0);
  }
  pose(w, run, swing, lift = 0, pitch = 0) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw);
    const c = new THREE.Vector3(w.x, STAND_Y + lift + 0.03 * run * Math.abs(Math.sin(w.phase)), w.z);
    const qb = q.clone().multiply(qx(0.12 * run + pitch));
    w.body.position.copy(c); w.body.quaternion.copy(qb);
    // (ghost: your own teammates - the ball goes through them, user: "my own players keep blocking my shots")
    if (w.rb) w.rb.setNextKinematicTranslation(w.body.visible && !this.ghost ? { x: w.x, y: BODY_Y + lift, z: w.z } : { x: w.x, y: -20, z: w.z });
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
      const out = w.mob && w.cheer ? 0.2 + 2.4 * w.cheer + 0.15 * Math.sin((w.mob.t ?? 0) * 8 + i) : 0.2 + (swing ? 0.5 : 0);   // (arms up: celebrating)
      const dir = new THREE.Vector3(sd * Math.sin(out), -Math.cos(out), 0.1).normalize()
        .applyQuaternion(qx(-0.6 * run * Math.sin(w.phase + (sd > 0 ? Math.PI : 0)))).applyQuaternion(qb);
      arm.position.copy(sh.addScaledVector(dir, ARM_HALF + ARM_R));
      arm.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    });
  }
}

function near(w, m) { return Math.hypot(m.look.x - w.x, m.look.z - w.z); }
function qx(a) { return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

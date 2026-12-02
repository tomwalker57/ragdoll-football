// The defender (levels 11+, user: "a defender who could challenge you for the
// ball and try to block your shots... one where it's better to take a touch and
// beat him than shoot first time"). Like the keeper he's not a ragdoll: kinematic
// bodies (torso + head, two legs, two arms) moved every physics step, in his own
// collision group that only meets the world and the ball - so he blocks shots
// and wins the ball, but never shoves your ragdoll about.
//
// What he does (per level, SITUATIONS[].defender):
//  - holds a spot, then (after `go` s of the delivery) gets between the ball
//    and the goal, `gap` m from the ball, within `range` of his spot ('block'),
//    or runs out to close you down ('press' = the same with a small gap and no
//    range limit) or to a spot on the cross ('intercept', clears it if it
//    reaches him untouched), or jumps to head a cross away ('jump').
//  - he follows the ball as it was `react` s ago (he has to see it first) and
//    can't change direction instantly (`acc`), so a touch past him beats him;
//    once the ball is goal-side of him he's turned (BEATEN_TIME) and then only
//    chases.
//  - reads shots: a ball coming past him within `reach` -> after `react` he
//    stretches a leg out to block it (the leg body is really there).
//  - tackles: a slow ball within TACKLE_R of his feet for TACKLE_TIME -> he
//    pokes it away (and heads an untouched cross away when jumping for it).
import * as THREE from 'three';
import { keeperBody, kitLeg, defenderArm, DEFENDER_KIT } from './looks.js';

// his own group: member 4, meets only world members (ball, grass, goal) - not the ragdoll
const GROUP_DEFENDER = (0x0004 << 16) | 0x0001;
const G = 9.81;
const STAND_Y = 0.97;        // torso capsule centre standing (boots on the grass)
const TORSO_HALF = 0.45, TORSO_R = 0.21, HEAD_UP = 0.85, HEAD_R = 0.12;
const HIP_X = 0.11, HIP_Y = -0.05, LEG_LEN = 0.93, LEG_R = 0.085;
const SHOULDER_UP = 0.5, SHOULDER_OUT = 0.24, ARM_HALF = 0.26, ARM_R = 0.06;
const STANCE_SPLAY = 0.12;   // rad: feet a little apart
const SPREAD_SPLAY = 0.32;   // rad: set to block - feet wide, making himself big
const SPREAD_ARMS = 0.55;    // rad: arms out a bit when set
const LUNGE_RATE = 10;       // rad/s a blocking leg swings out at
const LUNGE_MAX = 1.25;      // rad: as far as a leg goes out
const LUNGE_HOLD = 0.55;     // s a block is held
const LUNGE_SHIFT = 0.35;    // m his body moves across with a block
const TACKLE_R = 0.75;       // m from his feet: a slow ball this close is his...
const TACKLE_TIME = 0.22;    // ...once it's been there this long
const TACKLE_MAX_SPEED = 6;  // m/s: faster than this he can't control it - he blocks it
const CLEAR_SPEED = 9, CLEAR_UP = 3;   // m/s the ball leaves a tackle / clearance with
const BEATEN_TIME = 0.7;     // s to turn round once the ball's past him
const CHASE = 0.75;          // ...then he chases at this fraction of his speed
const JUMP_LEAD = 0.36;      // s before the ball reaches him that he jumps for a header
const JUMP_VY = 3.3;         // m/s take-off (head ~2.45 m at the top)
const HEADER_R = 0.45;       // m from his head: an untouched cross this close is headed away
const BLOCK_REACT = 0.12;    // s: sticking a leg out at a shot is a reflex (moving into position takes `react`)
const LEAD = 0.3;            // s: he leads a moving ball by this much
const STILL_SPEED = 2.5, STILL_TIME = 0.7;   // pressing: a ball slower than this for this long - he goes in for it

// difficulty: reaction added (s) and speed multiplier (easy / medium / hard)
export const DEFENDER_LEVELS = [
  { react: 0.12, speed: 0.85 },
  { react: 0.05, speed: 1.0 },
  { react: 0.0, speed: 1.12 },
];

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

export class Defender {
  constructor(RAPIER, world, scene, ball, goal) {
    this.R = RAPIER; this.world = world; this.ball = ball; this.goal = goal;
    const kin = () => world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -20, 0));
    const col = (desc, body) => world.createCollider(desc.setCollisionGroups(GROUP_DEFENDER).setRestitution(0.3).setFriction(0.6), body);
    this.torso = kin();
    col(RAPIER.ColliderDesc.capsule(TORSO_HALF, TORSO_R), this.torso);
    col(RAPIER.ColliderDesc.ball(HEAD_R).setTranslation(0, HEAD_UP, 0), this.torso);
    this.legs = [kin(), kin()];
    for (const l of this.legs) col(RAPIER.ColliderDesc.capsule(LEG_LEN / 2 - LEG_R, LEG_R), l);
    this.arms = [kin(), kin()];
    for (const a of this.arms) col(RAPIER.ColliderDesc.capsule(ARM_HALF, ARM_R), a);
    this.bodies = [this.torso, ...this.legs, ...this.arms];
    this.handles = new Set();
    for (const b of this.bodies) for (let i = 0; i < b.numColliders(); i++) this.handles.add(b.collider(i).handle);

    // looks: body (no legs), legs (origin at the hip) and arms - separate
    // objects so a replay records the legs going out to block
    this.bodyMesh = keeperBody(DEFENDER_KIT, true);
    this.legMeshes = [kitLeg(DEFENDER_KIT), kitLeg(DEFENDER_KIT)];
    this.armMeshes = [defenderArm(), defenderArm()];
    this.meshes = [this.bodyMesh, ...this.legMeshes, ...this.armMeshes];
    for (const m of this.meshes) { m.traverse((o) => { o.castShadow = true; }); scene.add(m); }
    this.cfg = null;
    this.setup(null);
  }

  get on() { return !!this.cfg; }

  // cfg = SITUATIONS[].defender (or null = no defender); level = difficulty 0-2
  setup(cfg, level = 0) {
    this.cfg = cfg ?? null;
    this.diff = DEFENDER_LEVELS[level] ?? DEFENDER_LEVELS[0];
    for (const b of this.bodies) b.setEnabled(this.on);
    for (const m of this.meshes) m.visible = this.on;
    this.reset();
  }

  reset() {
    const c = this.cfg;
    const at = c?.at ?? { x: 0, z: -20 };
    this.s = {
      x: at.x, z: at.z, vx: 0, vz: 0, y: 0, vy: 0, yaw: 0,
      lunge: 0, lungeSide: 1, lungeT: 0, shift: 0, spread: 0,
      beaten: 0, wasBeaten: false, shotSeen: 0, near: 0, cool: 0, jumped: false, still: 0,
    };
    this.hist = [];
    this.touched = false;    // he's had a touch of the ball this attempt
    this.won = '';           // 'blocked' | 'tackled' | 'headed' (the result panel says so)
    if (this.on) { this.s.yaw = this.faceYaw(); this.pose(true); }
  }

  faceYaw() { const b = this.ball.pos, s = this.s; return Math.atan2(b.x - s.x, b.z - s.z); }

  // the ball as he saw it `lag` s ago
  seen(lag) {
    const n = Math.min(this.hist.length - 1, Math.round(lag * 120));
    return n >= 0 ? this.hist[this.hist.length - 1 - n] : this.ball.pos;
  }

  // ctx: { t: s since the ball was played in (-1 = not yet), touched: the player has touched it }
  step(dt, ctx) {
    if (!this.on) return;
    this.ctx = ctx;
    const c = this.cfg, s = this.s, d = this.diff;
    const b = this.ball.pos, bv = this.ball.vel;
    this.hist.push({ x: b.x, y: b.y, z: b.z });
    if (this.hist.length > 120) this.hist.shift();
    const react = (c.react ?? 0.3) + d.react;              // (seeing where to go)
    const blockReact = (c.blockReact ?? BLOCK_REACT) + d.react;   // (a reflex: sticking a leg out)
    const speed = (c.speed ?? 3.5) * d.speed;
    const live = ctx.t >= 0, going = live && ctx.t >= (c.go ?? 0);
    const goalC = { x: 0, z: this.goal.z };

    // beaten: the ball's got goal-side of him (after your touch) - he turns, then chases
    const toGoal = norm(goalC.x - s.x, goalC.z - s.z);
    const past = ctx.touched && (b.x - s.x) * toGoal.x + (b.z - s.z) * toGoal.z > 0.45;
    if (past && !s.wasBeaten) s.beaten = BEATEN_TIME;
    s.wasBeaten = past;
    if (s.beaten > 0) s.beaten -= dt;

    // ---- where he wants to be ----
    let tx = c.at.x, tz = c.at.z, mode = c.mode ?? 'block';
    if (mode === 'intercept' && going && !ctx.touched) { tx = c.to.x; tz = c.to.z; }
    else if (mode === 'jump') { tx = c.at.x; tz = c.at.z; if (ctx.touched) mode = 'block'; }
    if (going && (mode === 'block' || mode === 'press' || (mode === 'intercept' && ctx.touched))) {
      // he reads where the ball is going: a pass not yet touched = where it'll
      // arrive (ctx.aim); after your touch, where it was `react` ago, led on by
      // how it was moving (following its position alone, a pass rolling across
      // dragged him 2 m out of the way)
      let sb = this.seen(react);
      if (ctx.aim && !ctx.touched) sb = ctx.aim;
      else {
        const sp = this.seen(react + 0.1);
        sb = { x: sb.x + (sb.x - sp.x) * LEAD / 0.1, z: sb.z + (sb.z - sp.z) * LEAD / 0.1 };
      }
      const n = norm(goalC.x - sb.x, goalC.z - sb.z);
      // (pressing: a ball sitting still at your feet - he steps in to take it)
      s.still = mode === 'press' && this.ball.speed < STILL_SPEED ? s.still + dt : 0;
      const gap = s.still > STILL_TIME + d.react ? 0.35 : c.gap ?? 2;
      tx = sb.x + n.x * gap; tz = sb.z + n.z * gap;
      const home = mode === 'intercept' ? c.to : c.at, range = c.range ?? (mode === 'press' ? 99 : 2.5);
      const dx = tx - home.x, dz = tz - home.z, dl = Math.hypot(dx, dz);
      if (dl > range) { tx = home.x + dx / dl * range; tz = home.z + dz / dl * range; }
    }
    // ---- move: limited speed and acceleration (a touch past him beats him) ----
    const turned = s.beaten > 0;
    const vmax = turned ? 0 : (ctx.touched && s.wasBeaten ? speed * CHASE : speed);
    const ex = tx - s.x, ez = tz - s.z, el = Math.hypot(ex, ez);
    const want = Math.min(vmax, el * 4);
    const wx = el > 1e-4 ? ex / el * want : 0, wz = el > 1e-4 ? ez / el * want : 0;
    const acc = (c.acc ?? 9) * dt;
    s.vx += clamp(wx - s.vx, -acc, acc); s.vz += clamp(wz - s.vz, -acc, acc);
    if (turned) { s.vx *= 1 - Math.min(1, dt * 6); s.vz *= 1 - Math.min(1, dt * 6); }
    s.x += s.vx * dt; s.z += s.vz * dt;

    // ---- face the ball (turning at a limited rate) ----
    const fy = this.faceYaw();
    let dy = fy - s.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    s.yaw += clamp(dy, -8 * dt, 8 * dt);

    // ---- set to block when close to the ball (feet wide, arms out a little) ----
    const bd = Math.hypot(b.x - s.x, b.z - s.z);
    const setWant = going && !turned && bd < (c.gap ?? 2) + 1.5 ? 1 : 0;
    s.spread += clamp(setWant - s.spread, -dt * 4, dt * 4);

    // ---- read a shot: the ball coming past him, within reach ----
    const hv = Math.hypot(bv.x, bv.z);
    let shot = null;
    if (going && !turned && hv > 4 && (ctx.touched || mode !== 'jump')) {
      const rx = s.x - b.x, rz = s.z - b.z;
      const tc = (rx * bv.x + rz * bv.z) / (hv * hv);
      if (tc > 0 && tc < 0.9) {
        const cx = b.x + bv.x * tc, cz = b.z + bv.z * tc, cy = b.y + bv.y * tc - 0.5 * G * tc * tc;
        const lat = Math.hypot(cx - s.x, cz - s.z);
        if (lat < (c.reach ?? 1.0) + 0.15 && cy < 2.0) shot = { cx, cz, lat, tc };
      }
    }
    s.shotSeen = shot ? s.shotSeen + dt : 0;
    if (shot && s.shotSeen >= blockReact && s.lungeT <= 0 && shot.lat > 0.25) {
      const right = { x: Math.cos(s.yaw), z: -Math.sin(s.yaw) };
      s.lungeSide = Math.sign((shot.cx - s.x) * right.x + (shot.cz - s.z) * right.z) || 1;
      s.lungeAim = Math.min(LUNGE_MAX, Math.asin(clamp((shot.lat - HIP_X - LUNGE_SHIFT * 0.5) / LEG_LEN, 0.15, 1)));
      s.lungeT = LUNGE_HOLD;
    }
    if (s.lungeT > 0) {
      s.lungeT -= dt;
      s.lunge = Math.min(s.lungeAim, s.lunge + LUNGE_RATE * dt);
      s.shift = Math.min(1, s.shift + dt * 6);
    } else {
      s.lunge = Math.max(0, s.lunge - dt * 3);
      s.shift = Math.max(0, s.shift - dt * 3);
    }

    // ---- jump for a header (an untouched cross coming at his head) ----
    if (c.mode === 'jump' && live && !ctx.touched && !s.jumped && s.y <= 0) {
      const rx = s.x - b.x, rz = s.z - b.z, tc = hv > 1 ? (rx * bv.x + rz * bv.z) / (hv * hv) : -1;
      const cy = b.y + bv.y * tc - 0.5 * G * tc * tc;
      if (tc > 0 && tc < JUMP_LEAD + d.react * 0.5 && cy > 1.0 && cy < 2.8) { s.vy = JUMP_VY * clamp((cy - 1.0) / 1.2, 0.4, 1); s.jumped = true; }
    }
    if (s.y > 0 || s.vy > 0) { s.vy -= G * dt; s.y = Math.max(0, s.y + s.vy * dt); if (s.y === 0) s.vy = 0; }

    // ---- win the ball: a slow ball at his feet, or an untouched cross at his head ----
    s.cool = Math.max(0, s.cool - dt);
    const feet = this.footPoints();
    const nearFoot = Math.min(...feet.map((f) => Math.hypot(b.x - f.x, b.z - f.z)), bd);
    const slow = this.ball.speed < TACKLE_MAX_SPEED;
    s.near = live && !turned && slow && b.y < 0.9 && nearFoot < TACKLE_R ? s.near + dt : 0;
    if (s.near >= TACKLE_TIME + d.react && s.cool <= 0) this.clear('tackled');
    if (live && !ctx.touched && s.cool <= 0 && (c.mode === 'jump' || c.mode === 'intercept')) {
      const h = this.headPos();
      if (Math.hypot(b.x - h.x, b.y - h.y, b.z - h.z) < HEADER_R) this.clear('headed');
      else if (c.mode === 'intercept' && b.y < 1.2 && nearFoot < TACKLE_R) this.clear('tackled');
    }
    this.pose(false);
  }

  // poke / head it away: away from goal and out to the side
  clear(how) {
    const s = this.s, b = this.ball.pos;
    // (out towards the side the ball's on, and away up the pitch)
    const away = norm((Math.sign(b.x - s.x) || Math.sign(b.x) || 1) * 0.7, 1);
    const v = { x: away.x * CLEAR_SPEED, y: how === 'headed' ? CLEAR_UP + 1 : CLEAR_UP, z: away.z * CLEAR_SPEED };
    this.ball.body.setLinvel(v, true);
    s.cool = 1.0; s.near = 0;
    this.touched = true; this.won ||= how;
  }

  // after world.step: did the ball touch him (a block)?
  afterStep() {
    if (!this.on) return false;
    let hit = false;
    this.world.contactPairsWith(this.ball.collider, (other) => {
      if (this.handles.has(other.handle)) {
        this.world.contactPair(this.ball.collider, other, (m) => { if (m.numContacts() > 0) hit = true; });
      }
    });
    if (hit && !this.touching) {
      // (a cross you haven't touched that reaches him: he wins it - heads / knocks it away)
      const m = this.cfg.mode;
      if (!this.ctx?.touched && (m === 'jump' || m === 'intercept') && this.s.cool <= 0) this.clear(m === 'jump' ? 'headed' : 'tackled');
      else { this.touched = true; this.won ||= 'blocked'; }
    }
    this.touching = hit;
    return hit;
  }

  headPos() {
    const s = this.s;
    return { x: s.x, y: STAND_Y + s.y + HEAD_UP - 0.12 * s.spread, z: s.z };
  }
  footPoints() { return this.legEnds.map((l) => l.foot); }

  // place bodies + meshes for the current state
  pose(teleport) {
    const s = this.s;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), s.yaw);
    const right = v3(1, 0, 0).applyQuaternion(qYaw);
    const drop = 0.22 * (s.lunge / LUNGE_MAX) + 0.06 * s.spread;   // lower when stretching / set
    const centre = v3(s.x, STAND_Y + s.y - drop, s.z).addScaledVector(right, s.lungeSide * LUNGE_SHIFT * s.shift);
    // a slight lean away from a blocking leg (balance)
    const qBody = new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), s.lungeSide * 0.25 * (s.lunge / LUNGE_MAX)).premultiply(qYaw);
    const set = (body, pos, q) => {
      if (teleport) { body.setTranslation(pos, true); body.setRotation(q, true); }
      body.setNextKinematicTranslation(pos);
      body.setNextKinematicRotation(q);
    };
    set(this.torso, centre, qBody);
    this.bodyMesh.position.copy(centre); this.bodyMesh.quaternion.copy(qBody);
    // legs: from the hips, splayed (set) or one stretched out (block)
    const splay = STANCE_SPLAY + (SPREAD_SPLAY - STANCE_SPLAY) * s.spread;
    this.legEnds = [-1, 1].map((sd, i) => {
      const a = sd === s.lungeSide ? Math.max(splay, s.lunge) : splay * (s.lunge > 0.3 ? 0.6 : 1);
      // (a jumping defender tucks his legs a little)
      const qLeg = new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), sd * a).premultiply(qYaw);
      const hip = v3(sd * HIP_X, HIP_Y, 0).applyQuaternion(qBody).add(centre);
      const dir = v3(0, -1, 0).applyQuaternion(qLeg);
      // (the foot never below the grass: lift the whole leg if it would be)
      const foot = hip.clone().addScaledVector(dir, LEG_LEN);
      if (foot.y < 0.04) hip.y += 0.04 - foot.y, foot.y = 0.04;
      const mid = hip.clone().addScaledVector(dir, LEG_LEN / 2);
      set(this.legs[i], mid, qLeg);
      this.legMeshes[i].position.copy(hip); this.legMeshes[i].quaternion.copy(qLeg);
      return { foot };
    });
    // arms: hanging, a little out when set, up when jumping
    const armOut = 0.18 + SPREAD_ARMS * s.spread + (s.y > 0.05 ? 0.6 : 0);
    this.arms.forEach((arm, i) => {
      const sd = i === 0 ? -1 : 1;
      const shoulder = v3(sd * SHOULDER_OUT, SHOULDER_UP, 0).applyQuaternion(qBody).add(centre);
      const dir = v3(sd * Math.sin(armOut), -Math.cos(armOut), 0.12).normalize().applyQuaternion(qBody);
      const mid = shoulder.clone().addScaledVector(dir, ARM_HALF + ARM_R);
      const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), dir);
      set(arm, mid, q);
      this.armMeshes[i].position.copy(mid); this.armMeshes[i].quaternion.copy(q);
    });
  }
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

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
import { keeperBody, kitLeg, defenderArm, DEFENDER_KIT, bakeMeshes } from './looks.js';

// (user: "it would be funny if he knocks you over") a world member, so he meets the
// ball AND your ragdoll - he's kinematic, so running / sliding into you shoves you over.
// (+ member 4 to tell him apart; filter: world + ragdoll)
const GROUP_DEFENDER = ((0x0001 | 0x0004) << 16) | 0x0003;
// (user: "my hits should hurt them as much as their hits hurt me - momentum and
// weight") the physics solver only pushes him against the world / ball (a kinematic
// body is infinitely heavy: he flattened you and never budged). Against your ragdoll
// the contacts are still found, and pushPlayer() swaps momentum as between two
// bodies of the same weight: equal and opposite.
// (solver groups were ignored for this pair in this Rapier build - the contacts
// still pushed you as before - so a contact-pair hook does it: main.js steps the
// world with `defenderHooks` and an event queue, or the hook never runs)
const NO_SOLVE = new Set();   // collider handles of every defender
export const defenderHooks = {
  filterContactPair(c1, c2) {
    const a = NO_SOLVE.has(c1), b = NO_SOLVE.has(c2);
    if (a === b) return 1;   // (him and the world / ball / each other: as normal)
    const other = a ? c2 : c1;
    return defenderHooks.isPlayer?.(other) ? 0 : 1;   // you: contacts found, not solved
  },
  filterIntersectionPair() { return true; },
  isPlayer: null,
};
const KNOCK_E = 0.2;         // how much you bounce off each other
const KNOCK_PUSH = 8;        // 1/s: overlapping bodies are pushed apart at depth × this...
const KNOCK_PUSH_MAX = 1.5;  // ...m/s at most
// how much of your weight is behind a hit with each part (a shoulder charge has
// the whole body behind it, a flicking boot very little)
const KNOCK_SHARE = { torso: 0.7, pelvis: 0.7, head: 0.35, thigh: 0.35, shin: 0.2, foot: 0.15, arm: 0.1 };
const KNOCK_STUMBLE = 0.8;   // m/s knocked (walking into each other isn't one): he stumbles (no control, leaning away)...
const KNOCK_FALL = 2.0;      // ...this hard: he goes down (on his backside, then up)
const KNOCK_DOWN_T = 0.6;    // s lying there after a knock-down (then SLIDE_UP)
const KNOCK_FADE = Math.exp(-1 / (120 * 0.15));   // per step: knocks add up over ~0.15 s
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
const ATTACK_LEAN = 0.3;     // rad: attacking a header he throws his head forward at it
const HEADER_R = 0.45;      // m from his head: an untouched cross this close is headed away
const BLOCK_REACT = 0.12;    // s: sticking a leg out at a shot is a reflex (moving into position takes `react`)
const LEAD = 0.3;            // s: he leads a moving ball by this much
const STILL_SPEED = 2.5, STILL_TIME = 0.7;   // pressing: a ball slower than this for this long - he goes in for it
// closing down (user: "should close you down a bit"): after your touch his gap
// to the ball shrinks at CLOSE_RATE m/s to CLOSE_MIN (and his range grows with it)
const CLOSE_RATE = 1.4, CLOSE_MIN = 1.0;
// running (user: "limbs that move like you do"): stride phase per metre, thigh
// swing, knee fold, arm swing, bob and lean at full jog (RUN_FULL m/s)
const GAIT = 2.3, RUN_FULL = 4, THIGH_SWING = 0.6, KNEE_FOLD = 1.15, ARM_SWING = 0.6, BOB = 0.035, RUN_LEAN = 0.15;
const KNEE_Y = 0.47, SHIN_LEN = 0.46;
// slides (user: "sliding tackles or sliding blocks"): feet first along the grass
const SLIDE_GO = 0.45;       // s skidding along...
const SLIDE_DOWN = 0.45;     // ...lying there...
const SLIDE_UP = 0.5;        // ...getting up
const SLIDE_Y = 0.36, SLIDE_BACK = 1.05;   // body height / lean back while down
const SLIDE_MAX = 4.5;       // m/s at most (it slows to 30% by the end of the skid)
const SLIDE_COOL = 1.2;      // s after getting up before another
const SLIDE_LOOK = 0.35;     // s: a slide tackle goes for where the ball will be
const SLIDE_TACKLE_R = 2.2;  // m: a ball you're taking away from him this close - he slides in...
const SLIDE_AFTER = 0.6;     // ...once he's been closing you down this long (s, + reaction)
const SLIDE_BLOCK_EXTRA = 1.2;   // m beyond his standing reach a shot can be slid at...
const SLIDE_GET_DOWN = 0.2;  // ...if it gets to him later than this (s)
const SLIDE_TOE_R = 0.45;    // m: a slowish ball this close to his sliding boot - won
const MATE_GAP = 1.0;     // m: two defenders (scramble) aim to stand at least this far apart...
// ...but they can run into each other (user: 'can the defenders knock into each other? they should'):
const BUMP_R = 0.5;       // m between them = bodies touching
const BUMP_E = 0.3;       // how much they bounce off
const BUMP_HARD = 1.2;    // m/s coming together faster than this knocks them both off balance...
const BUMP_TIME = 0.6;    // ...for this long (s): no control, leaning away
const KICK_ANIM = 0.45, KICK_HIT_AT = 0.12;  // s: his clearing kick, and when the boot meets the ball

// difficulty: reaction added (s) and speed multiplier (easy / medium / hard)
export const DEFENDER_LEVELS = [
  { react: 0.12, speed: 0.85 },
  { react: 0.05, speed: 1.0 },
  { react: 0.0, speed: 1.12 },
];

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

export class Defender {
  constructor(RAPIER, world, scene, ball, goal, kit = DEFENDER_KIT) {
    this.R = RAPIER; this.world = world; this.ball = ball; this.goal = goal;
    const kin = () => world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -20, 0));
    const col = (desc, body) => world.createCollider(desc.setCollisionGroups(GROUP_DEFENDER).setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS).setRestitution(0.3).setFriction(0.6), body);
    this.torso = kin();
    col(RAPIER.ColliderDesc.capsule(TORSO_HALF, TORSO_R), this.torso);
    col(RAPIER.ColliderDesc.ball(HEAD_R).setTranslation(0, HEAD_UP, 0), this.torso);
    this.legs = [kin(), kin()];
    for (const l of this.legs) col(RAPIER.ColliderDesc.capsule(LEG_LEN / 2 - LEG_R, LEG_R), l);
    this.arms = [kin(), kin()];
    for (const a of this.arms) col(RAPIER.ColliderDesc.capsule(ARM_HALF, ARM_R), a);
    this.bodies = [this.torso, ...this.legs, ...this.arms];
    this.handles = new Set();
    for (const b of this.bodies) for (let i = 0; i < b.numColliders(); i++) { this.handles.add(b.collider(i).handle); NO_SOLVE.add(b.collider(i).handle); }

    // looks: body (no legs), legs (origin at the hip) and arms - separate
    // objects so a replay records the legs going out to block
    // (merged into a few meshes each: bakeMeshes - the same for `fresh` in dress, so the materials line up)
    this.bodyMesh = bakeMeshes(keeperBody(kit, true));
    this.legMeshes = [bakeMeshes(kitLeg(kit)), bakeMeshes(kitLeg(kit))];
    this.armMeshes = [bakeMeshes(defenderArm(kit)), bakeMeshes(defenderArm(kit))];
    for (const m of [this.bodyMesh, ...this.legMeshes, ...this.armMeshes]) { m.traverse((o) => { o.castShadow = true; }); scene.add(m); }
    // (replays: the shins last - children of the legs, their knee bend is recorded as a local turn)
    this.meshes = [this.bodyMesh, ...this.legMeshes, ...this.armMeshes, ...this.legMeshes.map((l) => l.userData.shin)];
    this.cfg = null;
    this.kit = kit; this.kitKey = JSON.stringify(kit); this.dressed = false;   // (dressed: not in his own kit)
    this.setup(null);
  }
  // another kit (career: the opposition's colours) - the materials are swapped in place, the
  // objects stay (replays record them)
  dress(kit) {
    const key = JSON.stringify(kit);
    if (key === this.kitKey) return;
    this.kitKey = key; this.dressed = key !== JSON.stringify(this.kit);
    const fresh = [keeperBody(kit, true), kitLeg(kit), kitLeg(kit), defenderArm(kit), defenderArm(kit)].map(bakeMeshes);
    // (the baked meshes are swapped for the new kit's; the objects - and a leg's shin - stay)
    const swap = (o, n) => {
      for (const c of [...o.children]) if (c.isMesh) { o.remove(c); c.geometry.dispose(); }
      for (const c of [...n.children]) if (c.isMesh) { c.castShadow = true; o.add(c); }
    };
    [this.bodyMesh, ...this.legMeshes, ...this.armMeshes].forEach((old, i) => {
      swap(old, fresh[i]);
      if (old.userData.shin && fresh[i].userData.shin) swap(old.userData.shin, fresh[i].userData.shin);
    });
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

  // (scramble: a new ball is played in) new orders, but he stays where he is
  retarget(cfg, level = 0) {
    if (!this.on) { this.setup(cfg, level); return; }
    this.cfg = cfg; this.diff = DEFENDER_LEVELS[level] ?? DEFENDER_LEVELS[0];
    // (no reset(): that puts him back on his spot - a kinematic jump that would smash into you)
    Object.assign(this.s, { beaten: 0, wasBeaten: false, shotSeen: 0, near: 0, jumped: false, still: 0, close: 0, slideWait: 0 });
    this.hist = [];
    this.touched = false; this.won = '';
  }

  reset() {
    const c = this.cfg;
    const at = c?.at ?? { x: 0, z: -20 };
    this.s = {
      x: at.x, z: at.z, vx: 0, vz: 0, y: 0, vy: 0, yaw: 0,
      lunge: 0, lungeSide: 1, lungeT: 0, shift: 0, spread: 0,
      beaten: 0, wasBeaten: false, shotSeen: 0, near: 0, cool: 0, jumped: false, still: 0,
      phase: 0, close: 0, slide: null, slideCool: 0, slideWait: 0, kick: null, bump: 0, bumpDir: null,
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
    s.slideCool = Math.max(0, s.slideCool - dt);
    s.cool = Math.max(0, s.cool - dt);
    if (going && ctx.touched) s.close += dt;
    if (s.kick) this.kickStep(dt);
    if (this.mateLead) this.bumpMate();
    if (s.slide) { this.slideStep(dt); this.pose(false); return; }

    // ---- where he wants to be ----
    let tx = c.at.x, tz = c.at.z, mode = c.mode ?? 'block';
    if (mode === 'intercept' && going && !ctx.touched) { tx = c.to.x; tz = c.to.z; }
    else if (mode === 'jump') {
      tx = c.at.x; tz = c.at.z;
      // (user: "attack the ball - go towards it to jump and head it away like I come
      // in to head it in"): with `to`, he runs in from `at` from `go` s and meets it
      if (c.to && going && !ctx.touched && !s.jumped) { tx = c.to.x; tz = c.to.z; }
      if (ctx.touched) mode = 'block';
    }
    const attackRun = c.mode === 'jump' && c.to && going && !ctx.touched && !s.jumped;
    // (attacking: when the ball will be at his spot, flying straight on from here)
    let tcTo = -1;
    if (c.mode === 'jump' && c.to && live && !ctx.touched) {
      const hv0 = Math.hypot(bv.x, bv.z);
      if (hv0 > 1) tcTo = ((c.to.x - b.x) * bv.x + (c.to.z - b.z) * bv.z) / (hv0 * hv0);
    }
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
      const closing = c.close === false ? 0 : CLOSE_RATE * s.close;
      const gap0 = c.gap ?? 2, gap = s.still > STILL_TIME + d.react ? 0.35 : Math.max(Math.min(gap0, CLOSE_MIN), gap0 - closing);
      tx = sb.x + n.x * gap; tz = sb.z + n.z * gap;
      const home = mode === 'intercept' ? c.to : c.at, range = (c.range ?? (mode === 'press' ? 99 : 2.5)) + closing;
      const dx = tx - home.x, dz = tz - home.z, dl = Math.hypot(dx, dz);
      if (dl > range) { tx = home.x + dx / dl * range; tz = home.z + dz / dl * range; }
    }
    // (scramble, user: "one more programmed to stay near the goal line and clear it"):
    // `sweep` m - a loose, slowish ball this close to his spot, he goes and kicks it away
    if (c.sweep && going && s.beaten <= 0 && this.ball.speed < 8 && b.y < 1 && Math.hypot(b.x - c.at.x, b.z - c.at.z) < c.sweep) { tx = b.x; tz = b.z; }
    // (scramble: "the two defenders end up in the exact same place inside each
    // other") keep a body's width or so away from his team-mate
    const mate = this.mate?.on ? this.mate.s : null;
    if (mate && !(s.bump > 0)) {
      const mx = tx - mate.x, mz = tz - mate.z, ml = Math.hypot(mx, mz);
      if (ml < MATE_GAP) { const n = ml > 1e-3 ? { x: mx / ml, z: mz / ml } : norm(s.x - mate.x || 1, s.z - mate.z); tx = mate.x + n.x * MATE_GAP; tz = mate.z + n.z * MATE_GAP; }
    }
    // ---- move: limited speed and acceleration (a touch past him beats him) ----
    const turned = s.beaten > 0;
    const vmax = turned ? 0 : (ctx.touched && s.wasBeaten ? speed * CHASE : speed);
    const ex = tx - s.x, ez = tz - s.z, el = Math.hypot(ex, ez);
    // (attacking a cross he runs through the spot at full speed - no braking - and
    // in the air he can't steer: he carries his run into the header)
    // (...timing his run to get to the spot with the ball, as fast as he can at most)
    const want = attackRun && el > 0.15 ? (tcTo > 0 ? Math.min(vmax, Math.max(1.5, el / tcTo)) : vmax) : Math.min(vmax, el * 4);
    const wx = el > 1e-4 ? ex / el * want : 0, wz = el > 1e-4 ? ez / el * want : 0;
    const acc = (c.acc ?? 9) * dt;
    if (s.bump > 0) { s.bump -= dt; s.vx *= 1 - Math.min(1, dt * 2.5); s.vz *= 1 - Math.min(1, dt * 2.5); }   // (knocked: stumbling, not running)
    else if (s.y <= 0) { s.vx += clamp(wx - s.vx, -acc, acc); s.vz += clamp(wz - s.vz, -acc, acc); }
    if (turned) { s.vx *= 1 - Math.min(1, dt * 6); s.vz *= 1 - Math.min(1, dt * 6); }
    s.x += s.vx * dt; s.z += s.vz * dt;
    s.phase += Math.hypot(s.vx, s.vz) * GAIT * dt;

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
    const slides = c.slides !== false && ctx.touched && !turned && !s.wasBeaten && s.slideCool <= 0 && s.y <= 0;
    const reach = (c.reach ?? 1.0) + 0.15;
    let shot = null;
    if (going && !turned && hv > 4 && (ctx.touched || mode !== 'jump')) {
      const rx = s.x - b.x, rz = s.z - b.z;
      const tc = (rx * bv.x + rz * bv.z) / (hv * hv);
      if (tc > 0 && tc < 0.9) {
        const cx = b.x + bv.x * tc, cz = b.z + bv.z * tc, cy = b.y + bv.y * tc - 0.5 * G * tc * tc;
        const lat = Math.hypot(cx - s.x, cz - s.z);
        if (lat < reach + (slides ? SLIDE_BLOCK_EXTRA : 0) && cy < (lat < reach ? 2.0 : 0.8)) shot = { cx, cz, lat, tc };
      }
    }
    s.shotSeen = shot ? s.shotSeen + dt : 0;
    // a shot just beyond his reach, low, that he's seen in time: a sliding block
    if (shot && shot.lat >= reach && s.shotSeen >= blockReact && shot.tc > SLIDE_GET_DOWN) {
      this.startSlide(shot.cx, shot.cz, shot.lat - 0.7);
      this.pose(false); return;
    }
    if (shot && shot.lat < reach && s.shotSeen >= blockReact && s.lungeT <= 0 && shot.lat > 0.25) {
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
    if (c.mode === 'jump' && c.to && live && !ctx.touched && !s.jumped && s.y <= 0) {
      // attacking: a full jump timed to be at the top as the ball gets to his spot
      if (tcTo > 0 && tcTo < JUMP_VY / G + d.react * 0.5) { s.vy = JUMP_VY; s.jumped = true; }
    } else if (c.mode === 'jump' && live && !ctx.touched && !s.jumped && s.y <= 0) {
      const rx = s.x - b.x, rz = s.z - b.z, tc = hv > 1 ? (rx * bv.x + rz * bv.z) / (hv * hv) : -1;
      const cy = b.y + bv.y * tc - 0.5 * G * tc * tc;
      if (tc > 0 && tc < JUMP_LEAD + d.react * 0.5 && cy > 1.0 && cy < 2.8) { s.vy = JUMP_VY * clamp((cy - 1.0) / 1.2, 0.4, 1); s.jumped = true; }
    }
    if (s.y > 0 || s.vy > 0) { s.vy -= G * dt; s.y = Math.max(0, s.y + s.vy * dt); if (s.y === 0) s.vy = 0; }

    // ---- a sliding tackle: you're taking the ball away from him (a touch to
    // the side / past him), it's slow and on the grass, and he can get there ----
    if (slides && live && s.close > SLIDE_AFTER + d.react && this.ball.speed < 7 && b.y < 0.5 && hv > 1.5) {
      const px = b.x + bv.x * SLIDE_LOOK, pz = b.z + bv.z * SLIDE_LOOK;
      const now = Math.hypot(b.x - s.x, b.z - s.z), then = Math.hypot(px - s.x, pz - s.z);
      const escaping = now < SLIDE_TACKLE_R && then > 1.1 && then < SLIDE_TACKLE_R && then > now - 0.2;
      s.slideWait = escaping ? s.slideWait + dt : 0;
      if (s.slideWait >= react + 0.1) { this.startSlide(px, pz, then - 0.8); this.pose(false); return; }
    } else s.slideWait = 0;

    // ---- win the ball: a slow ball at his feet, or an untouched cross at his head ----
    const feet = this.footPoints();
    const nearFoot = Math.min(...feet.map((f) => Math.hypot(b.x - f.x, b.z - f.z)), bd);
    const slow = this.ball.speed < TACKLE_MAX_SPEED;
    s.near = live && !turned && slow && b.y < 0.9 && nearFoot < TACKLE_R ? s.near + dt : 0;
    if (s.near >= TACKLE_TIME + d.react && s.cool <= 0 && !s.kick) this.startKick();
    if (live && !ctx.touched && s.cool <= 0 && (c.mode === 'jump' || c.mode === 'intercept')) {
      const h = this.headPos();
      if (Math.hypot(b.x - h.x, b.y - h.y, b.z - h.z) < HEADER_R) this.clear('headed');
      else if (c.mode === 'intercept' && b.y < 1.2 && nearFoot < TACKLE_R) this.clear('tackled');
    }
    this.pose(false);
  }

  // the two defenders (scramble) collide: pushed apart, bounce off each other, and a
  // hard knock leaves both stumbling (one of them - mateLead - works it out for both)
  bumpMate() {
    const m = this.mate;
    if (!m?.on) return;
    const a = this.s, b = m.s;
    const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz);
    if (d >= BUMP_R || d < 1e-4 || Math.abs(a.y - b.y) > 0.6) return;
    const nx = dx / d, nz = dz / d, push = (BUMP_R - d) / 2;
    a.x += nx * push; a.z += nz * push; b.x -= nx * push; b.z -= nz * push;
    // a sliding one hits like he's running at his skid speed
    const av = a.slide ? { x: a.slide.dx * a.slide.v, z: a.slide.dz * a.slide.v } : { x: a.vx, z: a.vz };
    const bv = b.slide ? { x: b.slide.dx * b.slide.v, z: b.slide.dz * b.slide.v } : { x: b.vx, z: b.vz };
    const vn = (av.x - bv.x) * nx + (av.z - bv.z) * nz;   // < 0: coming together
    if (vn >= 0) return;
    const j = -vn * (1 + BUMP_E) / 2;
    a.vx += nx * j; a.vz += nz * j; b.vx -= nx * j; b.vz -= nz * j;
    if (-vn > BUMP_HARD) {
      for (const [s, sg] of [[a, 1], [b, -1]]) {
        if (s.slide) continue;   // (the one sliding carries on)
        s.bump = BUMP_TIME; s.bumpDir = { x: nx * sg, z: nz * sg };
        s.lungeT = 0;
      }
    }
  }

  // go to ground feet first towards (x, z), covering about dist m in the skid
  startSlide(x, z, dist) {
    const s = this.s, dir = norm(x - s.x, z - s.z);
    // (the skid slows to 30%: distance = v * SLIDE_GO * 0.65)
    const v = clamp(dist / (SLIDE_GO * 0.65), 1.5, SLIDE_MAX);
    s.slide = { t: 0, dx: dir.x, dz: dir.z, v, yaw: Math.atan2(dir.x, dir.z) };
    s.lungeT = 0; s.lunge = 0; s.shift = 0; s.slideWait = 0; s.shotSeen = 0;
  }
  slideStep(dt) {
    const s = this.s, sl = s.slide, b = this.ball.pos;
    sl.t += dt;
    if (sl.t < SLIDE_GO) {
      const v = sl.v * (1 - 0.7 * sl.t / SLIDE_GO);
      s.x += sl.dx * v * dt; s.z += sl.dz * v * dt;
    }
    s.vx = 0; s.vz = 0;
    let dy = sl.yaw - s.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    s.yaw += clamp(dy, -20 * dt, 20 * dt);
    s.spread = Math.max(0, s.spread - dt * 4);
    // the sliding boot gets a slowish ball on the grass: his
    const down = sl.down ?? SLIDE_DOWN;
    if (!sl.knocked && sl.t < SLIDE_GO + down && s.cool <= 0 && b.y < 0.5 && this.ball.speed < 9) {
      const toe = this.legEnds?.[1]?.foot;
      if (toe && Math.hypot(b.x - toe.x, b.z - toe.z) < SLIDE_TOE_R) this.clear('tackled');
    }
    if (sl.t > SLIDE_GO + down + SLIDE_UP) { s.slide = null; s.slideCool = SLIDE_COOL; }
  }
  // how far down he is in a slide (0 standing - 1 on the grass)
  slideAmt() {
    const sl = this.s.slide;
    if (!sl) return 0;
    if (sl.t < 0.12) return sl.t / 0.12;
    const down = sl.down ?? SLIDE_DOWN;
    if (sl.t < SLIDE_GO + down) return 1;
    return clamp(1 - (sl.t - SLIDE_GO - down) / SLIDE_UP, 0, 1);
  }

  // (user: "could kick the ball away himself") a tackle is a kick: the leg nearer
  // the ball draws back, swings through and the ball goes when the boot gets there
  startKick() {
    const s = this.s, b = this.ball.pos;
    const right = { x: Math.cos(s.yaw), z: -Math.sin(s.yaw) };
    s.kick = { t: 0, sd: Math.sign((b.x - s.x) * right.x + (b.z - s.z) * right.z) || 1, hit: false };
  }
  kickStep(dt) {
    const k = this.s.kick, b = this.ball.pos;
    k.t += dt;
    if (!k.hit && k.t >= KICK_HIT_AT + 0.05) {   // (half-way through the swing)
      k.hit = true;
      // (still there? the boot reaches ~1 m)
      if (Math.hypot(b.x - this.s.x, b.z - this.s.z) < 1.15 && b.y < 0.8) this.clear('tackled');
    }
    if (k.t > KICK_ANIM) this.s.kick = null;
  }
  // the kicking leg's thigh (- = forward) and knee for the kick so far
  kickPose() {
    const k = this.s.kick;
    if (!k) return null;
    // draw back (knee folds) -> swing through (knee whips straight) -> back down
    const STRIKE = 0.1;
    if (k.t < KICK_HIT_AT) { const u = k.t / KICK_HIT_AT; return { sd: k.sd, thigh: 0.5 * u, knee: 1.3 * u }; }
    if (k.t < KICK_HIT_AT + STRIKE) { const u = (k.t - KICK_HIT_AT) / STRIKE; return { sd: k.sd, thigh: lerp(0.5, -1.1, u), knee: lerp(1.3, 0.15, u) }; }
    const u = clamp((k.t - KICK_HIT_AT - STRIKE) / (KICK_ANIM - KICK_HIT_AT - STRIKE), 0, 1);
    return { sd: k.sd, thigh: lerp(-1.1, 0, u), knee: 0.15 + 0.1 * u };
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

  // you and him (after world.step): momentum swapped as between two bodies of the
  // same weight (his = your whole body's), equal and opposite - the part of you that
  // hit him gets the impulse (the joints share it out), he's knocked by the same
  // impulse: a stumble, or down on his backside if it's hard enough
  pushPlayer(player) {
    if (!player) return;
    if (!defenderHooks.isPlayer) {
      const mine = new Set(Object.values(player.parts).map((p) => p.collider.handle));
      defenderHooks.isPlayer = (h) => mine.has(h);
    }
    if (!this.on) return;
    const M = player.totalMass, s = this.s;
    let kx = 0, kz = 0;
    const hits = [];
    for (const [name, p] of Object.entries(player.parts)) {
      const key = Object.keys(KNOCK_SHARE).find((k) => name.toLowerCase().includes(k));
      const share = KNOCK_SHARE[key] ?? 0.2;
      this.world.contactPairsWith(p.collider, (other) => {
        if (!this.handles.has(other.handle)) return;
        this.world.contactPair(p.collider, other, (m) => {
          const nc = m.numContacts();
          if (!nc) return;
          let dist = Infinity;
          for (let i = 0; i < nc; i++) dist = Math.min(dist, m.contactDist(i));
          if (dist > 0.005) return;
          const db = other.parent(), pb = p.body;
          const pp = pb.translation(), dp = db.translation();
          let n = m.normal();
          // (pointing from him to you, whichever way round Rapier gave it)
          if ((pp.x - dp.x) * n.x + (pp.y - dp.y) * n.y + (pp.z - dp.z) * n.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
          // (knocked down, his limbs flop about - their animation speed isn't a hit:
          // the legs going up feet first swiped you over)
          const vp = pb.linvel(), vd = s.slide?.knocked ? { x: 0, y: 0, z: 0 } : db.linvel();
          const vrel = (vp.x - vd.x) * n.x + (vp.y - vd.y) * n.y + (vp.z - vd.z) * n.z;   // < 0: coming together
          hits.push({ pb, share, n, dist, vrel });
        });
      });
    }
    // ONE exchange per step for the whole collision (each part taking its own full
    // hit added up to far more than your momentum - you stopped dead): the part with
    // the most weight behind it decides it, the impulse is shared by the parts touching
    if (hits.length) {
      // (a part still coming together counts first)
      const score = (x) => x.share - (x.vrel < 0 ? 0 : 1);
      const h = hits.reduce((a, b) => (score(b) > score(a) || (score(b) === score(a) && b.vrel < a.vrel) ? b : a));
      const dist = Math.min(...hits.map((x) => x.dist));
      let after = h.vrel < 0 ? -KNOCK_E * h.vrel : h.vrel;
      after = Math.max(after, Math.min(-dist * KNOCK_PUSH, KNOCK_PUSH_MAX));
      const dv = after - h.vrel;
      if (dv > 0) {
        const mEff = Math.max(h.pb.mass(), h.share * M);
        const j = dv / (1 / mEff + 1 / M), n = h.n;
        const bodies = [...new Set(hits.map((x) => x.pb))], mt = bodies.reduce((a, b) => a + b.mass(), 0);
        for (const b of bodies) { const f = j * b.mass() / mt; b.applyImpulse({ x: n.x * f, y: n.y * f, z: n.z * f }, true); }
        kx = -n.x * j / M; kz = -n.z * j / M;
        if (this.debug) this.debug.push({ share: h.share, vrel: +h.vrel.toFixed(2), dist: +dist.toFixed(3), j: +j.toFixed(1), n: [n.x, n.y, n.z].map((v) => +v.toFixed(2)), nb: bodies.length });
      }
    }
    // (a hit is shared out over a few steps and parts: add it up over ~0.15 s)
    s.knockSum = s.knockSum ? { x: s.knockSum.x * KNOCK_FADE, z: s.knockSum.z * KNOCK_FADE } : { x: 0, z: 0 };
    if (Math.hypot(kx, kz) < 1e-4) return;
    if (s.slide && !s.slide.knocked) return;   // (sliding in, he carries on through you)
    s.vx += kx; s.vz += kz;
    s.knockSum.x += kx; s.knockSum.z += kz;
    kx = s.knockSum.x; kz = s.knockSum.z;
    const k = Math.hypot(kx, kz);
    if (k > KNOCK_FALL && s.y <= 0.05 && !s.slide) {
      // down: skids back the way he was knocked, facing you, on his backside
      s.slide = { t: 0, dx: kx / k, dz: kz / k, v: Math.min(k * 0.7, 3), yaw: Math.atan2(-kx, -kz), knocked: true, down: KNOCK_DOWN_T };
      s.lungeT = 0; s.lunge = 0; s.shift = 0; s.kick = null; s.bump = 0;
      this.knocked = (this.knocked ?? 0) + 1;
    } else if (k > KNOCK_STUMBLE) {
      s.bump = Math.max(s.bump, BUMP_TIME * Math.min(1.5, k / 1.2));
      s.bumpDir = { x: kx / k, z: kz / k };
      s.lungeT = 0;
    }
  }

  headPos() {
    const s = this.s;
    return { x: s.x, y: STAND_Y + s.y + HEAD_UP - 0.12 * s.spread, z: s.z };
  }
  footPoints() { return this.legEnds.map((l) => l.foot); }

  // place bodies + meshes for the current state
  pose(teleport) {
    const s = this.s, a = this.slideAmt();
    const qYaw = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), s.yaw);
    const right = v3(1, 0, 0).applyQuaternion(qYaw);
    // running: how fast, and which way relative to where he faces (he often
    // runs sideways / backwards, facing the ball)
    const sp = Math.hypot(s.vx, s.vz);
    const run = clamp(sp / RUN_FULL, 0, 1) * (1 - a);
    const fwd = sp > 0.05 ? (s.vx * Math.sin(s.yaw) + s.vz * Math.cos(s.yaw)) / sp : 0;
    const side = sp > 0.05 ? (s.vx * Math.cos(s.yaw) - s.vz * Math.sin(s.yaw)) / sp : 0;
    const drop = 0.22 * (s.lunge / LUNGE_MAX) + 0.06 * s.spread + 0.04 * run;   // lower when stretching / set / running
    const standY = STAND_Y + s.y - drop + BOB * run * Math.abs(Math.sin(s.phase));
    const centre = v3(s.x, lerp(standY, SLIDE_Y, a), s.z).addScaledVector(right, s.lungeSide * LUNGE_SHIFT * s.shift);
    // (knocked by his team-mate: thrown off balance away from him, recovering)
    const bk = s.bump > 0 && s.bumpDir ? 0.4 * s.bump / BUMP_TIME : 0;
    const bf = bk ? bk * (s.bumpDir.x * Math.sin(s.yaw) + s.bumpDir.z * Math.cos(s.yaw)) : 0;
    const bs = bk ? bk * (s.bumpDir.x * Math.cos(s.yaw) - s.bumpDir.z * Math.sin(s.yaw)) : 0;
    // leaning into the run, away from a blocking leg (balance), back in a slide
    const qBody = qYaw.clone()
      .multiply(qAxis(1, 0, 0, RUN_LEAN * run * fwd + bf - SLIDE_BACK * a + (s.y > 0.05 && this.cfg?.to && this.cfg.mode === 'jump' ? ATTACK_LEAN : 0)))
      .multiply(qAxis(0, 0, 1, s.lungeSide * 0.25 * (s.lunge / LUNGE_MAX) - 0.08 * run * side - bs));
    const set = (body, pos, q) => {
      if (teleport) { body.setTranslation(pos, true); body.setRotation(q, true); }
      body.setNextKinematicTranslation(pos);
      body.setNextKinematicRotation(q);
    };
    set(this.torso, centre, qBody);
    this.bodyMesh.position.copy(centre); this.bodyMesh.quaternion.copy(qBody);
    // legs: from the hips - striding, splayed (set), one stretched out (block),
    // or feet first along the grass (slide: right leg leads, left tucked)
    const splay = STANCE_SPLAY + (SPREAD_SPLAY - STANCE_SPLAY) * s.spread;
    const air = s.y > 0.05 ? 1 : 0;
    this.legEnds = [-1, 1].map((sd, i) => {
      const ph = s.phase + (sd > 0 ? 0 : Math.PI);
      const sw = Math.sin(ph), cw = Math.cos(ph);
      const out = sd === s.lungeSide ? Math.max(splay, s.lunge) : splay * (s.lunge > 0.3 ? 0.6 : 1);
      let thighX = -THIGH_SWING * run * fwd * sw - 0.35 * air;          // (- = forward)
      let thighZ = sd * out + 0.3 * run * side * sw;
      let knee = 0.1 + 0.15 * s.spread + KNEE_FOLD * run * Math.max(0, cw * (fwd < -0.3 ? -1 : 1)) * Math.max(Math.abs(fwd), 0.4) + 0.6 * air;
      const kp = this.kickPose();
      if (kp && kp.sd === sd) { thighX = kp.thigh; knee = kp.knee; thighZ = sd * 0.1; }
      if (a > 0) {
        const lead = sd > 0;
        thighX = lerp(thighX, lead ? -1.3 : -0.45, a);
        thighZ = lerp(thighZ, sd * 0.12, a);
        knee = lerp(knee, lead ? 0.05 : 1.6, a);
      }
      const qLeg = qYaw.clone().multiply(qAxis(0, 0, 1, thighZ)).multiply(qAxis(1, 0, 0, thighX));
      const qShin = qLeg.clone().multiply(qAxis(1, 0, 0, knee));
      const hip = v3(sd * HIP_X, HIP_Y, 0).applyQuaternion(qBody).add(centre);
      const kneeP = hip.clone().addScaledVector(v3(0, -1, 0).applyQuaternion(qLeg), KNEE_Y);
      const foot = kneeP.clone().addScaledVector(v3(0, -1, 0).applyQuaternion(qShin), SHIN_LEN);
      // (the foot never below the grass: lift the whole leg if it would be)
      if (foot.y < 0.04) { const up = 0.04 - foot.y; hip.y += up; kneeP.y += up; foot.y = 0.04; }
      // (the collider: hip to boot, a straight capsule)
      const axis = hip.clone().sub(foot);
      const mid = hip.clone().add(foot).multiplyScalar(0.5);
      set(this.legs[i], mid, new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), axis.normalize()));
      this.legMeshes[i].position.copy(hip); this.legMeshes[i].quaternion.copy(qLeg);
      this.legMeshes[i].userData.shin.rotation.x = knee;
      return { foot };
    });
    // arms: swinging against the legs when running, a little out when set,
    // up when jumping, out to the side in a slide
    const armOut = 0.18 + SPREAD_ARMS * s.spread * (1 - a) + 0.6 * air + 0.9 * a;
    this.arms.forEach((arm, i) => {
      const sd = i === 0 ? -1 : 1;
      const swing = ARM_SWING * run * fwd * Math.sin(s.phase + (sd > 0 ? Math.PI : 0));   // (+ = forward)
      const shoulder = v3(sd * SHOULDER_OUT, SHOULDER_UP, 0).applyQuaternion(qBody).add(centre);
      const dir = v3(sd * Math.sin(armOut), -Math.cos(armOut), 0.12).normalize().applyQuaternion(qAxis(1, 0, 0, -swing)).applyQuaternion(qBody);
      const mid = shoulder.clone().addScaledVector(dir, ARM_HALF + ARM_R);
      const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), dir);
      set(arm, mid, q);
      this.armMeshes[i].position.copy(mid); this.armMeshes[i].quaternion.copy(q);
    });
  }
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, k) { return a + (b - a) * k; }
function qAxis(x, y, z, ang) { return new THREE.Quaternion().setFromAxisAngle(v3(x, y, z), ang); }
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

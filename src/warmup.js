// The WARM-UP: a guided training session on the training ground (user: "the
// warm up... 'stretch your legs', do this... basic tasks like running, jumping,
// sliding, moving legs before a ball is introduced... then someone will be
// ready before they come into the levels").
// Each step is a small task that is checked from what the player really does
// (controller / ragdoll state), with a line of football-coach patter and the
// buttons to use. D-pad → skips a step, ← starts it again, ↑ goes back one.
import * as THREE from 'three';

// ctx: { player, controller, ball, deliveries, goals(), touchPart(), ballToFeet(),
//        parkBall(), playIn(name), showCone / hideCone, showHurdle / hideHurdle,
//        raw (this frame's input, as read) }
export const STEPS = [
  // ---- get moving (MOVE) ----
  { part: 'GET MOVING', layer: 'walk', title: 'Light jog', coach: 'Easy does it - jog over to the cone.',
    how: 'Left stick: run. A little push walks, all the way jogs.',
    init(v, c) { v.cone = cone(c, 5, -3); },
    check(v, c) { return dist(c.player.pelvisPos, v.cone) < 0.9; } },
  { part: 'GET MOVING', layer: 'walk', title: 'Turn and face', coach: 'Turn round and face me - I\'m behind you.',
    how: 'Right stick: the way you face. Pull it down to face the camera.',
    check(v, c, dt) { return hold(v, dt, Math.abs(Math.abs(wrap(c.controller.heading)) - Math.PI) < 0.45, 0.4); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Back-pedal', coach: 'Now keep facing me and back-pedal towards the goal.',
    how: 'Keep facing the camera (right stick down) and push the left stick up.',
    check(v, c, dt) {
      const vz = c.player.parts.pelvis.body.linvel().z;
      return hold(v, dt, Math.abs(Math.abs(wrap(c.controller.heading)) - Math.PI) < 0.8 && vz < -1, 1.0);
    } },
  { part: 'GET MOVING', layer: 'walk', title: 'Strides', coach: 'Open your legs up - a proper sprint across the pitch.',
    how: 'Push BOTH sticks left: right stick = face left, left stick = run left. Keep them pushed to build up to a sprint.',
    // (facing the way you run: heading +PI/2 = left)
    check(v, c, dt) { return hold(v, dt, speed(c) > 4.2 && Math.abs(wrap(c.controller.heading - Math.PI / 2)) < 0.6, 0.3); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Face the goal', coach: 'Turn back round and face the goal - away from me.',
    how: 'Right stick up: face the goal. (Facing the goal, right on the stick is your right.)',
    check(v, c, dt) { return hold(v, dt, Math.abs(wrap(c.controller.heading)) < 0.35, 0.4); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Jumps', coach: 'Three jumps on the spot. Bigger each time!',
    how: 'X: jump. Hold it longer before letting go to jump higher.',
    check(v, c) { return count(v, c.controller.inJump, 3); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Coil and spring', coach: 'Squat right down... and spring up out of it.',
    how: 'Hold X until you\'re right down in the squat, then let go.',
    check(v, c) { if (c.controller.crouch > 0.95) v.coiled = true; return v.coiled && c.player.airborne; } },
  { part: 'GET MOVING', layer: 'walk', title: 'Hurdle', coach: 'Over the hurdle - get those feet up!',
    how: 'Run at the bar and jump (X - hold it for height). A running jump goes higher. Both feet have to clear it.',
    init(v, c) {
      const p = c.player.pelvisPos;
      v.bar = { x: p.x, z: p.z - 3 };
      c.showHurdle(v.bar, HURDLE_H);
      v.side = Math.sign(p.z - v.bar.z);
    },
    check(v, c) {
      // crossing the bar's line within its width: both feet higher than it?
      const p = c.player.pelvisPos, side = Math.sign(p.z - v.bar.z);
      const fl = c.player.parts.footL.body.translation().y, fr = c.player.parts.footR.body.translation().y;
      if (side !== v.side && side !== 0) {
        v.side = side;
        if (Math.abs(p.x - v.bar.x) < HURDLE_W / 2 + 0.3) {
          if (Math.min(fl, fr) > HURDLE_H - 0.05 || v.clear) return true;
          v.msg = 'Clipped it - turn round and go again'; v.msgT = 2.5;
        }
      }
      // (feet over the bar height near it counts too - the step can be a frame late)
      v.clear = Math.abs(p.z - v.bar.z) < 0.6 && Math.min(fl, fr) > HURDLE_H - 0.05;
      return false;
    } },
  // ---- stretch your legs (R1 LEGS) ----
  { part: 'STRETCH YOUR LEGS', layer: 'legs', title: 'Leg swings', coach: 'Stretch those hamstrings - swing your left leg up in front.',
    how: 'Hold R1: now each stick moves a leg. Left stick up = left leg up.',
    check(v, c, dt) { return hold(v, dt, c.controller.layer === 'legs' && c.player.pose.hipL.x > 0.9, 0.3); } },
  { part: 'STRETCH YOUR LEGS', layer: 'legs', title: 'Open the hips', coach: 'Other leg - open it out to the side, like a side volley.',
    how: 'Hold R1 and push the right stick out to the right.',
    check(v, c, dt) { return hold(v, dt, c.controller.layer === 'legs' && c.player.pose.hipR.z > 0.6, 0.3); } },
  { part: 'STRETCH YOUR LEGS', layer: 'legs', title: 'Knee snaps', coach: 'Three quick knee snaps - that\'s your kicking muscle.',
    how: 'Hold R1, squeeze R2 (or L2) to bend the knee, let go to snap it straight.',
    check(v, c) { return snaps(v, c) >= 3; } },
  // ---- loosen up (L1 BODY) ----
  { part: 'LOOSEN UP', layer: 'body', title: 'Lean', coach: 'Rock forward onto your toes, then back onto your heels. Don\'t fall over!',
    how: 'Hold L1: the left stick leans your whole body.',
    check(v, c) {
      const f = c.controller.bodyLean?.f ?? 0;
      if (c.controller.layer === 'body' && f > 0.2) v.fwd = true;
      if (c.controller.layer === 'body' && f < -0.15) v.back = true;
      v.prog = (v.fwd ? 0.5 : 0) + (v.back ? 0.5 : 0);
      return v.fwd && v.back && !c.controller.down;
    } },
  { part: 'LOOSEN UP', layer: 'body', title: 'Nod', coach: 'Get the neck going - three nods, like heading a ball.',
    how: 'Hold L1 and flick the right stick up: that\'s your header.',
    check(v, c) { return count(v, c.raw.body && c.raw.ry < -0.6, 3); } },
  // ---- in the air (L1 in a jump) ----
  { part: 'IN THE AIR', layer: 'body', title: 'Lean in the air', coach: 'Jump, and throw yourself forward in the air - like a diving header.',
    how: 'X to jump, then hold L1 and push the left stick up while you\'re in the air. Land it if you can - △ if not!',
    check(v, c, dt) { return hold(v, dt, c.player.airborne && c.controller.layer === 'body' && tilt(c) > 0.6, 0.1); } },
  { part: 'IN THE AIR', layer: 'body', title: 'Lean back', coach: 'Now the other way - jump and lean right back. That\'s the start of an overhead kick.',
    how: 'X to jump, hold L1 and pull the left stick down in the air.',
    check(v, c, dt) { return hold(v, dt, c.player.airborne && c.controller.layer === 'body' && tilt(c) > 0.6 && fwdTilt(c) < 0, 0.1); } },
  // ---- sharpen up ----
  { part: 'SHARPEN UP', layer: 'body', title: 'Slide', coach: 'Get some speed up and slide in!',
    how: 'Run, then hold L1 and pull the left stick back.',
    check(v, c) { return !!c.controller.slide; } },
  { part: 'SHARPEN UP', layer: 'body', title: 'Dive', coach: 'Now dive - flat out, like a diving header. Then get up.',
    how: 'Run, hold L1 and push the left stick forward. △ gets you back up.',
    check(v, c) {
      if (c.controller.dive) v.dived = true;
      return v.dived && !c.controller.dive && !c.controller.down && c.controller.getUp <= 0 && c.player.headHeight > 1.4;
    } },
  // ---- ball work ----
  { part: 'BALL WORK', layer: 'walk', title: 'Find the net', coach: 'Ball\'s out. Put one in the net - nice and firm.',
    how: 'R2 / L2: kick with that foot. Hold it longer (or squeeze hard) for more power.',
    ball: 'feet', check(v, c) { return c.goals() > v.goals0; } },
  // (user: the ball steps were harder than a lot of the levels - they run at 25%
  // game speed (`speed`), and the volley puts you exactly where you can hit it)
  { part: 'BALL WORK', layer: 'body', title: 'Header', coach: 'I\'ll cross one in, nice and slow - attack it with your head.',
    how: 'Get under the ball, hold L1 and flick the right stick up as it arrives.',
    ball: 'Header', speed: 0.25, check(v, c) { return c.touchPart() === 'head'; } },
  // (the timing ring and the volley were two steps - user: "so similar, get rid of
  // one and have a neat 20")
  { part: 'BALL WORK', layer: 'legs', title: 'Volley', coach: 'You\'re in the right spot. Leg out, and let go as the ring closes onto the ball.',
    how: 'Hold R1, push the left stick left (leg out to the side), squeeze L2. A white ring = in reach: it shrinks onto the ball - let go the moment it closes (green = in time).',
    ball: 'Side volley', at: { x: 1.2, z: -6 }, speed: 0.25, check(v, c) {
      const held = Math.max(c.raw?.l2 ?? 0, c.raw?.r2 ?? 0) > 0.1;
      if (held) v.cue = c.cue();
      else if (v.was && v.cue) {   // just let go: how did it look a step ago?
        const q = v.cue;
        v.msg = !q.reach ? 'Out of reach - push the leg out towards the ball' : q.now ? 'Spot on!' : q.left > q.open ? `Early by ${(q.left - q.open).toFixed(2)} s - wait for the ring to close` : 'A touch late';
        v.msgT = 2.5; v.cue = null;
      }
      v.was = held;
      const p = c.touchPart();
      return !!p && /^(foot|shin)/.test(p) && !c.deliveries.live?.bounced;
    } },
  // ---- IN GOAL (user: "the level 20 tutorial... added to the end of the regular
  // tutorial once you've reached there"): only once the keeper levels (21+) are open
  // (ctx.keeperOpen). keeper = you're in goal; shot = a fixed, slow shot from the striker ----
  { part: 'IN GOAL', layer: 'walk', keeper: true, title: 'Gloves on', coach: 'In goal now. Shuffle across to each post and back - stay low, stay square.',
    how: 'Left stick = a squatted side-step. No running in goal.',
    init(v, c) { v.x0 = c.player.pelvisPos.x; },
    check(v, c) {
      const x = c.player.pelvisPos.x;
      if (x < -2) v.left = true; if (x > 2) v.right = true;
      v.prog = ((v.left ? 1 : 0) + (v.right ? 1 : 0)) / 2; v.count = `${(v.left ? 1 : 0) + (v.right ? 1 : 0)} / 2 posts`;
      return v.left && v.right;
    } },
  { part: 'IN GOAL', layer: 'legs', keeper: true, title: 'Hands', coach: 'Hold R1 - the sticks are your arms now. Both hands up high, like a ball over your head.',
    how: 'R1 + both sticks up. Let go of R1 and the arms come back to the ready position.',
    check(v, c, dt) { const h = c.hands(); return hold(v, dt, h.L.y > 1.72 && h.R.y > 1.72, 0.5); } },   // (full stretch in the ready squat ~1.8 m)
  { part: 'IN GOAL', layer: 'legs', keeper: true, title: 'Reach for the bar', coach: 'Jump and touch the crossbar height - arms up as you go.',
    how: 'X to jump. In the air the sticks are your arms anyway - push them up.',
    check(v, c) { const h = c.hands(); if (Math.max(h.L.y, h.R.y) > 2.35) return true; v.prog = Math.min(1, Math.max(0, (Math.max(h.L.y, h.R.y) - 1.6) / 0.75)); return false; } },
  { part: 'IN GOAL', layer: 'body', keeper: true, title: 'Dive', coach: 'Now a proper dive. Lean that way, coil, and spring - full length.',
    how: 'Hold L1, push the left stick left or right, hold X a moment, let go. △ gets you back up.',
    init(v, c) { v.x0 = c.player.pelvisPos.x; },
    check(v, c) {
      if (c.controller.ks?.fly > 0) v.flew = true;
      const dx = Math.abs(c.player.pelvisPos.x - v.x0);
      if (v.flew) v.prog = Math.min(1, dx / 1.8);
      return v.flew && dx > 1.8 && c.player.pelvisPos.y < 0.5;
    } },
  { part: 'IN GOAL', layer: 'body', keeper: true, title: 'Low dive', coach: 'Down at the bottom corner - get a glove on the grass, quick.',
    how: 'L1 + left stick down-left or down-right (towards the corner), a tap of X, let go.',
    init(v, c) { v.x0 = c.player.pelvisPos.x; },
    check(v, c) {
      const h = c.hands(), dx = Math.abs(c.player.pelvisPos.x - v.x0);
      return dx > 0.9 && Math.min(h.L.y, h.R.y) < 0.25;
    } },
  { part: 'IN GOAL', layer: 'legs', keeper: true, title: 'Catch', coach: 'I\'ll knock one at you, nice and slow. Catch it - and hold on to it.',
    how: 'Hold R1 for your hands (gloves up with the sticks), then squeeze L2 + R2 as it reaches your gloves - and keep holding until you\'re settled.',
    speed: 0.4, shot: { spot: { x: 0.4, z: 2 }, target: { x: 0, y: 1.0, z: -11 }, speed: 13 },
    check(v, c) { return !!c.keeperShot()?.caught; } },
  { part: 'IN GOAL', layer: 'body', keeper: true, title: 'Save', coach: 'Last one - this one\'s going in the corner. Get across and keep it out.',
    how: 'Dive at it (L1 + stick + X). In the air your sticks are your arms: tip it round the post, push it wide, or catch it (L2 + R2).',
    speed: 0.4, shot: { spot: { x: -3, z: 6 }, target: { x: 2.0, y: 0.75, z: -11 }, speed: 16 },
    check(v, c) { const s = c.keeperShot(); return s?.result === 'SAVED!' || !!s?.caught; } },
];

const HURDLE_H = 0.45, HURDLE_W = 2.4;   // m
// how far the hips are tipped from upright (rad), and which way (+ = forwards, -z)
const pelvisUp = (c) => { const q = c.player.parts.pelvis.body.rotation(); return new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)); };
const tilt = (c) => Math.acos(Math.max(-1, Math.min(1, pelvisUp(c).y)));
const fwdTilt = (c) => { const u = pelvisUp(c), h = c.controller.heading; return -(u.x * Math.sin(h) + u.z * Math.cos(h)); };
export function makeHurdle(scene) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), red = new THREE.MeshStandardMaterial({ color: 0xe03a2a, roughness: 0.5 });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 8), white); post.position.set(s * HURDLE_W / 2, 0.5, 0); g.add(post);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.5), white); foot.position.set(s * HURDLE_W / 2, 0.02, 0); g.add(foot);
  }
  // red-and-white bar (looks only: no collider - clipping it just doesn't count)
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, HURDLE_W / 6, 8), i % 2 ? white : red);
    seg.rotation.z = Math.PI / 2; seg.position.set(-HURDLE_W / 2 + (i + 0.5) * HURDLE_W / 6, 0, 0); seg.name = 'bar'; g.add(seg);
  }
  g.traverse((m) => { m.castShadow = true; });
  g.visible = false; scene.add(g);
  g.show = (at, h) => { g.position.set(at.x, 0, at.z); g.children.filter((m) => m.name === 'bar').forEach((m) => { m.position.y = h; }); g.visible = true; };
  return g;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const speed = (c) => { const v = c.player.parts.pelvis.body.linvel(); return Math.hypot(v.x, v.z); };
// true once `cond` has held for `t` seconds (shows as progress)
function hold(v, dt, cond, t) { v.held = cond ? (v.held ?? 0) + dt : 0; v.prog = Math.min(1, v.held / t); return v.held >= t; }
// rising edges of `cond`, n needed
function count(v, cond, n) { if (cond && !v.was) v.n = (v.n ?? 0) + 1; v.was = cond; v.prog = Math.min(1, (v.n ?? 0) / n); v.count = `${v.n ?? 0} / ${n}`; return (v.n ?? 0) >= n; }
function snaps(v, c) {
  v.seen ??= {}; v.n ??= 0;
  for (const leg of ['L', 'R']) {
    const s = c.controller.snap?.[leg];
    if (s && s !== v.seen[leg] && c.controller.layer === 'legs') v.n++;
    v.seen[leg] = s;
  }
  v.prog = Math.min(1, v.n / 3); v.count = `${v.n} / 3`;
  return v.n;
}
const coneGeo = new THREE.ConeGeometry(0.2, 0.45, 16), coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.5 });
function cone(c, dx, dz) {
  const p = c.player.pelvisPos, at = { x: p.x + dx, z: p.z + dz };
  c.showCone(at);
  return at;
}
export function makeCone(scene) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(coneGeo, coneMat); m.position.y = 0.225; m.castShadow = true; g.add(m);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.85, 40), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.8 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; g.add(ring);
  g.visible = false; scene.add(g);
  return g;
}

export class WarmUp {
  constructor(ctx) { this.ctx = ctx; this.i = 0; this.v = {}; this.doneT = -1; this.finished = false; this.redo = 0; }
  get step() { return STEPS[this.i]; }
  // how many steps there are for you: the IN GOAL part once the keeper levels are open
  get total() { return this.ctx.keeperOpen() ? STEPS.length : STEPS.findIndex((s) => s.keeper); }
  get keeperFrom() { return STEPS.findIndex((s) => s.keeper); }
  start(i = 0) {
    this.i = Math.max(0, Math.min(this.total - 1, i));
    this.finished = false;
    this.begin();
  }
  begin() {
    const c = this.ctx, st = this.step;
    c.inGoal(!!st.keeper);   // (before the step's init: it puts you on your line)
    this.v = { goals0: c.goals() }; this.doneT = -1; this.redo = 0;
    c.hideCone(); c.hideHurdle();
    // (in goal the setup puts you on your line first; outfield steps as they always were)
    if (st.keeper) { this.setupBall(); st.init?.(this.v, c); } else { st.init?.(this.v, c); this.setupBall(); }
  }
  setupBall() {
    const c = this.ctx, st = this.step;
    if (st.keeper) c.keeperSetup(st.shot ?? null);
    else if (!st.ball) c.parkBall();
    else if (st.ball === 'feet') c.ballToFeet();
    else c.playIn(st.ball, st.at);
  }
  next() {
    if (this.i < this.total - 1) this.start(this.i + 1);
    else { this.finished = true; this.ctx.hideCone(); this.ctx.hideHurdle(); this.ctx.parkBall(); this.ctx.onFinish?.(this.total); }
  }
  // per physics step
  update(dt) {
    if (this.finished) return;
    const c = this.ctx, st = this.step;
    if (this.doneT >= 0) { if ((this.doneT += dt) > 1.2) this.next(); return; }
    // (user: "if you fall over near the start it doesn't tell you how to get back up")
    if (c.controller.down && !(c.controller.getUp > 0)) { this.v.msg = "You're down - press △ to get up"; this.v.msgT = 0.3; }
    if (st.check(this.v, c, dt)) { this.doneT = 0; this.v.prog = 1; return; }
    // a keeper shot that's over without doing the job: the same one again
    if (st.shot) {
      const s = c.keeperShot();
      this.redo = s?.result && !c.holding() ? this.redo + dt : 0;
      if (this.redo > 1.6) { this.redo = 0; this.setupBall(); this.v.msg = s.result === 'GOAL' ? 'Beaten - here it comes again' : 'Again - catch this one'; this.v.msgT = 2; }
    }
    // ball steps: a new ball when this one's gone (no need to press anything)
    if (st.ball) {
      const b = c.ball.pos, pp = c.player.pelvisPos, live = c.deliveries.live;
      const away = Math.hypot(b.x - pp.x, b.z - pp.z);
      const over = st.ball === 'feet' ? (away > 14 || (c.ball.speed < 0.4 && away > 2.5) || b.y < -1) : (!live && c.deliveries.attempt?.expired) || away > 18 || b.y < -1;
      this.redo = over ? this.redo + dt : 0;
      if (this.redo > 1.3) { this.redo = 0; this.v.goals0 = c.goals(); this.setupBall(); this.v.msg = st.ball === 'feet' ? 'New ball - at your feet' : 'Here comes another one'; this.v.msgT = 2; }
    }
    if (this.v.msgT > 0 && (this.v.msgT -= dt) <= 0) this.v.msg = null;
  }
}

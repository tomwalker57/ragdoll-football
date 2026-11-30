// The WARM-UP: a guided training session on the training ground (user: "the
// warm up... 'stretch your legs', do this... basic tasks like running, jumping,
// sliding, moving legs before a ball is introduced... then someone will be
// ready before they come into the levels").
// Each step is a small task that is checked from what the player really does
// (controller / ragdoll state), with a line of football-coach patter and the
// buttons to use. D-pad → skips a step, ← starts it again, ↑ goes back one.
import * as THREE from 'three';

// ctx: { player, controller, ball, deliveries, goals(), touchPart(), ballToFeet(),
//        parkBall(), playIn(name), raw (this frame's input, as read) }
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
  { part: 'GET MOVING', layer: 'walk', title: 'Strides', coach: 'Open your legs up - a proper sprint, keep going straight.',
    how: 'Push the left stick all the way and hold it: you build up to a sprint.',
    check(v, c, dt) { return hold(v, dt, speed(c) > 4.2, 0.3); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Jumps', coach: 'Three jumps on the spot. Bigger each time!',
    how: 'X: jump. Hold it longer before letting go to jump higher.',
    check(v, c) { return count(v, c.controller.inJump, 3); } },
  { part: 'GET MOVING', layer: 'walk', title: 'Coil and spring', coach: 'Squat right down... and spring up out of it.',
    how: 'Hold X until you\'re right down in the squat, then let go.',
    check(v, c) { if (c.controller.crouch > 0.95) v.coiled = true; return v.coiled && c.player.airborne; } },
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
  { part: 'BALL WORK', layer: 'body', title: 'Header', coach: 'I\'ll cross one in - attack it with your head.',
    how: 'Get under the ball, hold L1 and flick the right stick up as it arrives.',
    ball: 'Header', check(v, c) { return c.touchPart() === 'head'; } },
  { part: 'BALL WORK', layer: 'walk', title: 'Volley', coach: 'Waist high this time - hit it before it lands.',
    how: 'Line up beside it, hold R2 and let go as it arrives. (R1 + stick out for a side volley.)',
    ball: 'Side volley', check(v, c) { const p = c.touchPart(); return !!p && /^(foot|shin)/.test(p) && !c.deliveries.live?.bounced; } },
];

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
  start(i = 0) {
    this.i = Math.max(0, Math.min(STEPS.length - 1, i));
    this.finished = false;
    this.begin();
  }
  begin() {
    const c = this.ctx, st = this.step;
    this.v = { goals0: c.goals() }; this.doneT = -1; this.redo = 0;
    c.hideCone();
    st.init?.(this.v, c);
    this.setupBall();
  }
  setupBall() {
    const c = this.ctx, st = this.step;
    if (!st.ball) c.parkBall();
    else if (st.ball === 'feet') c.ballToFeet();
    else c.playIn(st.ball);
  }
  next() { if (this.i < STEPS.length - 1) this.start(this.i + 1); else { this.finished = true; this.ctx.hideCone(); this.ctx.parkBall(); } }
  // per physics step
  update(dt) {
    if (this.finished) return;
    const c = this.ctx, st = this.step;
    if (this.doneT >= 0) { if ((this.doneT += dt) > 1.2) this.next(); return; }
    if (st.check(this.v, c, dt)) { this.doneT = 0; this.v.prog = 1; return; }
    // ball steps: a new ball when this one's gone (no need to press anything)
    if (st.ball) {
      const b = c.ball.pos, pp = c.player.pelvisPos, live = c.deliveries.live;
      const away = Math.hypot(b.x - pp.x, b.z - pp.z);
      const over = st.ball === 'feet' ? (away > 14 || (c.ball.speed < 0.4 && away > 2.5) || b.y < -1) : (!live && c.deliveries.attempt?.expired) || away > 18 || b.y < -1;
      this.redo = over ? this.redo + dt : 0;
      if (this.redo > 1.3) { this.redo = 0; this.v.goals0 = c.goals(); this.setupBall(); }
    }
  }
}

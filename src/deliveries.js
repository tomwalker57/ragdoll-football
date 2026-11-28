// Deliveries: the balls played in for you to finish (milestone 4).
// Each situation launches the ball so it arrives at a chosen point after a
// chosen time, with the ball's air drag accounted for. In easy mode the
// predicted flight is drawn (a line, plus a ring where you should meet it and a
// mark where it would land), the camera frames the ball, the game eases into
// slow motion as it arrives, and headers are nudged towards the goal.
import * as THREE from 'three';
import { BALL_R, BALL_DRAG } from './ball.js';

const G = 9.81;

// Positions are relative to the player, in world directions: -z = towards the
// goal, +x = the right wing (as seen from behind, the default camera).
// Fixed, preset situations - exactly the same every time. All positions are
// in world metres: x = across the pitch (+ = right wing as seen from behind),
// z = towards the goal is negative (goal line at z = -11, spawn / penalty spot
// at 0). player: where you're put, facing the goal. start: where the ball is
// played from. target: where (and how high) it arrives - you have to move
// there (the ghost ball shows it). T: seconds in the air.
export const SITUATIONS = [
  {
    name: 'Header', desc: 'cross from the right wing - step across and meet it at head height',
    player: { x: 1, z: -5 }, start: { x: 15, y: 0.3, z: -8 }, target: { x: 0, y: 1.65, z: -6 }, T: 1.5,
  },
  {
    name: 'Side volley', desc: 'cross from the left wing, waist high - open your hip to it',
    player: { x: -0.5, z: -4.8 }, start: { x: -15, y: 0.3, z: -8 }, target: { x: 0.5, y: 0.8, z: -6 }, T: 1.65,
  },
  {
    name: 'Overhead kick', desc: 'back to goal, the ball drops towards you - over your head into the net',
    player: { x: 0, z: -6.2, yaw: Math.PI }, start: { x: 3, y: 0.3, z: 10 }, target: { x: 0.3, y: 1.35, z: -5.2 }, T: 2.2,
  },
  {
    name: 'Low cross', desc: 'low across the six-yard box - run on and slide or dive onto it',
    player: { x: 0, z: -2.5 }, start: { x: 13, y: 0.15, z: -10 }, target: { x: 0, y: 0.3, z: -6.5 }, T: 1.45,
  },
  {
    name: 'Diving header', desc: 'chest-high across the six-yard box - run on and dive to head it',
    player: { x: 0, z: -2.5 }, start: { x: 13, y: 0.4, z: -10 }, target: { x: 0, y: 1.0, z: -6.5 }, T: 1.45,
  },
  {
    name: 'Knock-down', desc: 'headed down to bounce in front of you - half-volley it',
    player: { x: 0, z: 0 }, start: { x: -0.7, y: 3.2, z: -6 }, target: { x: -1, y: BALL_R, z: -2.5 }, T: 1.3,
  },
];

const FLIGHT_SLOW = 0.85;    // easy mode: game speed multiplier for the whole flight (time to plan and move)...
const SLOWMO = 0.65;         // ...and a bit slower as the ball arrives (not too slow: the legs feel sluggish)
const SCORE_WINDOW = 2.0;    // s after the ball's arrival time by which it must be in the net
const LINE_BOUNCES = 2;     // the flight line carries on through this many bounces
const BOUNCE_UP = 0.6;       // (prediction) height kept per bounce...
const BOUNCE_KEEP = 0.8;     // ...and pace kept along the grass
const SLOWMO_DIST = 3.2;     // m from the head where slow motion starts...
const SLOWMO_EASE = 4;       // 1/s: how quickly it eases in / out
const TOUCH_TOLERANCE = 0.25; // m off the predicted path = someone touched it
const HEADER_AIM = 0.4;      // easy mode: a header's direction is bent this fraction of the way to goal
const HEADER_AIM_HEIGHT = 1.0; // m: ...aiming at about this height in the middle of the goal
const HEADER_KEEP = 0.6;     // easy mode: a header keeps at least this much of the cross's speed

// Launch velocity that reaches `dp` after T seconds with linear damping k:
// d = v0 (1 - e^-kT)/k sideways; vertically with gravity added.
function launchVelocity(dp, T) {
  const k = BALL_DRAG, f = (1 - Math.exp(-k * T)) / k;
  return { x: dp.x / f, y: (dp.y + (G * T) / k) / f - G / k, z: dp.z / f };
}
// Ball position t seconds after launch (same model)
function flightPos(p0, v0, t) {
  const k = BALL_DRAG, e = (1 - Math.exp(-k * t)) / k;
  return {
    x: p0.x + v0.x * e,
    y: p0.y + (v0.y + G / k) * e - (G / k) * t,
    z: p0.z + v0.z * e,
  };
}

export class Deliveries {
  constructor(scene, ball, player, goal) {
    this.ball = ball;
    this.player = player;
    this.goal = goal;             // { z, halfWidth, height }
    this.index = 0;               // selected situation
    this.easy = true;             // flight line, slow-mo, header aim help
    this.live = null;             // the delivery in flight
    this.slowmo = 1;
    this.headedAt = -1;

    // predicted flight: line + "meet it here" ring + landing mark
    this.lineGeo = new THREE.BufferGeometry();
    this.line = new THREE.Line(this.lineGeo, new THREE.LineDashedMaterial({
      color: 0xfff27a, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.9, depthTest: false,
    }));
    this.line.renderOrder = 10;
    // a see-through "ghost ball" where the ball will be when it reaches you
    this.meet = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.45, depthTest: false }));
    this.meet.renderOrder = 11;
    this.land = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.24, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }));
    this.land.rotation.x = -Math.PI / 2;
    for (const m of [this.line, this.meet, this.land]) { m.visible = false; scene.add(m); }
  }

  get situation() { return SITUATIONS[this.index]; }

  select(delta) {
    this.index = (this.index + delta + SITUATIONS.length) % SITUATIONS.length;
    return this.situation;
  }

  // Play the selected situation's ball in (the caller has already put the
  // player at sit.player)
  launch() {
    const sit = this.situation;
    const target = { ...sit.target }, p0 = { ...sit.start };
    const v0 = launchVelocity({ x: target.x - p0.x, y: target.y - p0.y, z: target.z - p0.z }, sit.T);
    this.ball.place(p0.x, p0.y, p0.z, v0);
    this.live = { p0, v0, T: sit.T, target, t: 0, touched: false, headed: false };
    // the goal only counts if it's in within SCORE_WINDOW s of the ball's arrival
    // (first time finishes - no controlling it and walking it in)
    this.attempt = { t: 0, deadline: sit.T + SCORE_WINDOW, expired: false, scored: false };

    // draw the predicted flight all the way: through the first landing and on
    // through a couple of bounces (each bounce loses height and some pace)
    const pts = [];
    let landPt = null;
    let pos = { ...p0 }, vel = { ...v0 };
    const dt = 1 / 60, k = BALL_DRAG;
    for (let t = 0, bounces = 0; t <= sit.T + 4 && bounces <= LINE_BOUNCES; t += dt) {
      pts.push(new THREE.Vector3(pos.x, pos.y, pos.z));
      vel = { x: vel.x * Math.exp(-k * dt), y: vel.y * Math.exp(-k * dt) - G * dt, z: vel.z * Math.exp(-k * dt) };
      pos = { x: pos.x + vel.x * dt, y: pos.y + vel.y * dt, z: pos.z + vel.z * dt };
      if (pos.y < BALL_R && vel.y < 0) {
        if (!landPt) landPt = { ...pos };
        pos.y = BALL_R;
        vel = { x: vel.x * BOUNCE_KEEP, y: -vel.y * BOUNCE_UP, z: vel.z * BOUNCE_KEEP };
        bounces++;
        if (vel.y < 0.6) break; // rolling from here
      }
    }
    // (a fresh geometry every time: three.js's setFromPoints reuses the old
    // buffer, so a shorter path kept the tail of the previous one - the line
    // seemed to "turn sharply towards the goal")
    this.lineGeo.dispose();
    this.lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    this.line.geometry = this.lineGeo;
    this.line.computeLineDistances();
    this.meet.position.set(target.x, target.y, target.z);
    if (landPt) this.land.position.set(landPt.x, 0.01, landPt.z);
    this.land.visible = !!landPt && this.easy;
    this.line.visible = this.meet.visible = this.easy;
  }

  clear() {
    this.live = null;
    this.line.visible = this.meet.visible = this.land.visible = false;
  }

  // Call every physics step (dt = simulated seconds)
  step(dt) {
    const at = this.attempt;
    if (at && !at.expired) { at.t += dt; if (at.t > at.deadline) at.expired = true; }
    const d = this.live;
    let wantSlow = 1;
    if (d) {
      d.t += dt;
      const b = this.ball.pos;
      const sp = this.ball.speed;
      if (!d.touched) {
        let touch = false;
        if (!d.bounced) {
          const p = flightPos(d.p0, d.v0, d.t);
          if (b.y < BALL_R + 0.02 && Math.hypot(b.x - p.x, b.z - p.z) < TOUCH_TOLERANCE * 2) {
            d.bounced = true; // hit the grass (a knock-down is meant to): keep going (line stays)
          } else if (Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) > TOUCH_TOLERANCE) touch = true;
        } else if (sp - (d.prevSpeed ?? sp) > 1.5) touch = true; // after the bounce: a sudden speed-up = struck
        if (touch) {
          d.touched = true;
          d.touchT = d.t;
          this.line.visible = this.meet.visible = this.land.visible = false;
          if (this.easy) this.headerHelp();
        }
      }
      d.prevSpeed = sp;
      // slow motion while the ball is arriving (and just after the touch)
      const head = this.player.parts.head.body.translation();
      const dist = Math.hypot(b.x - head.x, b.y - head.y, b.z - head.z);
      if (this.easy && (!d.touched || d.t - d.touchT < 0.35)) wantSlow = dist < SLOWMO_DIST ? SLOWMO : FLIGHT_SLOW;
      // the delivery is over a while after it's been touched or has landed
      if ((d.touched && d.t - d.touchT > 1.5) || d.t > d.T + 3) this.clear();
      else if (d.bounced && !d.touched && d.t > d.T + 2.5) this.clear(); // bounced away untouched
    }
    this.slowmo += (wantSlow - this.slowmo) * Math.min(1, dt * SLOWMO_EASE / Math.max(0.2, this.slowmo));
  }

  // Easy mode: a ball that comes off the head is bent part of the way towards
  // the middle of the goal (speed kept). Real headers are hard to aim.
  headerHelp() {
    const d = this.live;
    const b = this.ball.pos, head = this.player.parts.head.body.translation();
    if (Math.hypot(b.x - head.x, b.y - head.y, b.z - head.z) > 0.5) return; // not a header
    const v = this.ball.vel;
    const aimX = 0 - b.x, aimZ = this.goal.z - b.z, dist = Math.hypot(aimX, aimZ);
    if (aimZ > -1) return; // goal isn't in front of the ball
    // pace: a header redirects the cross, keeping much of its speed
    const k = BALL_DRAG, e = Math.exp(-k * d.touchT);
    const vin = { x: d.v0.x * e, z: d.v0.z * e, y: (d.v0.y + G / k) * e - G / k };
    const incoming = Math.hypot(vin.x, vin.y, vin.z);
    const speed = Math.max(Math.hypot(v.x, v.y, v.z), HEADER_KEEP * incoming);
    // direction: bent most of the way towards the middle of the goal, ~1 m up
    const hs0 = Math.hypot(v.x, v.z) || 1;
    const cur = Math.atan2(v.x, v.z), tgt = Math.atan2(aimX, aimZ);
    const ang = cur + Math.atan2(Math.sin(tgt - cur), Math.cos(tgt - cur)) * HEADER_AIM;
    const pitchNow = Math.atan2(v.y, hs0);
    const tt = dist / Math.max(4, speed);
    const pitchWant = Math.atan2(((HEADER_AIM_HEIGHT - b.y) / tt + 0.5 * G * tt), speed);
    const pitch = pitchNow + (pitchWant - pitchNow) * HEADER_AIM;
    const hs = Math.cos(pitch) * speed;
    this.ball.body.setLinvel({ x: Math.sin(ang) * hs, y: Math.sin(pitch) * speed, z: Math.cos(ang) * hs }, true);
    d.headed = true;
  }

  // Camera help: while a delivery is coming in, where to look and how far back
  framing() {
    const d = this.live;
    if (!d || d.touched) return null;
    const b = this.ball.pos, pp = this.player.pelvisPos;
    const dx = b.x - pp.x, dz = b.z - pp.z, dist = Math.hypot(dx, dz);
    return { ball: b, dist, side: Math.sign(dx) };
  }
}

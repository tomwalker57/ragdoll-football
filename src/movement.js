// Assisted movement: while the move button is held, the legs run an automatic
// stepping cycle and a gentle push carries the body in the stick direction.
// Let go of the button and the legs are back under full manual control.

import { STANCE } from './ragdoll.js';
import { ATTRIBUTES as A } from './attributes.js';

// Speed follows the stick: walk up to JOG_FROM, then a jog. Holding the stick
// fully in a straight line builds momentum towards a sprint; turning sharply or
// easing off loses it. Speeds come from the player's attributes.
const JOG_FROM = 0.75;
// Real runners: ~1.4-1.6 strides per second per leg, with long strides
const STEP_HZ = [1.0, 1.45, 1.6];  // strides per second per leg [walk, jog, sprint]
const STRIDE = [0.4, 0.5, 0.6];    // hip swing (rad) [walk, jog, sprint] - the knee adds the rest
const MOMENTUM_BUILD = 0.45;       // per second (x acceleration attribute): ~2 s to full sprint
const MOMENTUM_LOSE = 0.8;         // per second when easing off
const MOMENTUM_TURN_LOSE = 2.5;    // per second while turning sharply (/ agility)
const SIDE_SPEED = 0.95;           // sideways speed as a fraction of forwards (was 0.75, 0.85, 0.9; user: a bit faster)
const BACK_SPEED = 0.8;            // backwards speed as a fraction of forwards (was 0.55, 0.68, 0.73; user: a bit faster)
const OFF_DIR_BUILD = 0.9;         // momentum builds this fast (x forwards) running sideways / backwards
const STRAIGHT = Math.cos(0.45);  // within ~25 deg of the way you're going counts as straight
const PUSH = 6.0;        // how firmly the body is pushed towards the target speed (1/s)
const HIP_HEIGHT = 0.92; // pelvis height held while walking
// Crouched run (holding X on the move): extra joint bend + lower hips at full squat
const SQUAT = { hip: 0.35, knee: -0.6, ankle: 0.3, drop: 0.16 };

export class AssistedMovement {
  constructor(player) {
    this.player = player;
    this.phase = 0;
    this.amp = 0;   // 0..1, how big the steps are right now
    this.momentum = 0; // 0..1, jog -> sprint
    this.totalMass = Object.values(player.parts).reduce((m, p) => m + p.body.mass(), 0);
  }

  // moveX/moveZ: wanted travel in world space (stick: x = right, z = towards camera),
  // heading: the way the body faces (rad), turn: -1..1 turning input (adds
  // shuffle steps so the feet follow when turning on the spot).
  // Writes leg targets into player.pose.
  // squat: 0..1, a crouched run (charging a running jump)
  // carryVel: {x, z} = instead of the stick's speed, push the body along at this
  // ground velocity (running on with L1 held: momentum kept, nothing fades)
  update(moveX, moveZ, dt, lerpT, heading = 0, turn = 0, squat = 0, carryVel = null) {
    const pose = this.player.pose;
    const stick = Math.min(1, Math.hypot(moveX, moveZ));
    // (steps are never tiny while moving: small shuffles can't unstick planted feet)
    const want = Math.max(stick > 0.05 ? Math.max(0.5, stick) : 0, 0.6 * Math.min(1, Math.abs(turn)));
    this.amp += (want - this.amp) * Math.min(1, dt * 4);
    const jog = Math.max(0, (stick - JOG_FROM) / (1 - JOG_FROM)); // 0 = walk, 1 = full jog
    this.jog = jog;
    const m = this.momentum * jog;
    const hz = STEP_HZ[0] + (STEP_HZ[1] - STEP_HZ[0]) * jog + (STEP_HZ[2] - STEP_HZ[1]) * m;
    const stride = STRIDE[0] + (STRIDE[1] - STRIDE[0]) * jog + (STRIDE[2] - STRIDE[1]) * m;
    if (this.amp > 0.02) this.phase += dt * Math.PI * 2 * hz * (0.5 + 0.5 * this.amp);

    // Direction of travel relative to the body, scaled by how far the stick is pushed
    // body forward = (-sin h, 0, -cos h), body right = (cos h, 0, -sin h)
    const sh = Math.sin(heading), ch = Math.cos(heading);
    const scale = stick > 1e-3 ? this.amp / stick : 0; // full step in the stick's direction
    const fwd = (moveX * -sh + moveZ * -ch) * scale;  // + = the way the body faces
    const side = (moveX * ch + moveZ * -sh) * scale;  // + = body's right

    for (const [leg, offset] of [['L', 0], ['R', Math.PI]]) {
      const sign = leg === 'R' ? 1 : -1;
      const sn = Math.sin(this.phase + offset);
      const c = Math.cos(this.phase + offset);
      const lift = Math.max(0, sn) * this.amp;   // foot in the air for half the cycle
      const hip = pose['hip' + leg];
      // swing phase moves the foot from back to front, stance phase pushes it back
      // (walking uses a slightly narrower, taller version of the ready stance)
      // running form: the faster you go, the higher the knee drives and the
      // more the heel kicks up behind you early in the swing
      // Natural running: the hip swing stays moderate and the knee does a lot
      // of the work - it folds as the foot comes through (heel tucks up behind
      // early in the swing), straightens to land, and gives a little on landing.
      const run = jog * this.amp, sprint = m * this.amp;
      const kneeDrive = lift * (0.3 + 0.2 * run + 0.2 * sprint);
      const swingFold = lift * (0.9 + 0.5 * run + 0.3 * sprint);
      const heelKick = (0.6 * run + 0.4 * sprint) * Math.max(0, sn) * Math.max(0, c);
      const landingGive = 0.2 * run * Math.max(0, -sn) * Math.max(0, c);
      hip.x += (STANCE.hipX * 0.6 + SQUAT.hip * squat + kneeDrive + fwd * stride * -c - hip.x) * lerpT;
      hip.z += (sign * STANCE.hipZ * 0.6 + side * 0.3 * -c - hip.z) * lerpT;
      pose['knee' + leg] += (STANCE.knee * 0.6 + SQUAT.knee * squat - swingFold - heelKick - landingGive - pose['knee' + leg]) * lerpT;
      // push off the toes at the end of the stance phase
      const toePush = -0.35 * run * Math.max(0, -sn) * Math.max(0, -c);
      const ankle = pose['ankle' + leg];
      ankle.x += (STANCE.ankleX * 0.6 + SQUAT.ankle * squat + toePush - ankle.x) * lerpT;
      ankle.z += (-sign * STANCE.hipZ * 0.6 - ankle.z) * lerpT;
    }

    // Nothing carries you through the air: no push or support while airborne
    if (this.player.airborne || this.noPush) return;   // (noPush: a keeper's dive under way)
    if (carryVel) this.pushTowards(carryVel.x, carryVel.z, dt);
    else this.carry(moveX, moveZ, dt, heading);
    this.supportHips(dt, HIP_HEIGHT - SQUAT.drop * squat);
  }

  // Hold the hips at a height so the player doesn't sink into a crouch (only
  // pushes up, never pulls down, never more than ~1.2x body weight). Also
  // used to help the player back up after a slide.
  supportHips(dt, hipHeight = HIP_HEIGHT) {
    const pelvis = this.player.parts.pelvis.body;
    const v = pelvis.linvel();
    const y = pelvis.translation().y;
    const up = this.totalMass * (150 * (hipHeight - y) - 15 * v.y);
    const support = Math.max(0, Math.min(up, this.totalMass * 12));
    pelvis.applyImpulse({ x: 0, y: support * dt, z: 0 }, true);
  }

  // Running form for the upper body: arm swing (opposite arm to leg), elbow
  // bend and forward lean, all growing with speed. Used by the controller.
  upperBodyForm() {
    const run = (this.jog ?? 0) * this.amp, sprint = this.momentum * (this.jog ?? 0) * this.amp;
    const swing = (0.25 + 0.45 * run + 0.3 * sprint) * this.amp;
    const c = Math.cos(this.phase);
    return {
      shoulderL: swing * c,    // left arm forward as the right leg comes through
      shoulderR: -swing * c,
      elbow: 0.4 + 0.9 * run + 0.3 * sprint,
      lean: -(0.03 * this.amp + 0.05 * run + 0.07 * sprint), // real runners lean only ~5-10 deg
    };
  }

  // Keep the body at the speed the stick asks for (pushes pelvis + torso; also
  // acts as a brake). Used while walking, and while crouching for a running jump
  // so the run-up isn't lost.
  carry(moveX, moveZ, dt, heading = null) {
    const raw = Math.hypot(moveX, moveZ);
    if (raw > 1) { moveX /= raw; moveZ /= raw; } // never ask for more than a full stick
    const stick = Math.min(1, raw);
    const jog = Math.max(0, (stick - JOG_FROM) / (1 - JOG_FROM));
    const v = this.player.parts.pelvis.body.linvel();

    // Running backwards / sideways is slower than forwards
    let dirFactor = 1, forwards = true;
    if (heading !== null && stick > 0.01) {
      const along = (moveX * -Math.sin(heading) + moveZ * -Math.cos(heading)) / stick; // +1 = the way you face
      // (footwork, the career's striker Agility: sideways / backwards closer to forwards - at the top side steps
      // as quick as running forwards, back steps 0.95)
      const fw = A.footwork ?? 0, side = SIDE_SPEED + (1 - SIDE_SPEED) * fw, back = BACK_SPEED + (0.95 - BACK_SPEED) * fw;
      dirFactor = along >= 0 ? side + (1 - side) * along : side + (back - side) * -along;
      forwards = along > 0.7;
    }

    // Momentum: builds while running flat out in a straight line - any
    // direction (sideways / backpedalling pick up speed too, a little slower)
    const vh = Math.hypot(v.x, v.z);
    const straight = stick > 0.01 && vh > 1.2 && (moveX * v.x + moveZ * v.z) / (stick * vh) > STRAIGHT;
    if (jog > 0.95 && straight) this.momentum += MOMENTUM_BUILD * A.acceleration * (forwards ? 1 : OFF_DIR_BUILD + (1 - OFF_DIR_BUILD) * (A.footwork ?? 0)) * dt;
    else if (!straight && vh > 1.5 && stick > 0.5) this.momentum -= (MOMENTUM_TURN_LOSE / A.agility) * dt;
    else this.momentum -= MOMENTUM_LOSE * dt;
    this.momentum = Math.max(0, Math.min(1, this.momentum));

    // speed: walk up to JOG_FROM, then jog, then momentum takes it towards a sprint
    // (sideways / backwards the sprint part counts for less: you can build up a
    // quick shuffle or backpedal, but it never matches a sprint)
    const target = (Math.min(stick, JOG_FROM) / JOG_FROM * A.walkSpeed
      + jog * (A.jogSpeed - A.walkSpeed)) * dirFactor + jog * this.momentum * (A.sprintSpeed - A.jogSpeed) * dirFactor * dirFactor;
    const speed = stick > 1e-3 ? target / stick : 0;
    const dvx = moveX * speed - v.x;
    const dvz = moveZ * speed - v.z;
    const k = this.totalMass * PUSH * dt * 0.5;
    for (const name of ['pelvis', 'torso']) {
      this.player.parts[name].body.applyImpulse({ x: dvx * k, y: 0, z: dvz * k }, true);
    }
  }

  // Push the body towards a ground velocity (used to carry momentum on when
  // switching from running to leg / body control)
  pushTowards(vx, vz, dt) {
    const v = this.player.parts.pelvis.body.linvel();
    const k = this.totalMass * PUSH * dt * 0.5;
    for (const name of ['pelvis', 'torso']) {
      this.player.parts[name].body.applyImpulse({ x: (vx - v.x) * k, y: 0, z: (vz - v.z) * k }, true);
    }
  }

  // Called when not moving: shrinks the step cycle and, just after letting go,
  // brakes the body so the player stops instead of falling forward.
  // (No braking in the air - a running jump keeps its momentum.)
  idle(dt) {
    if (this.amp > 0.02 && !this.player.airborne && !this.noBrake) {
      const v = this.player.parts.pelvis.body.linvel();
      const k = this.totalMass * PUSH * 1.5 * dt * 0.5 * this.amp;
      for (const name of ['pelvis', 'torso']) {
        this.player.parts[name].body.applyImpulse({ x: -v.x * k, y: 0, z: -v.z * k }, true);
      }
    }
    this.amp += (0 - this.amp) * Math.min(1, dt * 3);
    if (!this.noBrake) this.momentum = Math.max(0, this.momentum - 2 * dt);
  }
}

// Assisted movement: while the move button is held, the legs run an automatic
// stepping cycle and a gentle push carries the body in the stick direction.
// Let go of the button and the legs are back under full manual control.

import { STANCE } from './ragdoll.js';

const STEP_HZ = 1.8;    // steps per second per leg at full stick
const SPEED = 1.4;       // m/s at full stick
const PUSH = 3.0;        // how firmly the body is pushed towards the target speed (1/s)
const HIP_HEIGHT = 0.92; // pelvis height held while walking

export class AssistedMovement {
  constructor(player) {
    this.player = player;
    this.phase = 0;
    this.amp = 0;   // 0..1, how big the steps are right now
    this.totalMass = Object.values(player.parts).reduce((m, p) => m + p.body.mass(), 0);
  }

  // moveX/moveZ: wanted travel in world space (stick: x = right, z = towards camera),
  // heading: the way the body faces (rad), turn: -1..1 turning input (adds
  // shuffle steps so the feet follow when turning on the spot).
  // Writes leg targets into player.pose.
  update(moveX, moveZ, dt, lerpT, heading = 0, turn = 0) {
    const pose = this.player.pose;
    const stick = Math.min(1, Math.hypot(moveX, moveZ));
    const want = Math.max(stick, 0.6 * Math.min(1, Math.abs(turn)));
    this.amp += (want - this.amp) * Math.min(1, dt * 4);
    if (this.amp > 0.02) this.phase += dt * Math.PI * 2 * STEP_HZ * (0.5 + 0.5 * this.amp);

    // Direction of travel relative to the body, scaled by how far the stick is pushed
    // body forward = (-sin h, 0, -cos h), body right = (cos h, 0, -sin h)
    const sh = Math.sin(heading), ch = Math.cos(heading);
    const scale = stick > 1e-3 ? (this.amp * Math.min(1, stick / Math.max(want, 1e-3))) / stick : 0;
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
      hip.x += (STANCE.hipX * 0.6 + lift * 0.5 + fwd * 0.45 * -c - hip.x) * lerpT;
      hip.z += (sign * STANCE.hipZ * 0.6 + side * 0.3 * -c - hip.z) * lerpT;
      pose['knee' + leg] += (STANCE.knee * 0.6 - 0.9 * lift - pose['knee' + leg]) * lerpT;
      const ankle = pose['ankle' + leg];
      ankle.x += (STANCE.ankleX * 0.6 - ankle.x) * lerpT;
      ankle.z += (-sign * STANCE.hipZ * 0.6 - ankle.z) * lerpT;
    }

    // Push pelvis + torso towards the target ground speed (also acts as a brake)
    const v = this.player.parts.pelvis.body.linvel();
    const dvx = moveX * SPEED - v.x;
    const dvz = moveZ * SPEED - v.z;
    const k = this.totalMass * PUSH * dt * 0.5;
    for (const name of ['pelvis', 'torso']) {
      this.player.parts[name].body.applyImpulse({ x: dvx * k, y: 0, z: dvz * k }, true);
    }

    // Hold the hips at walking height so the player doesn't sink into a crouch
    // (only pushes up, never pulls down, and never more than ~1.2x body weight)
    const pelvis = this.player.parts.pelvis.body;
    const y = pelvis.translation().y;
    const up = this.totalMass * (150 * (HIP_HEIGHT - y) - 15 * v.y);
    const support = Math.max(0, Math.min(up, this.totalMass * 12));
    pelvis.applyImpulse({ x: 0, y: support * dt, z: 0 }, true);
  }

  // Called when not moving: shrinks the step cycle and, just after letting go,
  // brakes the body so the player stops instead of falling forward.
  idle(dt) {
    if (this.amp > 0.02) {
      const v = this.player.parts.pelvis.body.linvel();
      const k = this.totalMass * PUSH * 1.5 * dt * 0.5 * this.amp;
      for (const name of ['pelvis', 'torso']) {
        this.player.parts[name].body.applyImpulse({ x: -v.x * k, y: 0, z: -v.z * k }, true);
      }
    }
    this.amp += (0 - this.amp) * Math.min(1, dt * 3);
  }
}

// Turns controller input into joint targets (the "pose") every physics step:
// athletic stance, manual leg control, automatic counterbalance (torso + arms),
// assisted walking and jumping. Then asks the ragdoll's balance assist to help.
import { STANCE } from './ragdoll.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Leg range from the stick
const HIP_FWD = 1.9;   // rad, stick fully up (high swing for volleys)
const HIP_BACK = 0.8;  // rad, stick fully down (back-lift / wind-up)
const HIP_OUT = 1.4;   // rad, stick outwards (open the hip for side volleys, ~80 deg)
const HIP_IN = 0.35;   // rad, stick across the body

// Jump
const JUMP_TIME = 0.22;   // seconds of explosive leg extension
const JUMP_BOOST = 1.0;   // leg muscle strength multiplier during take-off
const JUMP_KNEE = -0.6;   // knee target during take-off (0 = fully straight; straighter = higher)
const JUMP_SPEED = 0.4;   // m/s upward help at full crouch (scaled by assist, min 40%)
// Tuned so a full crouch-jump lifts the feet ~0.55 m and lands upright.

export class BodyController {
  constructor(player, movement) {
    this.player = player;
    this.movement = movement;
    this.crouch = 0;       // 0..1 while the jump button is held
    this.jumpTimer = 0;    // >0 during take-off
    this.prevJump = false;
    // tunables (kept on the instance so they can be tweaked live from the console)
    this.jumpBoost = JUMP_BOOST;
    this.jumpSpeed = JUMP_SPEED;
    this.jumpKnee = JUMP_KNEE;
  }

  reset() {
    this.crouch = 0;
    this.jumpTimer = 0;
  }

  step(s, dt, assistLevel) {
    const P = this.player;
    const p = P.pose;
    const t = Math.min(1, dt * 14);

    // ---------- legs ----------
    P.legBoost = 1;
    const jumpReleased = this.prevJump && !s.jump;
    this.prevJump = s.jump;

    if (this.jumpTimer > 0) {
      // Take-off: legs snap straight with extra strength, toes push
      this.jumpTimer -= dt;
      P.legBoost = this.jumpBoost;
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = 0.1; p['hip' + leg].z = sign * STANCE.hipZ;
        p['knee' + leg] = this.jumpKnee;
        p['ankle' + leg].x = -0.5; p['ankle' + leg].z = -sign * STANCE.hipZ;
      }
    } else if (s.jump) {
      // Load up: crouch deeper the longer it's held
      this.crouch = Math.min(1, this.crouch + dt * 3);
      const c = this.crouch;
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = lerp(p['hip' + leg].x, STANCE.hipX + 0.5 * c, t);
        p['hip' + leg].z = lerp(p['hip' + leg].z, sign * STANCE.hipZ, t);
        p['knee' + leg] = lerp(p['knee' + leg], STANCE.knee - 0.8 * c, t);
        p['ankle' + leg].x = lerp(p['ankle' + leg].x, STANCE.ankleX + 0.3 * c, t);
        p['ankle' + leg].z = lerp(p['ankle' + leg].z, -sign * STANCE.hipZ, t);
      }
    } else if (jumpReleased && this.crouch > 0.25 && P.groundedFeet().length > 0) {
      this.jumpTimer = JUMP_TIME;
      const help = this.jumpSpeed * this.crouch * Math.max(0.4, assistLevel);
      P.launch(help);
      this.crouch = 0;
    } else if (s.move) {
      this.crouch = 0;
      this.movement.update(s, dt, Math.min(1, dt * 20));
    } else {
      this.crouch = 0;
      this.movement.idle(dt);
      this.manualLeg('L', -s.lx, s.ly, s.l2, t);
      this.manualLeg('R', s.rx, s.ry, s.r2, t);
    }

    // ---------- automatic counterbalance (torso + arms) ----------
    // Only for manual leg moves (kicks, volleys); walking and jumping have
    // their own body shape.
    const manual = !s.move && !s.jump && this.jumpTimer <= 0 ? 1 : 0;
    const swingL = manual * Math.max(0, p.hipL.x - STANCE.hipX);
    const swingR = manual * Math.max(0, p.hipR.x - STANCE.hipX);
    const abdL = manual * Math.max(0, -p.hipL.z - STANCE.hipZ); // how far each leg is opened outwards
    const abdR = manual * Math.max(0, p.hipR.z - STANCE.hipZ);

    // Lean forward over a kick, lean away from a leg lifted sideways, plus the
    // player's own lean (R1 forward, L1 back)
    const spineX = STANCE.spineX + (s.l1 - s.r1) * 0.6 - 0.2 * (swingL + swingR);
    const spineZ = 0.3 * (abdR - abdL);
    p.spine.x = lerp(p.spine.x, spineX, t);
    p.spine.z = lerp(p.spine.z, spineZ, t);

    // Arms: swing opposite to the kicking leg, spread out for balance
    const spread = 0.35 + 0.9 * Math.max(abdL, abdR) + 0.3 * Math.max(swingL, swingR);
    p.shoulderL.x = lerp(p.shoulderL.x, 0.7 * swingR - 0.3 * swingL, t);
    p.shoulderR.x = lerp(p.shoulderR.x, 0.7 * swingL - 0.3 * swingR, t);
    p.shoulderL.z = lerp(p.shoulderL.z, -spread, t);
    p.shoulderR.z = lerp(p.shoulderR.z, spread, t);

    // ---------- balance assist ----------
    // Whole body tilts away from a sideways leg lift (side volley shape);
    // the torso target follows the spine so the assist never fights a lean.
    const pelvisTilt = { x: 0, z: 0.3 * (abdR - abdL) };
    const torsoTilt = { x: p.spine.x, z: pelvisTilt.z + p.spine.z };
    P.assist(assistLevel, dt, pelvisTilt, torsoTilt, { keepWeightOverFeet: !s.move && this.jumpTimer <= 0 });
  }

  // out: + = leg opens outwards, fwdStick: stick Y (up is negative), trigger: knee bend
  manualLeg(leg, out, stickY, trigger, t) {
    const p = this.player.pose;
    const sign = leg === 'R' ? 1 : -1;
    const fwd = -stickY;
    const mag = Math.min(1, Math.hypot(out, fwd));

    const pitch = fwd > 0 ? fwd * HIP_FWD : fwd * HIP_BACK;
    const abd = out > 0 ? out * HIP_OUT : out * HIP_IN;
    const hip = p['hip' + leg];
    hip.x = lerp(hip.x, clamp(STANCE.hipX + pitch, -0.7, 2.0), t);
    hip.z = lerp(hip.z, sign * clamp(STANCE.hipZ + abd, -0.3, 1.5), t);

    // A lifted leg straightens by itself (so releasing the trigger snaps it
    // through the ball); the trigger bends it.
    const knee = lerp(STANCE.knee, -0.15, mag) - trigger * 1.8;
    p['knee' + leg] = lerp(p['knee' + leg], clamp(knee, -2.4, 0), t);

    // Ankle: keeps the foot flat while standing, points the toe (laces) when the leg is up
    const ankle = p['ankle' + leg];
    ankle.x = lerp(ankle.x, lerp(STANCE.ankleX, -0.4, mag), t);
    ankle.z = lerp(ankle.z, -sign * STANCE.hipZ * (1 - mag), t);
  }
}

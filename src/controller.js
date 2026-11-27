// Turns controller input into joint targets (the "pose") every physics step,
// then asks the ragdoll's balance assist to help.
//
// Control layers (hold a button to change what the sticks do):
//   nothing  LEGS  left/right stick = left/right leg, L2/R2 = knees
//   L1       BODY  left stick = upper-body lean (head follows),
//                  right stick y = whole-body lean from ankles + hips (arch / pike in the air),
//                  right stick x = turn on the spot, L2/R2 = knees / tuck
//   R1       MOVE  left stick = walk (push fully to jog), right stick x = turn
// X = jump (tap = hop, hold = bigger), in any layer.
// While in BODY the legs hold whatever position they were in, so you can e.g.
// raise a leg, then hold L1 and lean back for an overhead kick.
// Everything is done with joint angles; the only helpers are the balance
// assist (which never follows the sticks), walking support, jump help and
// the take-off spin earned from leaning.
import { STANCE } from './ragdoll.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Leg range from the stick
const HIP_FWD = 1.9;   // rad, stick fully up (high swing for volleys)
const HIP_BACK = 0.8;  // rad, stick fully down (back-lift / wind-up)
const HIP_OUT = 1.4;   // rad, stick outwards (open the hip for side volleys, ~80 deg)
const HIP_IN = 0.35;   // rad, stick across the body

// BODY layer, left stick: upper-body lean (rad at full stick). Back has more
// range and forward is gentler, for headers from the ground.
const LEAN_FWD = 0.9, LEAN_BACK = 0.75, LEAN_SIDE = 0.6;
const HEAD_FOLLOW = 0.45;      // head nods along with the torso lean
// BODY layer, right stick y: whole-body lean from joint angles (rad at full stick)
const BODY_LEAN_ANKLE = 0.35;  // shins tip forward/back over the feet
const BODY_LEAN_HIP = 0.3;     // hips extend/flex so the pelvis follows
const BODY_LEAN_SPINE = 0.35;  // spine joins in
const RUN_OUT_TIME = 0.6;      // s of automatic steps after landing a running jump
const TURN_RATE = 2.6; // rad/s turning on the spot / while walking

// Jump: power = how long Triangle was held (0..1). A tap is a little hop,
// a full ~0.7 s hold is a big jump. Each setting is [tap, full power].
const JUMP_TIME = 0.22;          // seconds of explosive leg extension
const CROUCH_RATE = 1.4;         // power gained per second of holding
const JUMP_MIN_POWER = 0.08;     // shorter taps than this do nothing
const JUMP_BOOST = [1.0, 1.3];   // leg muscle strength multiplier during take-off
const JUMP_KNEE = [-0.85, -0.3]; // knee target during take-off (straighter = higher)
const JUMP_SPEED_RUN = [1.6, 2.7]; // running take-off (from the stride, no crouch)
const JUMP_SPEED = [0.7, 1.0];// m/s upward help (scaled by assist, min 40%)
// Rotation: leaning when you jump turns into spin, like a real take-off.
const TAKEOFF_SPIN = 10;         // rad/s of spin per radian of lean, at full power
const TAKEOFF_SPIN_MAX = 6;      // rad/s (a full flip also needs a tuck + air nudge)
const LEAN_DEADZONE = 0.05;      // rad of weight lean that doesn't count (normal wobble)

export class BodyController {
  constructor(player, movement) {
    this.player = player;
    this.movement = movement;
    this.layer = 'legs';
    this.heading = 0;      // which way the body should face (rad, 0 = towards goal)
    this.crouch = 0;       // 0..1 while the jump button is held
    this.jumpTimer = 0;    // >0 during take-off
    this.prevJump = false;
    this.kneeBase = { L: STANCE.knee, R: STANCE.knee }; // knee bend without trigger
    this.jumpPower = 0;    // power of the current take-off
  }

  reset() {
    this.crouch = 0;
    this.jumpTimer = 0;
    this.takeoffSpin = null;
    this.inJump = false;
    this.runOut = 0;
    this.heading = 0;
    this.kneeBase = { L: STANCE.knee, R: STANCE.knee };
  }

  step(s, dt, assistLevel) {
    const P = this.player;
    const p = P.pose;
    const t = Math.min(1, dt * 14);
    const layer = s.move ? 'walk' : s.body ? 'body' : 'legs';
    if (layer === 'body' && this.layer !== 'body') {
      // remember where the legs were, so body leans happen on top of that position
      this.legHold = {};
      for (const j of ['hipL', 'hipR', 'ankleL', 'ankleR']) this.legHold[j] = { x: p[j].x, z: p[j].z };
    }
    this.layer = layer;
    // A jump is "in progress" from take-off until the body touches down again
    if (this.inJump) {
      this.inJumpTime += dt;
      if (!P.touchingGround()) this.leftGround = true;
      else if ((this.leftGround && this.jumpTimer <= 0) || this.inJumpTime > 0.5) {
        this.inJump = false;
        // landing with speed: run it out for a few steps instead of tripping
        const v = P.parts.pelvis.body.linvel();
        if (Math.hypot(v.x, v.z) > 1) this.runOut = RUN_OUT_TIME;
      }
    }
    // While walking (and not jumping) the walking support carries the body,
    // so a stride with both feet up never counts as being in the air.
    P.updateContact(dt, (layer === 'walk' || this.runOut > 0) && !this.inJump);
    const airborne = P.airborne;
    this.movement.noBrake = this.inJump || s.jump; // keep momentum through a jump
    // BODY right stick y = whole-body lean, done purely with joints:
    //  on the ground: lean from the ankles + hips (like shifting your weight)
    //  in the air: change body shape (arch back / pike forward) - no extra spin
    const leanF = layer === 'body' ? -s.ry : 0; // + = forward
    const leanR = 0;
    const legLean = (leg) => airborne
      ? { hipX: (leanF > 0 ? 1.0 : 0.6) * leanF, hipZ: 0, ankleX: 0, ankleZ: 0 }
      : { hipX: -BODY_LEAN_HIP * leanF, hipZ: 0, ankleX: BODY_LEAN_ANKLE * leanF, ankleZ: 0 };
    // In the air you can't steer your facing; adopt wherever the body points
    // so there's no snap on landing.
    if (airborne) this.heading = P.yaw();

    // ---------- legs ----------
    P.legBoost = 1;
    const jumpHeld = s.jump;
    const jumpReleased = this.prevJump && !jumpHeld;
    this.prevJump = jumpHeld;
    let turning = 0;

    if (this.jumpTimer > 0) {
      // Take-off: legs extend with a push from the toes
      this.jumpTimer -= dt;
      if (this.jumpTimer <= 0 && this.takeoffSpin) {
        // End of take-off: the body leaves the ground rotating exactly as much
        // as the weight lean earned (cancels the stray spin from the legs extending)
        const ts = this.takeoffSpin;
        P.setSpin(ts.pitch, ts.roll, ts.heading);
        this.takeoffSpin = null;
      }
      const jp = this.jumpPower;
      // A running take-off comes from the stride: the legs just carry on
      if (!this.runningJump) {
      P.legBoost = lerp(JUMP_BOOST[0], JUMP_BOOST[1], jp);
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = 0.1; p['hip' + leg].z = sign * STANCE.hipZ;
        p['knee' + leg] = lerp(JUMP_KNEE[0], JUMP_KNEE[1], jp);
        p['ankle' + leg].x = -0.5; p['ankle' + leg].z = -sign * STANCE.hipZ;
      }
      } // (running jump: the legs keep their stride pose)
    } else if (jumpHeld && layer === 'walk' && !airborne) {
      // Running jump: keep running while the jump charges, then take off
      // from the stride on release, with the whole run-up.
      this.crouch = Math.min(1, this.crouch + dt * CROUCH_RATE);
      this.chargedMoving = true;
      turning = s.rx;
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning);
    } else if (jumpHeld) {
      // Load up: crouch deeper (more power) the longer it's held
      this.crouch = Math.min(1, this.crouch + dt * CROUCH_RATE);
      this.chargedMoving = false;
      const c = this.crouch;
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        const ln = legLean(leg); // holding R1 while charging = leaning crouch (sets up rotation)
        p['hip' + leg].x = lerp(p['hip' + leg].x, STANCE.hipX + 0.5 * c + ln.hipX, t);
        p['hip' + leg].z = lerp(p['hip' + leg].z, sign * STANCE.hipZ + ln.hipZ, t);
        p['knee' + leg] = lerp(p['knee' + leg], STANCE.knee - 0.8 * c, t);
        p['ankle' + leg].x = lerp(p['ankle' + leg].x, STANCE.ankleX + 0.3 * c + ln.ankleX, t);
        p['ankle' + leg].z = lerp(p['ankle' + leg].z, -sign * STANCE.hipZ + ln.ankleZ, t);
      }
    } else if (jumpReleased && this.crouch > JUMP_MIN_POWER && !airborne) {
      const jp = this.crouch;
      this.jumpPower = jp;
      this.jumpTimer = JUMP_TIME;
      // Lean at take-off becomes rotation: lean back = backwards spin, etc.
      // Only a lean the whole body agrees on counts: the weight AND the torso
      // leaning the same way (a running stride moves the weight but not the torso).
      const wl = P.weightLean(this.heading), tl = P.torsoLean(this.heading);
      const agree = (a, b) => (Math.sign(a) === Math.sign(b) ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0);
      const lean = { back: agree(wl.back, tl.back), right: agree(wl.right, tl.right) };
      const spinFrom = (a) => clamp(Math.sign(a) * Math.max(0, Math.abs(a) - LEAN_DEADZONE) * TAKEOFF_SPIN * jp,
        -TAKEOFF_SPIN_MAX, TAKEOFF_SPIN_MAX);
      this.lastTakeoff = { power: jp, leanBack: lean.back, leanRight: lean.right };
      this.takeoffSpin = { pitch: spinFrom(lean.back), roll: spinFrom(lean.right), heading: this.heading };
      this.inJump = true;
      this.inJumpTime = 0;
      this.leftGround = false;
      // running jump if you were moving while it charged (whichever button you let go first)
      this.runningJump = layer === 'walk' || this.chargedMoving;
      this.chargedMoving = false;
      const js = this.runningJump ? JUMP_SPEED_RUN : JUMP_SPEED;
      P.launch(lerp(js[0], js[1], jp) * Math.max(0.4, assistLevel), this.takeoffSpin);
      this.crouch = 0;
    } else if (this.runOut > 0 && layer !== 'walk' && !airborne) {
      // after landing a running jump: a few automatic steps, slowing down
      this.runOut -= dt;
      this.crouch = 0;
      const v = P.parts.pelvis.body.linvel();
      const f = Math.max(0, this.runOut / RUN_OUT_TIME) / 3; // ease to a stop (3 m/s = full stick)
      this.movement.update(v.x * f, v.z * f, dt, Math.min(1, dt * 20), this.heading, 0);
    } else if (layer === 'walk') {
      this.crouch = 0;
      turning = s.rx;
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning);
    } else if (layer === 'body' && Math.abs(s.rx) > 0.35 && Math.abs(s.rx) > Math.abs(s.ry) && !airborne) {
      // turn on the spot with little shuffle steps
      this.crouch = 0;
      turning = s.rx;
      this.movement.update(0, 0, dt, Math.min(1, dt * 20), this.heading, turning);
    } else {
      this.crouch = 0;
      this.movement.idle(dt);
      if (layer === 'legs') {
        this.manualLeg('L', -s.lx, s.ly, s.l2, t);
        this.manualLeg('R', s.rx, s.ry, s.r2, t);
      } else if (layer === 'body') {
        // legs hold their position plus the lean; triggers still bend the knees
        for (const leg of ['L', 'R']) {
          const ln = legLean(leg), hold = this.legHold;
          p['hip' + leg].x = lerp(p['hip' + leg].x, hold['hip' + leg].x + ln.hipX, t);
          p['hip' + leg].z = lerp(p['hip' + leg].z, hold['hip' + leg].z + ln.hipZ, t);
          p['ankle' + leg].x = lerp(p['ankle' + leg].x, hold['ankle' + leg].x + ln.ankleX, t);
          p['ankle' + leg].z = lerp(p['ankle' + leg].z, hold['ankle' + leg].z + ln.ankleZ, t);
        }
        p.kneeL = lerp(p.kneeL, clamp(this.kneeBase.L - s.l2 * 1.8, -2.4, 0), t);
        p.kneeR = lerp(p.kneeR, clamp(this.kneeBase.R - s.r2 * 1.8, -2.4, 0), t);
      }
    }
    if (!airborne) this.heading -= turning * TURN_RATE * dt; // stick right = turn right

    // ---------- automatic counterbalance (torso + arms) ----------
    // Only for manual leg moves (kicks, volleys); walking and jumping have
    // their own body shape.
    const manual = layer !== 'walk' && !jumpHeld && this.jumpTimer <= 0 ? 1 : 0;
    const swingL = manual * Math.max(0, p.hipL.x - STANCE.hipX);
    const swingR = manual * Math.max(0, p.hipR.x - STANCE.hipX);
    const abdL = manual * Math.max(0, -p.hipL.z - STANCE.hipZ); // how far each leg is opened outwards
    const abdR = manual * Math.max(0, p.hipR.z - STANCE.hipZ);

    // Torso: automatic lean forward over a kick / away from a sideways leg,
    // plus, in the BODY layer, the player's upper-body lean (left stick) and
    // the spine's share of the whole-body lean (right stick)
    let leanX = 0, leanZ = 0, head = 0;
    if (layer === 'body') {
      const upper = s.ly > 0 ? s.ly * LEAN_BACK : s.ly * LEAN_FWD; // stick up = lean forward
      leanX = upper + (airborne ? -0.6 * leanF : -BODY_LEAN_SPINE * leanF);
      leanZ = -s.lx * LEAN_SIDE;                                   // stick right = lean right
      head = HEAD_FOLLOW * upper;                                  // the head follows (headers)
    }
    p.spine.x = lerp(p.spine.x, STANCE.spineX - 0.2 * (swingL + swingR) + leanX, t);
    p.spine.z = lerp(p.spine.z, 0.3 * (abdR - abdL) + leanZ, t);
    p.spine.y = lerp(p.spine.y, 0, t);
    p.neck.x = lerp(p.neck.x, head, t);

    // Arms: swing opposite to the kicking leg and spread out for balance
    const spread = 0.35 + 0.9 * Math.max(abdL, abdR) + 0.3 * Math.max(swingL, swingR) + (airborne ? 0.5 : 0);
    p.shoulderL.x = lerp(p.shoulderL.x, 0.7 * swingR - 0.3 * swingL, t);
    p.shoulderR.x = lerp(p.shoulderR.x, 0.7 * swingL - 0.3 * swingR, t);
    p.shoulderL.z = lerp(p.shoulderL.z, -spread, t);
    p.shoulderR.z = lerp(p.shoulderR.z, spread, t);

    // ---------- balance assist ----------
    // The assist only ever helps you stay up; it never follows the sticks.
    // (The pelvis tilts away from a sideways leg lift so side volleys aren't fought.)
    const pelvisTilt = { x: 0, z: 0.3 * (abdR - abdL) };
    const torsoTilt = { x: p.spine.x, z: pelvisTilt.z + p.spine.z };
    // While charging a jump with a whole-body lean, let the weight actually move
    // off the feet: that real lean is what becomes rotation at take-off.
    const leaningJump = layer === 'body' && jumpHeld && Math.hypot(leanF, leanR) > 0.3;
    // A deliberate whole-body lean makes the assist step aside in proportion, so
    // a full lean really takes you past your balance point (gravity does the rest).
    const leanMag = Math.min(1, Math.hypot(leanF, leanR));
    P.assist(assistLevel, dt, pelvisTilt, torsoTilt, {
      heading: this.heading,
      helpScale: layer === 'body' && !airborne ? 1 - 0.9 * leanMag : 1,
      keepWeightOverFeet: layer !== 'walk' && this.jumpTimer <= 0 && !leaningJump,
    });
  }

  // out: + = leg opens outwards, stickY: stick Y (up is negative), trigger: knee bend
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
    this.kneeBase[leg] = lerp(STANCE.knee, -0.15, mag);
    const knee = this.kneeBase[leg] - trigger * 1.8;
    p['knee' + leg] = lerp(p['knee' + leg], clamp(knee, -2.4, 0), t);

    // Ankle: keeps the foot flat while standing, points the toe (laces) when the leg is up
    const ankle = p['ankle' + leg];
    ankle.x = lerp(ankle.x, lerp(STANCE.ankleX, -0.4, mag), t);
    ankle.z = lerp(ankle.z, -sign * STANCE.hipZ * (1 - mag), t);
  }
}

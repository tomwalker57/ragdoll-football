// Turns controller input into joint targets (the "pose") every physics step,
// then asks the ragdoll's balance assist to help.
//
// Control layers (hold a button to change what the sticks do):
//   nothing  LEGS        left/right stick = left/right leg, L2/R2 = knees
//   L1       UPPER BODY  left stick = lean torso, right stick = twist (x) + head nod (y), L2/R2 = arms
//   R1       WHOLE BODY  left stick = lean via ankles/hips/spine (arch/pike in the air), right stick x = turn, L2/R2 = knees
//   X        WALK        left stick = move, right stick x = turn
// Triangle = jump (hold to crouch, release) in any layer except walk.
// While in UPPER / WHOLE BODY the legs hold whatever position they were in,
// so you can e.g. raise a leg, then switch to R1 and rotate back for an overhead kick.
import { STANCE } from './ragdoll.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Leg range from the stick
const HIP_FWD = 1.9;   // rad, stick fully up (high swing for volleys)
const HIP_BACK = 0.8;  // rad, stick fully down (back-lift / wind-up)
const HIP_OUT = 1.4;   // rad, stick outwards (open the hip for side volleys, ~80 deg)
const HIP_IN = 0.35;   // rad, stick across the body

// Upper body range (L1 layer)
const LEAN_FWD = 1.3, LEAN_BACK = 0.5,LEAN_SIDE = 0.7, TWIST = 0.9, NOD = 0.7;
// Whole body (R1 layer): lean made only from joint angles (rad at full stick)
const BODY_LEAN_ANKLE = 0.35;  // shins tip forward/back over the feet
const BODY_LEAN_HIP = 0.3;     // hips extend/flex so the pelvis follows
const BODY_LEAN_SIDE = 0.25;   // hips + ankles roll for a sideways lean
const BODY_LEAN_SPINE = 0.35;  // spine joins in
const TURN_RATE = 2.6;  // rad/s turning on the spot / while walking

// Jump: power = how long Triangle was held (0..1). A tap is a little hop,
// a full ~0.7 s hold is a big jump. Each setting is [tap, full power].
const JUMP_TIME = 0.22;          // seconds of explosive leg extension
const CROUCH_RATE = 1.4;         // power gained per second of holding
const JUMP_MIN_POWER = 0.08;     // shorter taps than this do nothing
const JUMP_BOOST = [1.0, 1.3];   // leg muscle strength multiplier during take-off
const JUMP_KNEE = [-0.85, -0.3]; // knee target during take-off (straighter = higher)
const JUMP_SPEED = [0.7, 1.0]; // m/s upward help (scaled by assist, min 40%)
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
    this.heading = 0;
    this.kneeBase = { L: STANCE.knee, R: STANCE.knee };
  }

  step(s, dt, assistLevel) {
    const P = this.player;
    const p = P.pose;
    const t = Math.min(1, dt * 14);
    const layer = s.move ? 'walk' : s.l1 > 0.5 ? 'upper' : s.r1 > 0.5 ? 'body' : 'legs';
    if (layer === 'body' && this.layer !== 'body') {
      // remember where the legs were, so R1 leans happen on top of that position
      this.legHold = {};
      for (const j of ['hipL', 'hipR', 'ankleL', 'ankleR']) this.legHold[j] = { x: p[j].x, z: p[j].z };
    }
    this.layer = layer;
    const airborne = !P.touchingGround();
    // WHOLE BODY (R1) left stick, done purely with joints:
    //  on the ground: lean from the ankles + hips + spine (like shifting your weight)
    //  in the air: change body shape (arch back / pike forward) - no extra spin
    const leanF = layer === 'body' ? -s.ly : 0; // + = forward
    const leanR = layer === 'body' ? s.lx : 0;  // + = to the right
    const legLean = (leg) => airborne
      ? { hipX: (leanF > 0 ? 1.0 : 0.6) * leanF, hipZ: 0, ankleX: 0, ankleZ: 0 }
      : { hipX: -BODY_LEAN_HIP * leanF, hipZ: -BODY_LEAN_SIDE * leanR,
          ankleX: BODY_LEAN_ANKLE * leanF, ankleZ: BODY_LEAN_SIDE * leanR };
    // In the air you can't steer your facing; adopt wherever the body points
    // so there's no snap on landing.
    if (airborne) this.heading = P.yaw();

    // ---------- legs ----------
    P.legBoost = 1;
    const jumpHeld = s.jump && layer !== 'walk';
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
      P.legBoost = lerp(JUMP_BOOST[0], JUMP_BOOST[1], jp);
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = 0.1; p['hip' + leg].z = sign * STANCE.hipZ;
        p['knee' + leg] = lerp(JUMP_KNEE[0], JUMP_KNEE[1], jp);
        p['ankle' + leg].x = -0.5; p['ankle' + leg].z = -sign * STANCE.hipZ;
      }
    } else if (jumpHeld) {
      // Load up: crouch deeper (more power) the longer it's held
      this.crouch = Math.min(1, this.crouch + dt * CROUCH_RATE);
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
      const lean = P.weightLean(this.heading);
      const spinFrom = (a) => clamp(Math.sign(a) * Math.max(0, Math.abs(a) - LEAN_DEADZONE) * TAKEOFF_SPIN * jp,
        -TAKEOFF_SPIN_MAX, TAKEOFF_SPIN_MAX);
      this.lastTakeoff = { power: jp, leanBack: lean.back, leanRight: lean.right };
      this.takeoffSpin = { pitch: spinFrom(lean.back), roll: spinFrom(lean.right), heading: this.heading };
      P.launch(lerp(JUMP_SPEED[0], JUMP_SPEED[1], jp) * Math.max(0.4, assistLevel), this.takeoffSpin);
      this.crouch = 0;
    } else if (layer === 'walk') {
      this.crouch = 0;
      turning = s.rx;
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning);
    } else if (layer === 'body' && Math.abs(s.rx) > 0.05 && !airborne) {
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
      // 'upper': legs simply hold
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
    // plus the player's own lean, twist and head in the UPPER BODY layer
    let leanX = 0, leanZ = 0, twist = 0, nod = 0;
    if (layer === 'upper') {
      leanX = s.ly > 0 ? s.ly * LEAN_BACK : s.ly * LEAN_FWD; // stick up = lean forward
      leanZ = -s.lx * LEAN_SIDE;                             // stick right = lean right
      twist = -s.rx * TWIST;                                 // stick right = shoulders turn right
      nod = s.ry * NOD;                                      // stick up = head forward (headers)
    }
    if (layer === 'body') {
      // R1: on the ground the spine joins the lean; in the air it arches / pikes
      leanX = airborne ? -0.6 * leanF : -BODY_LEAN_SPINE * leanF;
      leanZ = -BODY_LEAN_SPINE * leanR;
    }
    p.spine.x = lerp(p.spine.x, STANCE.spineX - 0.2 * (swingL + swingR) + leanX, t);
    p.spine.z = lerp(p.spine.z, 0.3 * (abdR - abdL) + leanZ, t);
    p.spine.y = lerp(p.spine.y, twist, t);
    p.neck.x = lerp(p.neck.x, nod, t);

    // Arms: swing opposite to the kicking leg and spread out for balance;
    // in the UPPER BODY layer L2/R2 raise them
    const raiseL = layer === 'upper' ? s.l2 : 0, raiseR = layer === 'upper' ? s.r2 : 0;
    const spread = 0.35 + 0.9 * Math.max(abdL, abdR) + 0.3 * Math.max(swingL, swingR) + (airborne ? 0.5 : 0);
    p.shoulderL.x = lerp(p.shoulderL.x, 0.7 * swingR - 0.3 * swingL + 0.4 * raiseL, t);
    p.shoulderR.x = lerp(p.shoulderR.x, 0.7 * swingL - 0.3 * swingR + 0.4 * raiseR, t);
    p.shoulderL.z = lerp(p.shoulderL.z, -(spread + 2.2 * raiseL), t);
    p.shoulderR.z = lerp(p.shoulderR.z, spread + 2.2 * raiseR, t);

    // ---------- balance assist ----------
    // The assist only ever helps you stay up; it never follows the sticks.
    // (The pelvis tilts away from a sideways leg lift so side volleys aren't fought.)
    const pelvisTilt = { x: 0, z: 0.3 * (abdR - abdL) };
    const torsoTilt = { x: p.spine.x, z: pelvisTilt.z + p.spine.z };
    // While charging a jump with an R1 lean, let the weight actually move off
    // the feet: that real lean is what becomes rotation at take-off.
    const leaningJump = layer === 'body' && jumpHeld && Math.hypot(leanF, leanR) > 0.3;
    // A deliberate R1 lean makes the assist step aside in proportion, so a
    // full lean really takes you past your balance point (gravity does the rest).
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

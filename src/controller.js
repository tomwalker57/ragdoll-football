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
import { ATTRIBUTES as A } from './attributes.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Leg range from the stick
const HIP_FWD = 1.9;   // rad, stick fully up (high swing for volleys)
const HIP_BACK = 0.8;  // rad, stick fully down (back-lift / wind-up)
const HIP_OUT = 1.4;   // rad, stick outwards (open the hip for side volleys, ~80 deg)
const HIP_IN = 0.35;   // rad, stick across the body
// ...with the knee bent (trigger held): heel kicks, roundhouse, scorpion
const HIP_BACK_BENT = 1.4;  // rad behind you
const HIP_IN_BENT = 0.9;    // rad across the body (behind or in front of the standing leg)
const HIP_TWIST_OUT = 0.7;  // thigh rotation when the bent leg goes out (roundhouse: shin leads)
const HIP_TWIST_IN = 0.5;   // ...when it comes across
const HIP_TWIST_BACK = 0.5; // ...when it goes behind (heel / sole faces the ball)

// BODY layer, left stick: upper-body lean (rad at full stick). Back has more
// range and forward is gentler, for headers from the ground.
const LEAN_FWD = 0.9, LEAN_BACK = 0.75, LEAN_SIDE = 0.6;
const HEAD_FOLLOW = 0.45;      // head nods along with the torso lean
// BODY layer, right stick y: whole-body lean from joint angles (rad at full stick)
const BODY_LEAN_ANKLE = 0.35;  // shins tip forward/back over the feet
const BODY_LEAN_HIP = 0.3;     // hips extend/flex so the pelvis follows
const BODY_LEAN_SPINE = 0.35;  // spine joins in
// Air control in BODY mode (right stick)
const AIR_FLIP_ACCEL = 17;  // rad/s^2 of pitch rotation built at full stick
                            // (stick alone ~3/4 flip; a full flip also needs the take-off lean)
const AIR_ROLL_ACCEL = 12;  // rad/s^2 of roll
const AIR_FLIP_MAX = 10;    // rad/s cap
const AIR_HOLD = 30;        // how firmly the chosen rotation is held (1/s) - strong, so
                            // torso moves (headers) don't tip the legs the other way
const RUN_OUT_TIME = 0.6;     // s of automatic steps after landing a running jump
// Snap kick (release L2 / R2 in LEGS mode)
const SNAP_TIME = 0.3;      // s the thigh is held while the shin fires out
const SNAP_KNEE = -0.05;    // knee target: almost straight
const SNAP_BOOST = 3.0;     // knee strength multiplier during the snap (x kickPower attribute)
const SNAP_HIP_HOLD = 3.0;  // hip strength multiplier during the snap, so the thigh stays put
const PIVOT_RATE = 1.8;    // rad/s turning by hopping on one leg (a leg held up, L1 + right stick)
const PIVOT_HOP = 1.1;      // m/s little hop that lets the standing foot turn
const PIVOT_HOP_EVERY = 0.32; // s between hops
const TURN_RATE = 2.6;// rad/s turning on the spot / while walking

// Jump: power = how long Triangle was held (0..1). A tap is a little hop,
// a full ~0.7 s hold is a big jump. Each setting is [tap, full power].
const JUMP_TIME = 0.22;          // seconds of explosive leg extension
const CROUCH_RATE = 1.4;         // power gained per second of holding
const JUMP_MIN_POWER = 0.08;     // shorter taps than this do nothing
const JUMP_BOOST = [1.0, 1.3];   // leg muscle strength multiplier during take-off
const JUMP_KNEE = [-0.85, -0.3]; // knee target during take-off (straighter = higher)
const JUMP_SPEED_RUN = [1.2, 2.6]; // running take-off, plus RUN_SPEED_TO_LIFT x run speed
const RUN_SPEED_TO_LIFT = 0.4;     // m/s of extra lift per m/s of running speed // running take-off (from the stride, no crouch)
const JUMP_SPEED = [0.7, 1.0];// m/s upward help (scaled by assist, min 40%)
// Rotation: leaning when you jump turns into spin, like a real take-off.
const TAKEOFF_SPIN = 16;         // rad/s of spin per radian of lean, at full power
const TAKEOFF_SPIN_MAX = 7;     // rad/s (a full flip also needs a tuck + air nudge)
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
    this.lastDt = dt;
    const layer = s.move ? 'walk' : s.body ? 'body' : 'legs';
    if (this.layer === 'walk' && layer !== 'walk' && !s.jump) {
      // stopped moving at speed: run it out for a few steps instead of tripping
      const v = P.parts.pelvis.body.linvel();
      const sp = Math.hypot(v.x, v.z);
      if (sp > 1.8) this.runOut = RUN_OUT_TIME * Math.min(2, sp / 3);
    }
    if (layer !== 'legs') { // a snap kick only lives in LEGS mode
      this.snap = {}; P.jointBoost.kneeL = P.jointBoost.kneeR = P.jointBoost.hipL = P.jointBoost.hipR = 1;
    }
    if (layer === 'body' && this.layer !== 'body') {
      // remember where the legs were, so body leans happen on top of that position
      this.legHold = {};
      for (const j of ['hipL', 'hipR', 'ankleL', 'ankleR']) this.legHold[j] = { x: p[j].x, y: p[j].y, z: p[j].z };
      // is a leg raised / out of the stance? (then turning = hopping round on the other leg)
      const off = (leg) => Math.abs(p['hip' + leg].x - STANCE.hipX) + Math.abs(Math.abs(p['hip' + leg].z) - STANCE.hipZ);
      this.legRaised = Math.max(off('L'), off('R')) > 0.35;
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
      ? { hipX: 0, hipZ: 0, ankleX: 0, ankleZ: 0 }
      : { hipX: -BODY_LEAN_HIP * leanF, hipZ: 0, ankleX: BODY_LEAN_ANKLE * leanF, ankleZ: 0 };
    // In the air the facing is frozen (reading it mid-flip would jump 180 deg
    // when upside down); on landing adopt wherever the body points, so there's no snap.
    if (airborne) this.wasAirborne = true;
    else if (this.wasAirborne) { this.heading = P.yaw(); this.wasAirborne = false; }

    // ---------- legs ----------
    P.legBoost = 1;
    const jumpHeld = s.jump;
    const jumpReleased = this.prevJump && !jumpHeld;
    this.prevJump = jumpHeld;
    let turning = 0;

    if (this.jumpTimer > 0) {
      // Take-off: legs extend with a push from the toes
      this.jumpTimer -= dt;
      if ((this.jumpTimer <= 0 || !P.touchingGround()) && this.takeoffSpin) {
        // End of take-off: the body leaves the ground rotating exactly as much
        // as the weight lean earned (cancels the stray spin from the legs extending)
        const ts = this.takeoffSpin;
        P.setSpin(ts.pitch, ts.roll, ts.heading);
        this.airSpin = { pitch: ts.pitch, roll: ts.roll }; // air control starts from the earned spin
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
      // crouched run, deeper the longer X is held
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning, this.crouch);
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
      let lift;
      if (this.runningJump) {
        // the faster you're running, the bigger the jump (height and length)
        const v = P.parts.pelvis.body.linvel();
        lift = (lerp(JUMP_SPEED_RUN[0], JUMP_SPEED_RUN[1], jp) + RUN_SPEED_TO_LIFT * Math.hypot(v.x, v.z)) * A.runningJumpPower;
      } else {
        lift = lerp(JUMP_SPEED[0], JUMP_SPEED[1], jp) * A.jumpPower;
      }
      P.launch(lift * Math.max(0.4, assistLevel), this.takeoffSpin);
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
    } else if (layer === 'body' && this.legRaised && Math.abs(s.rx) > 0.35 && Math.abs(s.rx) > Math.abs(s.ry) && !airborne) {
      // A leg is held up: keep it there and hop round on the standing foot
      this.crouch = 0;
      this.movement.idle(dt);
      this.holdLegs(s, t, legLean);
      this.pivotTimer = (this.pivotTimer ?? 0) - dt;
      if (this.pivotTimer <= 0 && P.groundedFeet().length > 0) {
        P.launch(PIVOT_HOP);
        this.pivotTimer = PIVOT_HOP_EVERY;
      }
      this.heading -= s.rx * PIVOT_RATE * A.agility * dt;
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
        this.holdLegs(s, t, legLean);
      }
    }
    if (!airborne) this.heading -= turning * TURN_RATE * A.agility * dt; // stick right = turn right

    // ---------- air control (BODY layer, in the air) ----------
    // Right stick builds whole-body rotation gradually (up = front flip, down =
    // backflip, sideways = roll). With the stick centred the current rotation
    // is held, so the rotation earned at take-off is kept and swinging the
    // torso (left stick, headers) doesn't tip the whole body the other way.
    // (starts the moment the feet leave the ground on a jump, once the take-off spin is set)
    const inAir = airborne || (this.inJump && !this.takeoffSpin && !P.touchingGround());
    if (inAir) {
      if (!this.airSpin || layer !== 'body') this.airSpin = P.getSpin(this.heading);
      if (layer === 'body') {
        this.airSpin.pitch = clamp(this.airSpin.pitch + s.ry * AIR_FLIP_ACCEL * A.airControl * dt, -AIR_FLIP_MAX, AIR_FLIP_MAX);
        this.airSpin.roll = clamp(this.airSpin.roll + s.rx * AIR_ROLL_ACCEL * A.airControl * dt, -AIR_FLIP_MAX, AIR_FLIP_MAX);
        P.steerSpin(this.airSpin, this.heading, Math.min(1, AIR_HOLD * dt));
      }
    } else {
      this.airSpin = null;
    }

    // ---------- automatic counterbalance (torso + arms) ----------
    // Only for manual leg moves (kicks, volleys); walking and jumping have
    // their own body shape.
    const manual = layer !== 'walk' && !jumpHeld && this.jumpTimer <= 0 ? 1 : 0;
    const swingL = manual * Math.max(0, p.hipL.x - STANCE.hipX);
    const swingR = manual * Math.max(0, p.hipR.x - STANCE.hipX);
    const abdL = manual * Math.max(0, -p.hipL.z - STANCE.hipZ); // how far each leg is opened outwards
    const abdR = manual * Math.max(0, p.hipR.z - STANCE.hipZ);
    // leg taken far behind (scorpion / heel kick): torso tips forward to balance it
    const backL = manual * Math.max(0, STANCE.hipX - 0.2 - p.hipL.x);
    const backR = manual * Math.max(0, STANCE.hipX - 0.2 - p.hipR.x);
    if (layer === 'walk') { p.hipL.y = lerp(p.hipL.y, 0, t); p.hipR.y = lerp(p.hipR.y, 0, t); }

    // Torso: automatic lean forward over a kick / away from a sideways leg,
    // plus, in the BODY layer, the player's upper-body lean (left stick) and
    // the spine's share of the whole-body lean (right stick)
    let leanX = 0, leanZ = 0, head = 0;
    if (layer === 'body') {
      const upper = (s.ly > 0 ? s.ly * LEAN_BACK : s.ly * LEAN_FWD) * A.flexibility; // stick up = lean forward
      // (in the air the right stick rotates the whole body instead - see airControl)
      leanX = upper + (airborne ? 0 : -BODY_LEAN_SPINE * leanF);
      leanZ = -s.lx * LEAN_SIDE;                                   // stick right = lean right
      head = HEAD_FOLLOW * upper;                                  // the head follows (headers)
    }
    p.spine.x = lerp(p.spine.x, STANCE.spineX - 0.2 * (swingL + swingR) - 0.35 * (backL + backR) + leanX, t);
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
    P.assist(assistLevel * A.balance, dt, pelvisTilt, torsoTilt, {
      heading: this.heading,
      helpScale: layer === 'body' && !airborne ? 1 - 0.9 * leanMag : 1,
      keepWeightOverFeet: layer !== 'walk' && this.jumpTimer <= 0 && !leaningJump,
      // rotating on purpose in the air (BODY layer): don't pull upright
      airControl: inAir && layer === 'body',
    });
  }

  // BODY layer: the legs keep exactly the position they had (including the
  // thigh twist), plus the whole-body lean; triggers still bend the knees.
  holdLegs(s, t, legLean) {
    const p = this.player.pose, hold = this.legHold;
    for (const leg of ['L', 'R']) {
      const ln = legLean(leg);
      p['hip' + leg].x = lerp(p['hip' + leg].x, hold['hip' + leg].x + ln.hipX, t);
      p['hip' + leg].y = lerp(p['hip' + leg].y, hold['hip' + leg].y, t);
      p['hip' + leg].z = lerp(p['hip' + leg].z, hold['hip' + leg].z + ln.hipZ, t);
      p['ankle' + leg].x = lerp(p['ankle' + leg].x, hold['ankle' + leg].x + ln.ankleX, t);
      p['ankle' + leg].z = lerp(p['ankle' + leg].z, hold['ankle' + leg].z + ln.ankleZ, t);
    }
    p.kneeL = lerp(p.kneeL, clamp(this.kneeBase.L - s.l2 * 1.8, -2.4, 0), t);
    p.kneeR = lerp(p.kneeR, clamp(this.kneeBase.R - s.r2 * 1.8, -2.4, 0), t);
  }

  // out: + = leg opens outwards, stickY: stick Y (up is negative), trigger: knee bend
  manualLeg(leg, out, stickY, trigger, t) {
    const p = this.player.pose;
    const sign = leg === 'R' ? 1 : -1;
    const fwd = -stickY;
    const mag = Math.min(1, Math.hypot(out, fwd));

    // With the knee bent (trigger held) the leg can go much further behind and
    // across the body, and the thigh twists so the heel / shin leads:
    // sweep the stick round for a roundhouse, back + across for a scorpion / heel flick.
    const bent = clamp((trigger - 0.2) / 0.6, 0, 1);
    const backMax = lerp(HIP_BACK, HIP_BACK_BENT, bent);
    const inMax = lerp(HIP_IN, HIP_IN_BENT, bent);
    const flex = A.flexibility;
    const pitch = (fwd > 0 ? fwd * HIP_FWD : fwd * backMax) * flex;
    const abd = (out > 0 ? out * HIP_OUT : out * inMax) * flex;
    const hip = p['hip' + leg];
    hip.x = lerp(hip.x, clamp(STANCE.hipX + pitch, -1.5, 2.0), t);
    hip.z = lerp(hip.z, sign * clamp(STANCE.hipZ + abd, -1.1, 1.5), t);
    const twist = bent * (HIP_TWIST_OUT * Math.max(0, out) - HIP_TWIST_IN * Math.max(0, -out) + HIP_TWIST_BACK * Math.max(0, -fwd));
    hip.y = lerp(hip.y, sign * twist, t);

    // A lifted leg straightens by itself; the trigger bends it.
    this.kneeBase[leg] = lerp(STANCE.knee, -0.15, mag);
    const knee = this.kneeBase[leg] - trigger * 1.8;

    // Snap kick: letting go of a held trigger freezes the thigh where it is
    // and fires the shin + foot out hard from the knee (the striking motion).
    this.snap ??= {}; this.prevTrig ??= {};
    if ((this.prevTrig[leg] ?? 0) > 0.5 && trigger < 0.3) {
      this.snap[leg] = { time: SNAP_TIME, x: hip.x, y: hip.y, z: hip.z };
    }
    if (trigger > 0.5) this.snap[leg] = null; // squeezing again cancels it
    this.prevTrig[leg] = trigger;
    const snap = this.snap[leg];
    if (snap && snap.time > 0) {
      snap.time -= this.lastDt;
      hip.x = snap.x; hip.y = snap.y; hip.z = snap.z;       // thigh stays put
      p['knee' + leg] = SNAP_KNEE;                           // shin fires out
      p['ankle' + leg].x = -0.45;                            // toe pointed (laces)
      this.player.jointBoost['knee' + leg] = SNAP_BOOST * A.kickPower;
      this.player.jointBoost['hip' + leg] = SNAP_HIP_HOLD; // brace the thigh against the recoil
      return;
    }
    this.player.jointBoost['knee' + leg] = 1;
    this.player.jointBoost['hip' + leg] = 1;
    p['knee' + leg] = lerp(p['knee' + leg], clamp(knee, -2.4, 0), t);

    // Ankle: keeps the foot flat while standing, points the toe (laces) when the leg is up
    const ankle = p['ankle' + leg];
    ankle.x = lerp(ankle.x, lerp(STANCE.ankleX, -0.4, mag), t);
    ankle.z = lerp(ankle.z, -sign * STANCE.hipZ * (1 - mag), t);
  }
}

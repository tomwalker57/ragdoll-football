// Playing in goal (keeper sandbox for now - user: "build something in a practice
// environment so I can test it"): how the keeper's arms and legs answer the pad.
// Called by BodyController.step (controller.keeperMode) after the normal pose.
//
//  R1 held = HANDS: left stick = left arm, right stick = right arm (pointing where
//    the glove goes, as you see it: up = up over your head, out = out to that
//    side, down = down by your leg). Centred = hands up in front, ready.
//    L2 / R2 = close that glove: squeezing pulls it in (elbow in, the hands come
//    together - the catching shape). A catch needs BOTH gloves closed round the
//    ball (keepersandbox.js). Letting go of a firmly closed glove = a punch: the
//    arm shoots straight out the way it points.
//  No R1: L2 / R2 = a leg block - that leg goes out low and bent to stop a ball
//    going past it; both = the star (legs and arms spread wide, for a 1 v 1).
import { STANCE } from './ragdoll.js';

const READY = { x: 0.75, z: 0.3, elbow: 1.0 };   // hands up in front, elbows bent
const ARM_UP = 2.0;          // rad more shoulder lift with the stick pushed up (overhead)
const ARM_DOWN = 0.65;       // rad less with it pulled down (by your leg)
const ARM_OUT = 1.25;        // rad out to the side at full stick
const ARM_IN = 0.55;         // rad across the body
const GLOVE_IN = -0.12;      // rad: a closed glove's arm comes in to here (hands together)
const GLOVE_ELBOW = 0.75;    // rad: ...and the elbow bends at least this much
export const PUNCH_TIME = 0.18;   // s (real) an arm punches for
const PUNCH_FIRM = 0.5;      // a glove squeezed past this and let go quickly = a punch
const PUNCH_BOOST = 3.5;     // shoulder / elbow strength while punching
const HANDS_RATE = 1.8;      // the arms follow the sticks this much quicker than the rest
// leg blocks (no R1): the leg out low and bent; both = the star
const BLOCK_OUT = 0.85, BLOCK_HIP = 0.15, BLOCK_KNEE = -1.05, BLOCK_STAND_KNEE = -0.45;
const STAR_OUT = 0.6, STAR_ARMS = 1.5;

const lerp = (a, b, k) => a + (b - a) * k;

export function keeperLimbs(c, p, t, dt, o) {
  const P = c.player, h = c.hands, lb = c.holding ? null : c.legBlock;
  const st = c.keeperHands ??= { L: { g: 0, punch: 0 }, R: { g: 0, punch: 0 } };
  const tt = Math.min(1, t * HANDS_RATE);
  const real = c.realDt ? c.realDt(dt) : dt;
  // gloves and punches
  for (const leg of ['L', 'R']) {
    const a = st[leg], g = h ? (leg === 'L' ? h.l2 : h.r2) : 0;
    if (h && a.g > PUNCH_FIRM && g < 0.15 && !c.holding) a.punch = PUNCH_TIME;
    a.g = g;
    a.punch = Math.max(0, a.punch - real);
    const boost = a.punch > 0 ? PUNCH_BOOST : 1;
    P.jointBoost['shoulder' + leg] = boost; P.jointBoost['elbow' + leg] = boost;
  }
  c.gloves = { L: st.L.g, R: st.R.g, punching: st.L.punch > 0 || st.R.punch > 0 };

  // ---- arms ----
  if (h || c.holding) {
    for (const [leg, sx] of [['L', -1], ['R', 1]]) {
      const a = st[leg];
      const x = h ? (leg === 'L' ? h.lx : h.rx) : 0, y = h ? (leg === 'L' ? h.ly : h.ry) : 0;
      const up = -y, out = x * sx, m = Math.min(1, Math.hypot(x, y));
      let fx = READY.x + (up > 0 ? up * ARM_UP : up * ARM_DOWN);
      let ab = READY.z + Math.max(0, out) * ARM_OUT + Math.min(0, out) * ARM_IN;
      let el = READY.elbow * (1 - m) + 0.08 * m;
      if (a.g > 0) { ab = lerp(ab, GLOVE_IN, a.g * 0.75); el = lerp(el, Math.max(el, GLOVE_ELBOW), a.g); }
      if (c.holding) { fx = 0.85; ab = -0.1; el = 1.55; }   // the ball gathered into the chest
      if (a.punch > 0) { el = 0; fx = Math.max(fx, 1.2); }
      // (big combined angles make the spherical motor fight itself - see the hips)
      if (fx > 1.8) ab = Math.min(ab, 0.9);
      const k = a.punch > 0 ? 1 : tt, sh = p['shoulder' + leg];
      sh.x = lerp(sh.x, fx, k); sh.z = lerp(sh.z, sx * ab, k);
      p['elbow' + leg] = lerp(p['elbow' + leg], el, k);
    }
  }

  // ---- leg blocks and the star (no R1, on the grass) ----
  if (lb && !o.airborne && !o.busy && (lb.L > 0.05 || lb.R > 0.05)) {
    const star = Math.min(lb.L, lb.R), own = { L: Math.max(0, lb.L - star), R: Math.max(0, lb.R - star) };
    const S = STANCE;
    for (const [leg, sx, other] of [['L', -1, 'R'], ['R', 1, 'L']]) {
      const hip = p['hip' + leg], a = own[leg];
      hip.x = lerp(hip.x, lerp(S.hipX, BLOCK_HIP, a) - 0.25 * star, t);
      hip.z = lerp(hip.z, sx * (S.hipZ + BLOCK_OUT * a + STAR_OUT * star), t);
      // the blocking leg bends; the one you stand on gives a little too
      const knee = S.knee * (1 - 0.6 * star) + (BLOCK_KNEE - S.knee) * a + (BLOCK_STAND_KNEE) * own[other];
      p['knee' + leg] = lerp(p['knee' + leg], knee, t);
    }
    if (star > 0.05 && !h) {
      for (const [leg, sx] of [['L', -1], ['R', 1]]) {
        const sh = p['shoulder' + leg];
        sh.x = lerp(sh.x, 0.3, t * star); sh.z = lerp(sh.z, sx * STAR_ARMS, t * star);
        p['elbow' + leg] = lerp(p['elbow' + leg], 0.1, t * star);
      }
    }
  }
}

// where each glove is (world): the hand end of the forearm
export function handPoints(player) {
  const out = {};
  for (const leg of ['L', 'R']) {
    const b = player.parts['lowerArm' + leg].body, c = b.translation(), q = b.rotation();
    // local (0, -0.16, 0) rotated by q
    const x = 0, y = -0.16, z = 0;
    const ix = q.w * x + q.y * z - q.z * y, iy = q.w * y + q.z * x - q.x * z, iz = q.w * z + q.x * y - q.y * x, iw = -q.x * x - q.y * y - q.z * z;
    out[leg] = {
      x: c.x + ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
      y: c.y + iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
      z: c.z + iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
    };
  }
  return out;
}

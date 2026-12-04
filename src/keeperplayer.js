// Playing in goal (keeper sandbox for now - user: "build something in a practice
// environment so I can test it"): how the keeper's arms and legs answer the pad.
// Called by BodyController.step (controller.keeperMode) after the normal pose.
//
//  (user: arms are the DEFAULT in goal - no button; R1 held = move, L1 = lean / dive)
//  HANDS: left stick = left arm, right stick = right arm, turning in the
//    plane of his body (user: "the same plane as the keeper's body, not out in
//    front"): the arm points the way the stick does, as you see it - up = straight
//    up over your head, out = out to that side, down = down by your leg, up-out =
//    in between. Centred = arms down, a little out. The arm turns there at
//    ARM_SPEED, held firm (ARM_STIFF - the normal arm muscles are floppy).
//    L2 / R2 = that elbow: squeezing bends it, the forearm comes forward (the
//    catching shape). A catch needs BOTH squeezed with the ball between the gloves
//    (keepersandbox.js). Letting go of a firmly squeezed one = a punch: the elbow
//    snaps straight.
//  R1 (move) or L1 held: L2 / R2 = a leg block - that leg goes out low and bent to stop a ball
//    going past it; both = the star (legs and arms spread wide, for a 1 v 1).
import { STANCE } from './ragdoll.js';

const ARM_REST = 0.25;       // rad out from his side with the stick centred
const ARM_MAX = 2.95;        // rad: straight up (a touch past it = slightly across over his head)
const ARM_ACROSS = -0.2;     // rad: down and across the body
const ARM_FWD = 0.12;        // rad: the arm sits just in front of the body plane
const ARM_SPEED = 11;        // rad/s (real) an arm turns at
const ARM_STIFF = 7;         // shoulder strength × (normal arms are floppy)
const ELBOW_STIFF = 6;       // elbow strength ×
const ARM_DAMP = 1.6;        // extra damping on both (no wobble at the end of a move)
const ELBOW_REST = 0.25;     // rad, trigger off
const ELBOW_MAX = 1.75;      // rad, trigger fully squeezed
const ELBOW_SPEED = 14;      // rad/s (real)
export const PUNCH_TIME = 0.18;   // s (real) an arm punches for
const PUNCH_FIRM = 0.5;      // a glove squeezed past this and let go quickly = a punch
const PUNCH_BOOST = 2.5;     // × on top of the stiffness while punching
// leg blocks (no R1): the leg out low and bent; both = the star
const BLOCK_OUT = 0.85, BLOCK_HIP = 0.15, BLOCK_KNEE = -1.05, BLOCK_STAND_KNEE = -0.45;
const STAR_OUT = 0.6, STAR_ARMS = 1.5;

const lerp = (a, b, k) => a + (b - a) * k;

export function keeperLimbs(c, p, t, dt, o) {
  const P = c.player, h = c.hands, lb = c.holding ? null : c.legBlock;
  const st = c.keeperHands ??= { L: { g: 0, punch: 0, th: null, el: null }, R: { g: 0, punch: 0, th: null, el: null } };
  const real = c.realDt ? c.realDt(dt) : dt;
  const toward = (v, to, max) => v + Math.max(-max, Math.min(max, to - v));
  // gloves and punches
  for (const leg of ['L', 'R']) {
    const a = st[leg], g = h ? (leg === 'L' ? h.l2 : h.r2) : 0;
    if (h && a.g > PUNCH_FIRM && g < 0.15 && !c.holding) a.punch = PUNCH_TIME;
    a.g = g;
    a.punch = Math.max(0, a.punch - real);
  }
  c.gloves = { L: st.L.g, R: st.R.g, punching: st.L.punch > 0 || st.R.punch > 0 };

  // ---- arms: each turns in the body's plane to where its stick points ----
  if (h || c.holding) {
    for (const [leg, sx] of [['L', -1], ['R', 1]]) {
      const a = st[leg];
      const x = h ? (leg === 'L' ? h.lx : h.rx) : 0, y = h ? (leg === 'L' ? h.ly : h.ry) : 0;
      const up = -y, out = x * sx, m = Math.min(1, Math.hypot(x, y));
      // the stick's direction as an angle out from hanging down (0) through out (π/2) to up (π)
      let th = Math.atan2(out, -up);
      if (th < 0) th = th < -Math.PI / 2 ? ARM_MAX : Math.max(th, ARM_ACROSS);   // across the body: over the head / low in front
      th = Math.min(th, ARM_MAX);
      const w = Math.max(0, Math.min(1, (m - 0.2) / 0.3));   // a small push hardly moves it
      let want = ARM_REST + (th - ARM_REST) * w;
      let el = ELBOW_REST + (ELBOW_MAX - ELBOW_REST) * a.g;
      if (c.holding) { want = 0.35; el = 1.9; }   // the ball gathered into the chest
      if (a.th == null) { a.th = Math.abs(p['shoulder' + leg].z); a.el = p['elbow' + leg]; }
      a.th = toward(a.th, want, ARM_SPEED * real);
      a.el = a.punch > 0 ? 0 : toward(a.el, el, ELBOW_SPEED * real);
      const sh = p['shoulder' + leg];
      // forward a little more as it goes overhead, so the glove ends just in front of the head
      sh.x = ARM_FWD + 0.15 * Math.max(0, a.th - 2); sh.y = 0; sh.z = sx * a.th;
      p['elbow' + leg] = a.el;
      const boost = a.punch > 0 ? PUNCH_BOOST : 1;
      P.jointBoost['shoulder' + leg] = ARM_STIFF * boost; P.jointBoost['elbow' + leg] = ELBOW_STIFF * boost;
      P.jointDamp['shoulder' + leg] = ARM_DAMP; P.jointDamp['elbow' + leg] = ARM_DAMP;
    }
  } else {
    for (const leg of ['L', 'R']) { st[leg].th = null; P.jointBoost['shoulder' + leg] = 1; P.jointBoost['elbow' + leg] = 1; }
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

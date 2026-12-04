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
import * as THREE from 'three';
import { STANCE } from './ragdoll.js';

const V = new THREE.Vector3();   // (scratch)
const FWD = new THREE.Vector3(0, 0, -1), UP = new THREE.Vector3(0, 1, 0);
// the rest frame of an upper arm (torso frame): along the arm (hanging down), the
// way a bent elbow takes the forearm (forward), the elbow's axis (x)
const REST = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)).transpose();
const M = new THREE.Matrix4(), Q = new THREE.Quaternion();
// the upper arm's orientation (relative to the torso) pointing along d, the elbow bending forward
// (an arm reaching across the body - `across` 0..1 - bends its elbow UP instead: bending
// "forward, square to the arm" folded the forearm back to its own side, so squeezing
// threw the glove from his left back to his right)
function armQuat(d, across = 0) {
  const pref = FWD.clone().lerp(UP, across);
  const b = pref.clone().addScaledVector(d, -pref.dot(d));
  if (b.lengthSq() < 1e-4) b.set(0, 1, 0).addScaledVector(d, -d.y);   // (arm straight forward: elbow bends up)
  b.normalize();
  const a = new THREE.Vector3().crossVectors(d, b);
  Q.setFromRotationMatrix(M.makeBasis(d, b, a).multiply(REST));
  return { x: Q.x, y: Q.y, z: Q.z, w: Q.w };
}
// where an upper arm points now, in the torso's frame
function upperArmDir(P, leg) {
  const t = P.parts.torso.body.rotation(), u = P.parts['upperArm' + leg].body.rotation();
  const rel = new THREE.Quaternion(t.x, t.y, t.z, t.w).invert().multiply(new THREE.Quaternion(u.x, u.y, u.z, u.w));
  return new THREE.Vector3(0, -1, 0).applyQuaternion(rel);
}

const ARM_REST = 0.25;       // rad out from his side with the stick centred
const ARM_FWD = 0.12;        // the arm sits just in front of the body plane (forward part of its direction)
const ACROSS_ELBOW = 0.5;    // an arm right across the body bends its elbow only half as much
const ARM_ACROSS_FWD = 0.7; // pushed across the body the arm comes round the front this much (full across: ~50° past straight ahead; 1.2 only got the hand to the middle)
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

  // ---- arms: each points where its stick points, as you see it - any way round ----
  // (user: "both arms can do a full 360… I can reach both my arms out to the left,
  // the right one just doesn't reach as far"). In the plane of his body for up /
  // out / down; pushed ACROSS the body the arm swings round in FRONT of the chest
  // (ARM_ACROSS_FWD), so full across points ~40° past straight ahead on the other
  // side. Directions are in the torso's frame (x his right, y up, -z forward); the
  // arm turns toward its target at ARM_SPEED, and the whole orientation goes to the
  // ragdoll as a quaternion (P.armQuat - the shoulder frame follows it, see
  // Ragdoll.setArmFrame), with the upper arm turned so a bent elbow brings the
  // forearm forward (ELBOW_FWD: forward, square to the arm).
  P.armQuat = null;
  if (h || c.holding) {
    P.armQuat = {};
    for (const [leg, sx] of [['L', -1], ['R', 1]]) {
      const a = st[leg];
      const x = h ? (leg === 'L' ? h.lx : h.rx) : 0, y = h ? (leg === 'L' ? h.ly : h.ry) : 0;
      const m = Math.min(1, Math.hypot(x, y));
      const w = Math.max(0, Math.min(1, (m - 0.2) / 0.3));   // a small push hardly moves it
      const rest = V.set(sx * Math.sin(ARM_REST), -Math.cos(ARM_REST), -ARM_FWD).normalize().clone();
      let want = rest;
      if (w > 0) {
        const X = x / (m || 1), Y = -y / (m || 1), across = Math.max(0, -sx * X);
        const dir = V.set(X, Y, -(ARM_FWD + ARM_ACROSS_FWD * across)).normalize();
        want = rest.clone().lerp(dir, w).normalize();
      }
      let el = ELBOW_REST + (ELBOW_MAX - ELBOW_REST) * a.g;
      if (c.holding) { want = V.set(sx * 0.25, -0.7, -0.65).normalize().clone(); el = 1.9; }   // the ball gathered into the chest
      if (!a.d) { a.d = upperArmDir(P, leg); a.el = p['elbow' + leg]; }
      // turn toward it at ARM_SPEED
      const ang = a.d.angleTo(want), step = ARM_SPEED * real;
      if (ang <= step) a.d.copy(want);
      else {
        const axis = V.crossVectors(a.d, want);
        if (axis.lengthSq() < 1e-8) axis.set(0, 0, -1).cross(a.d);   // (straight opposite: go round the front)
        a.d.applyAxisAngle(axis.normalize(), step).normalize();
      }
      const across = Math.min(1, Math.max(0, -sx * a.d.x) / 0.6);   // how far across the body it reaches
      el *= 1 - ACROSS_ELBOW * across;
      a.el = a.punch > 0 ? 0 : toward(a.el, el, ELBOW_SPEED * real);
      P.armQuat[leg] = armQuat(a.d, across);
      p['elbow' + leg] = a.el;
      const boost = a.punch > 0 ? PUNCH_BOOST : 1;
      P.jointBoost['shoulder' + leg] = ARM_STIFF * boost; P.jointBoost['elbow' + leg] = ELBOW_STIFF * boost;
      P.jointDamp['shoulder' + leg] = ARM_DAMP; P.jointDamp['elbow' + leg] = ARM_DAMP;
    }
  } else {
    for (const leg of ['L', 'R']) { st[leg].d = null; P.jointBoost['shoulder' + leg] = 1; P.jointBoost['elbow' + leg] = 1; }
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

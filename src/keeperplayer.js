// Playing in goal (keeper sandbox for now - user: "build something in a practice
// environment so I can test it"): how the keeper's arms and legs answer the pad.
// Called by BodyController.step (controller.keeperMode) after the normal pose.
//
//  (user: R1 = hands, like R1 = legs outfield; no button = move, L1 = lean / dive.
//   For a while the arms were the default with R1 = move - the user went back.)
//  HANDS (R1): left stick = left arm, right stick = right arm. Centred = READY (elbows
//    bent, gloves up in front of the chest); a push reaches the arm straight out
//    from there the way the stick points, as you see it - up = over your head, out
//    = out to that side, down = down by your leg, across = round in front of you -
//    the elbow straightening as it goes (a half push = half way). It moves at
//    ARM_SPEED, held firm (ARM_STIFF - the normal arm muscles are floppy).
//    L2 / R2 = that elbow: squeezing bends it, the forearm comes forward (the
//    catching shape). A catch needs BOTH squeezed with the ball between the gloves
//    (keepersandbox.js). Letting go of a firmly squeezed one = a punch: the elbow
//    snaps straight.
//  No R1 (MOVE or L1): L2 / R2 = a leg block - that leg goes out low and bent to stop a ball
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

// sticks centred = ready: the upper arm's direction (out, down, forward parts) and elbow bend (rad)
const READY_ARM = { out: 0.3, down: 0.6, fwd: 0.75, elbow: 1.4 };
const REACH_FROM = 0.12, REACH_FULL = 0.75;   // stick amount: starts reaching out / fully out (a half push = half way)
const ARM_FWD = 0.12;      // the arm sits just in front of the body plane (forward part of its direction)
const ACROSS_ELBOW = 0.5;    // an arm right across the body bends its elbow only half as much
// Reaching ACROSS the body (user: "at 45 degrees up or down you can pretty much reach
// the same point with either arm if you tuck the other shoulder forward… right out
// sideways the closer arm is only a hand span further"): the far arm aims at the
// point the near arm would reach with that stick, ACROSS_SHORT × sideways² short of
// it and at least ACROSS_FRONT in front of the chest; the chest twists that way
// (spine, TWIST_MAX) and the far shoulder slides forward / in (PROTRACT, the
// shoulder joint's anchor - the shoulder blade).
const SHOULDER_AT = { x: 0.24, y: 0.17 };   // shoulder joint, torso frame (ragdoll.js build)
const ARM_LEN = 0.6;          // m, shoulder to the middle of the glove
const ACROSS_SHORT = 0.12, ACROSS_FRONT = 0.2;
const TWIST_MAX = 0.75;       // rad of chest twist with an arm right across
const TWIST_SPEED = 4;        // rad/s (real) (6: frantic side-to-side flailing swung the hips ±0.5 rad)
const PROTRACT = { in: 0.06, fwd: 0.12 }, PROTRACT_SPEED = 0.8;   // m, m/s (real)
// (exported so tests can try values: ARM.speed / stiff / damp)
export const ARM = {
  speed: 11,   // rad/s (real) an arm's aim turns at
  stiff: 10,   // shoulder strength × (normal arms are floppy)
  damp: 4,     // extra damping on shoulder + elbow (no wobble at the end of a move; the motors follow the aim's speed, so it doesn't slow the move)
  grav: 1,     // share of the arm's weight the shoulder carries
};
const SHOULDER_UP = 0.13;    // m from the upper arm's centre up to the shoulder joint
const ELBOW_STIFF = 6;       // elbow strength ×
const ELBOW_REST = 0.25;     // rad, the arm reached right out, trigger off
const ELBOW_MAX = 1.75;      // rad, trigger fully squeezed
const ELBOW_SPEED = 14;      // rad/s (real)
export const PUNCH_TIME = 0.18;   // s (real) an arm punches for
const PUNCH_FIRM = 0.5;      // a glove squeezed past this and let go quickly = a punch
const PUNCH_BOOST = 2.5;     // × on top of the stiffness while punching
// leg blocks (no R1): the leg out low and bent; both = the star
const BLOCK_OUT = 0.85, BLOCK_HIP = 0.15, BLOCK_KNEE = -1.05, BLOCK_STAND_KNEE = -0.45;
const STAR_OUT = 0.6, STAR_ARMS = 1.5;
const BLOCK_QUICK = 4, BLOCK_BOOST = 2.5;   // leg blocks: × the pose's follow rate (capped at straight there), × hip / knee strength
const REACH_BEND = 0.6, REACH_BOOST = 3;    // in the air: chest bend (rad) at full right stick, × spine strength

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
  // out / down; pushed ACROSS the body it reaches round in front of the chest to
  // nearly where the other arm would (see ACROSS_SHORT). Directions are in the torso's frame (x his right, y up, -z forward); the
  // arm turns toward its target at ARM_SPEED, and the whole orientation goes to the
  // ragdoll as a quaternion (P.armQuat - the shoulder frame follows it, see
  // Ragdoll.setArmFrame), with the upper arm turned so a bent elbow brings the
  // forearm forward (ELBOW_FWD: forward, square to the arm).
  P.armQuat = null; P.armVel = {}; P.jointVel = {};
  if (h || c.holding) {
    P.armQuat = {};
    // how far each arm reaches across (0..1): the chest twists towards it, its shoulder comes forward
    const stick = leg => {
      const x = h ? (leg === 'L' ? h.lx : h.rx) : 0, y = h ? (leg === 'L' ? h.ly : h.ry) : 0, m = Math.min(1, Math.hypot(x, y));
      return { x, y, m, w: Math.max(0, Math.min(1, (m - REACH_FROM) / (REACH_FULL - REACH_FROM))) };
    };
    const sL = stick('L'), sR = stick('R');
    const acr = (s, sx) => c.holding ? 0 : Math.max(0, -sx * s.x / (s.m || 1)) * s.w;
    const aL = Math.min(1, 1.4 * acr(sL, -1)), aR = Math.min(1, 1.4 * acr(sR, 1));   // (full twist from ~45° across)
    st.twist = toward(st.twist ?? 0, TWIST_MAX * (aR - aL), TWIST_SPEED * real);
    p.spine.y = st.twist;
    // the chest's real twist on the pelvis (the targets below are in the untwisted body frame)
    const tq = P.parts.torso.body.rotation(), pq = P.parts.pelvis.body.rotation();
    const rel = new THREE.Quaternion(pq.x, pq.y, pq.z, pq.w).invert().multiply(new THREE.Quaternion(tq.x, tq.y, tq.z, tq.w));
    const tau = 2 * Math.atan2(rel.y, rel.w);
    P.armShift ??= {};
    for (const [leg, sx, a] of [['L', -1, aL], ['R', 1, aR]]) {
      const sh = st[leg].shift ??= { x: 0, y: 0, z: 0 }, k = PROTRACT_SPEED * real;
      sh.x = toward(sh.x, -sx * PROTRACT.in * a, k); sh.z = toward(sh.z, -PROTRACT.fwd * a, k);
      P.armShift[leg] = sh;
    }
    for (const [leg, sx] of [['L', -1], ['R', 1]]) {
      const a = st[leg];
      const x = h ? (leg === 'L' ? h.lx : h.rx) : 0, y = h ? (leg === 'L' ? h.ly : h.ry) : 0;
      const m = Math.min(1, Math.hypot(x, y));
      const w = Math.max(0, Math.min(1, (m - REACH_FROM) / (REACH_FULL - REACH_FROM)));   // how far it reaches out from ready
      // (user: "neutral should have his arms central, bent in front of him… then he
      // extends his arms in any direction from there without having to swing round"):
      // centred = READY (upper arm forward, down and a little out, elbow bent - the
      // gloves up in front of the chest); a push goes straight from there towards the
      // stick's direction, the elbow straightening as it goes. Down = by your side.
      const ready = V.set(sx * READY_ARM.out, -READY_ARM.down, -READY_ARM.fwd).normalize().clone();
      let want = ready;
      if (w > 0) {
        // where the hand goes (body frame): from the shoulder on the side the stick
        // points to, an arm's length that way; the far arm a little short of it and in
        // front of the chest. Then aimed from this arm's (twisted, slid) shoulder.
        const X = x / (m || 1), Y = -y / (m || 1), across = Math.max(0, -sx * X);
        const near = Math.sign(X) || sx, dir = V.set(X, Y, -ARM_FWD).normalize();
        const pt = new THREE.Vector3(near * SHOULDER_AT.x, SHOULDER_AT.y, 0).addScaledVector(dir, ARM_LEN);
        if (across > 0) {
          pt.x -= near * ACROSS_SHORT * X * X;
          pt.z = Math.min(pt.z, -ACROSS_FRONT * across);
        }
        pt.applyAxisAngle(UP, -tau);   // (into the torso's frame)
        const sh = st[leg].shift;
        const aim = pt.sub(V.set(sx * SHOULDER_AT.x + sh.x, SHOULDER_AT.y, sh.z)).normalize();
        want = ready.clone().lerp(aim, w).normalize();
      }
      if (w > 0) { a.full = want.clone(); a.fullW = w; }
      let el = 0;   // (set below, once the arm has moved)
      if (c.holding) { want = V.set(sx * 0.25, -0.7, -0.65).normalize().clone(); el = 1.9; }   // the ball gathered into the chest
      if (!a.d) { a.d = upperArmDir(P, leg); a.el = p['elbow' + leg]; }
      // turn toward it at ARM_SPEED
      const d0 = a.d.clone(), el0 = a.el;
      const ang = a.d.angleTo(want), step = ARM.speed * real;
      if (ang <= step) a.d.copy(want);
      else {
        const axis = V.crossVectors(a.d, want);
        if (axis.lengthSq() < 1e-8) axis.set(0, 0, -1).cross(a.d);   // (straight opposite: go round the front)
        a.d.applyAxisAngle(axis.normalize(), step).normalize();
      }
      // the elbow straightens in step with how far the arm has actually got from ready
      // towards where it's reaching (straightening at its own speed swung the forearm
      // out first: the hand strayed ~0.45 m off a straight path)
      if (!c.holding) {
        const prog = a.full ? Math.min(1, ready.angleTo(a.d) / Math.max(0.05, ready.angleTo(a.full))) : 0;
        const ext = READY_ARM.elbow + (ELBOW_REST - READY_ARM.elbow) * prog * (a.fullW ?? 0);
        el = ext + (ELBOW_MAX - ext) * a.g;
      }
      const across = Math.min(1, Math.max(0, -sx * a.d.x) / 0.6);   // how far across the body it reaches
      el *= 1 - ACROSS_ELBOW * across;
      a.el = a.punch > 0 ? 0 : toward(a.el, el, ELBOW_SPEED * real);
      P.armQuat[leg] = armQuat(a.d, across);
      p['elbow' + leg] = a.el;
      // how fast the aim is moving (torso frame, rad/s of game time), for the motors to
      // follow: with a target velocity of zero their damping fought every move - the
      // arm lagged up to 0.6 rad (1.45 with more damping), then swung past
      const turned = d0.angleTo(a.d);
      P.armVel[leg] = turned > 1e-6 ? V.crossVectors(d0, a.d).normalize().multiplyScalar(turned / dt).clone() : null;
      P.jointVel['elbow' + leg] = a.punch > 0 ? 0 : (a.el - el0) / dt;
      // the shoulder carries the arm's weight (like LEGS_HOLD_GRAV for a held leg): out
      // to the side it sagged ~0.1–0.15 rad below its aim and never got there
      {
        const ub = P.parts['upperArm' + leg].body, q = ub.rotation(), c0 = ub.translation();
        // the shoulder = the upper arm's top end, local (0, SHOULDER_UP, 0)
        const sxw = c0.x + 2 * (q.x * q.y - q.w * q.z) * SHOULDER_UP, szw = c0.z + 2 * (q.y * q.z + q.w * q.x) * SHOULDER_UP;
        let tx = 0, tz = 0;
        for (const part of ['upperArm', 'lowerArm']) {
          const b = P.parts[part + leg].body, pp = b.translation(), mg = b.mass() * 9.81;
          tx -= (pp.z - szw) * mg; tz += (pp.x - sxw) * mg;
        }
        const k = ARM.grav * dt;
        ub.applyTorqueImpulse({ x: tx * k, y: 0, z: tz * k }, true);
        P.parts.torso.body.applyTorqueImpulse({ x: -tx * k, y: 0, z: -tz * k }, true);
      }
      const boost = a.punch > 0 ? PUNCH_BOOST : 1;
      P.jointBoost['shoulder' + leg] = ARM.stiff * boost; P.jointBoost['elbow' + leg] = ELBOW_STIFF * boost;
      P.jointDamp['shoulder' + leg] = ARM.damp; P.jointDamp['elbow' + leg] = ARM.damp;
    }
  } else {
    for (const leg of ['L', 'R']) { st[leg].d = null; P.jointBoost['shoulder' + leg] = 1; P.jointBoost['elbow' + leg] = 1; }
    st.twist = 0;
    // a slid shoulder eases back (snapping the anchor home jolted the arm)
    for (const leg of ['L', 'R']) {
      const sh = st[leg].shift;
      if (!sh) continue;
      const k = PROTRACT_SPEED * real;
      sh.x = toward(sh.x, 0, k); sh.z = toward(sh.z, 0, k);
      if (Math.abs(sh.x) + Math.abs(sh.z) < 1e-4) { st[leg].shift = null; if (P.armShift) delete P.armShift[leg]; }
    }
  }

  // ---- in the air (or flying from a right-stick save): the right stick bends the chest that way, quickly ----
  // (user: "a slight upper body reangle to reach a ball you're nearly at, a speedy one")
  const r = c.keeperReach;
  if (r && !h) {
    p.spine.x = REACH_BEND * r.y; p.spine.z = REACH_BEND * -r.x;   // (signs measured: head goes the way you push)
    P.jointBoost.spine = Math.max(P.jointBoost.spine ?? 1, REACH_BOOST);
  }

  // ---- leg blocks and the star (no R1, on the grass) ----
  // (user: "the L2 / R2 leg reactions should be quicker"): the targets jump straight
  // there and the hips / knees are BLOCK_BOOST stronger while blocking
  const blocking = lb && !o.airborne && !o.busy && (lb.L > 0.05 || lb.R > 0.05);
  if (blocking) {
    const star = Math.min(lb.L, lb.R), own = { L: Math.max(0, lb.L - star), R: Math.max(0, lb.R - star) };
    const S = STANCE, k = Math.min(1, t * BLOCK_QUICK);
    for (const [leg, sx, other] of [['L', -1, 'R'], ['R', 1, 'L']]) {
      const hip = p['hip' + leg], a = own[leg];
      hip.x = lerp(hip.x, lerp(S.hipX, BLOCK_HIP, a) - 0.25 * star, k);
      hip.z = lerp(hip.z, sx * (S.hipZ + BLOCK_OUT * a + STAR_OUT * star), k);
      // the blocking leg bends; the one you stand on gives a little too
      const knee = S.knee * (1 - 0.6 * star) + (BLOCK_KNEE - S.knee) * a + (BLOCK_STAND_KNEE) * own[other];
      p['knee' + leg] = lerp(p['knee' + leg], knee, k);
      if (a + star > 0.05) { P.jointBoost['hip' + leg] = BLOCK_BOOST; P.jointBoost['knee' + leg] = BLOCK_BOOST; }
    }
    st.blocked = true;
  } else if (st.blocked) {
    st.blocked = false;
    for (const leg of ['L', 'R']) { P.jointBoost['hip' + leg] = 1; P.jointBoost['knee' + leg] = 1; }
  }
  if (blocking) {
    const star = Math.min(lb.L, lb.R);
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

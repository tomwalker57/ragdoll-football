// Active ragdoll: rigid body parts joined by joints, driven by joint motors
// towards a target "pose". The player changes the pose; physics does the rest.
import * as THREE from 'three';
import { ATTRIBUTES } from './attributes.js';
import { playerParts } from './looks.js';
// scratch for palmsForward
const THREE_ = { n: new THREE.Vector3(), u: new THREE.Vector3(), f: new THREE.Vector3(), x: new THREE.Vector3(),
  y: new THREE.Vector3(), z: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), qi: new THREE.Quaternion() };

// Collision groups: (memberships << 16) | filter
// Ragdoll parts are in group 2 and only collide with group 1 (world, ball),
// so the body never collides with itself.
export const GROUP_WORLD = (0x0001 << 16) | 0xffff;
const GROUP_RAGDOLL = (0x0002 << 16) | 0x0001;

const DENSITY = 1000; // roughly human tissue, kg/m^3
// keeper gloves (setGloves). Light: heavy ones (3×) made the arms swing ~1 m and
// knocked him over; a braced hand's parry is done by keepersandbox.js instead.
const GLOVE_R = 0.075, GLOVE_DENSITY = 0.3, GLOVE_BOUNCE = 0.25;
const YAW_HOLD = 1000;  // how firmly the pelvis keeps facing the controlled heading
const YAW_DAMP = 0.2;   // damping of twisting (per step, x assist level)

// Overall muscle strength. Lower = floppier and harder to control, higher = stiffer.
// ~3 is very wobbly, ~8 is quite rigid.
export const MUSCLE_STRENGTH = 8;

// Relative motor strength per joint: [stiffness, damping] (acceleration-based, so
// mass-independent). Scaled by MUSCLE_STRENGTH and the player's strength
// attribute for that body area (attributes.js).
const BASE_GAINS = {
  spine: [2500, 120],
  neck: [800, 50],
  hip: [2000, 100],
  knee: [2000, 100],
  ankle: [1200, 60],
  shoulder: [300, 30],
  elbow: [200, 20],
};
const BODY_AREA = { spine: 'core', neck: 'neck', hip: 'legs', knee: 'legs', ankle: 'legs', shoulder: 'arms', elbow: 'arms' };
function gainsFor(strength) {
  return Object.fromEntries(Object.entries(BASE_GAINS).map(([k, [s, d]]) => {
    const m = MUSCLE_STRENGTH * (strength[BODY_AREA[k]] ?? 1);
    return [k, [s * m, d * Math.sqrt(m)]];
  }));
}

// Athletic ready stance: feet wider than hips, knees and hips softly bent,
// slight forward lean. Lower centre of gravity = easier to stay upright.
export const STANCE = {
  hipX: 0.4,    // hip flex (rad)
  hipZ: 0.22,   // each leg opened outwards (rad) -> feet ~40 cm apart
  knee: -0.8,   // knee bend (rad)
  ankleX: 0.4,  // keeps the foot flat given the hip + knee bend
  spineX: -0.1, // slight forward lean
};

const LEG_JOINTS = new Set(['hip', 'knee', 'ankle']);
// a rotation vector (rad about x, y, z - how a spherical joint's pose targets read) as a quaternion
function rotVecQuat(x, y, z) {
  const a = Math.hypot(x, y, z);
  if (a < 1e-9) return { x: 0, y: 0, z: 0, w: 1 };
  const s = Math.sin(a / 2) / a;
  return { x: x * s, y: y * s, z: z * s, w: Math.cos(a / 2) };
}

const SKIN = 0xe0ac69;
const SHIRT = 0x2f6fd6;
const SHORTS = 0xf2f2f2;
const SOCKS = 0x2f6fd6;
const BOOTS = 0x222222;

export class Ragdoll {
  constructor(RAPIER, world, scene) {
    this.R = RAPIER;
    this.world = world;
    this.scene = scene;
    this.parts = {};
    this.joints = {};
    this.legBoost = 1; // temporary leg strength multiplier (jump take-off)
    this.jointBoost = {}; // temporary per-joint strength multipliers, e.g. { kneeR: 3 } for a snap kick
    this.jointDamp = {};  // temporary per-joint extra damping, e.g. { hipR: 4 } for a leg held still (cleared every step)
    this.applyAttributes();
    this.build();
    this.dress(playerParts());
    this.totalMass = Object.values(this.parts).reduce((m, p) => m + p.body.mass(), 0);
    this.pose = this.restPose();
  }

  // Sliding (slide tackle): the body skims over the grass instead of gripping it
  setSliding(on) {
    // (Rapier averages the two surfaces' friction by default, so the grass's grip
    // would still half-stop a "slippery" body - use the lower of the two instead)
    const rule = this.R.CoefficientCombineRule;
    this.footGrip = null;
    for (const p of Object.values(this.parts)) {
      p.collider.setFriction(on ? 0.06 : p.friction);
      p.collider.setFrictionCombineRule(on ? rule.Min : rule.Average);
    }
  }

  // the feet's grip on their own (null = normal): the keeper's starfish slides them apart
  setFootGrip(f) {
    if (this.footGrip === f) return;
    this.footGrip = f;
    const rule = this.R.CoefficientCombineRule;
    for (const n of ['footL', 'footR']) {
      const p = this.parts[n];
      p.collider.setFriction(f == null ? p.friction : f);
      p.collider.setFrictionCombineRule(f == null ? rule.Average : rule.Min);
    }
  }

  // Re-read muscle strength from the player's attributes (call after an upgrade)
  applyAttributes() {
    this.gains = gainsFor(ATTRIBUTES.strength);
  }

  // ---------- construction ----------

  addPart(name, shape, pos, color) {
    const { R, world } = this;
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(pos[0], pos[1], pos[2])
      .setLinearDamping(0.05)
      .setAngularDamping(0.6)
      .setCanSleep(false)
      .setCcdEnabled(!!shape.ccd) // fast parts (feet, shins, head) mustn't pass through the ball
      .setSoftCcdPrediction(shape.ccd ? 0.3 : 0); // (and get their contacts with it a step early - see ball.js)
    const body = world.createRigidBody(desc);

    let cdesc, geom;
    if (shape.type === 'capsule') {
      cdesc = R.ColliderDesc.capsule(shape.hh, shape.r);
      geom = new THREE.CapsuleGeometry(shape.r, shape.hh * 2, 6, 12);
    } else if (shape.type === 'box') {
      cdesc = R.ColliderDesc.cuboid(shape.hx, shape.hy, shape.hz);
      geom = new THREE.BoxGeometry(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    } else {
      cdesc = R.ColliderDesc.ball(shape.r);
      geom = new THREE.SphereGeometry(shape.r, 20, 14);
    }
    cdesc.setDensity(DENSITY).setFriction(shape.friction ?? 0.8).setCollisionGroups(GROUP_RAGDOLL);
    const collider = world.createCollider(cdesc, body);
    // How bouncy each part is (user: "chest control is hard, the ball bounces off him
    // aggressively… head and foot a little harder than the chest or thigh"):
    // multiplied with the other surface (ball 0.65, so chest ~0.08, thigh ~0.12,
    // foot ~0.33, head ~0.39; it used to be an average, ~0.33 off everything).
    // Feet on the grass (0.5) stay at 0.25 as before.
    const bounce = /^(torso|pelvis)/.test(name) ? 0.12 : /^thigh/.test(name) ? 0.18 : /^shin/.test(name) ? 0.45 : /^foot/.test(name) ? 0.5 : name === 'head' ? 0.6 : 0.3;
    collider.setRestitution(bounce);
    collider.setRestitutionCombineRule(R.CoefficientCombineRule.Multiply);

    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // smallest half-size of the part, used to tell when it's resting on the ground
    const reach = shape.type === 'box' ? Math.min(shape.hx, shape.hy, shape.hz) : shape.r;
    this.parts[name] = { body, mesh, start: pos.slice(), reach, collider, friction: shape.friction ?? 0.8 };
  }

  // Swap the plain collider-shaped meshes for the shaped body parts in looks.js
  // (same body frames, so the physics is untouched)
  // change kit later (keeper sandbox): the parts keep their own top-level groups -
  // replays record those - only what's inside them is swapped
  setOutfit(groups) {
    for (const [name, grp] of Object.entries(groups)) {
      const p = this.parts[name];
      if (!p) continue;
      p.mesh.clear();
      for (const c of [...grp.children]) p.mesh.add(c);
    }
  }
  // see-through (in goal, while his own body hides the ball - main.js): 1 = solid
  setFade(a) {
    if (Math.abs((this.fade ?? 1) - a) < 1e-3) return;
    this.fade = a;
    for (const p of Object.values(this.parts)) p.mesh.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        const u = m.userData;
        if (u.baseOpacity == null) { u.baseOpacity = m.opacity; u.baseTransparent = m.transparent; u.baseDepthWrite = m.depthWrite; }
        m.opacity = u.baseOpacity * a;
        const tr = a < 0.999 || u.baseTransparent;
        if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; }
        m.depthWrite = a > 0.95 ? u.baseDepthWrite : false;
      }
    });
  }
  dress(groups) {
    for (const [name, grp] of Object.entries(groups)) {
      const p = this.parts[name];
      if (!p) continue;
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh = grp;
      this.scene.add(grp);
    }
  }

  addJoint(name, a, b, anchor, type, gainKey) {
    const { R, world, parts } = this;
    const pa = parts[a].start, pb = parts[b].start;
    const a1 = { x: anchor[0] - pa[0], y: anchor[1] - pa[1], z: anchor[2] - pa[2] };
    const a2 = { x: anchor[0] - pb[0], y: anchor[1] - pb[1], z: anchor[2] - pb[2] };
    const data = type === 'revolute'
      ? R.JointData.revolute(a1, a2, { x: 1, y: 0, z: 0 })
      : R.JointData.spherical(a1, a2);
    const joint = world.createImpulseJoint(data, parts[a].body, parts[b].body, true);
    joint.setContactsEnabled(false);
    this.joints[name] = { joint, type, gainKey, isLeg: LEG_JOINTS.has(gainKey) };
  }

  build() {
    const P = (n, s, p, c) => this.addPart(n, s, p, c);
    // Torso
    P('pelvis', { type: 'box', hx: 0.14, hy: 0.09, hz: 0.1 }, [0, 1.0, 0], SHORTS);
    P('torso', { type: 'capsule', hh: 0.14, r: 0.14 }, [0, 1.36, 0], SHIRT);
    P('head', { type: 'ball', r: 0.11, ccd: true }, [0, 1.8, 0], SKIN);
    // Legs and arms (left = -X, the player faces -Z)
    for (const [side, sx] of [['L', -1], ['R', 1]]) {
      P('thigh' + side, { type: 'capsule', hh: 0.15, r: 0.07 }, [0.1 * sx, 0.7, 0], SHORTS);
      P('shin' + side, { type: 'capsule', hh: 0.13, r: 0.06, ccd: true }, [0.1 * sx, 0.28, 0], SOCKS);
      P('foot' + side, { type: 'box', hx: 0.05, hy: 0.035, hz: 0.12, friction: 1.2, ccd: true }, [0.1 * sx, 0.035, -0.05], BOOTS);
      P('upperArm' + side, { type: 'capsule', hh: 0.09, r: 0.05 }, [0.24 * sx, 1.41, 0], SHIRT);
      P('lowerArm' + side, { type: 'capsule', hh: 0.085, r: 0.045 }, [0.24 * sx, 1.135, 0], SKIN);
    }

    const J = (n, a, b, anchor, type, g) => this.addJoint(n, a, b, anchor, type, g);
    J('spine', 'pelvis', 'torso', [0, 1.08, 0], 'spherical', 'spine');
    J('neck', 'torso', 'head', [0, 1.68, 0], 'spherical', 'neck');
    for (const [side, sx] of [['L', -1], ['R', 1]]) {
      J('hip' + side, 'pelvis', 'thigh' + side, [0.1 * sx, 0.92, 0], 'spherical', 'hip');
      J('knee' + side, 'thigh' + side, 'shin' + side, [0.1 * sx, 0.48, 0], 'revolute', 'knee');
      J('ankle' + side, 'shin' + side, 'foot' + side, [0.1 * sx, 0.08, 0], 'spherical', 'ankle');
      J('shoulder' + side, 'torso', 'upperArm' + side, [0.24 * sx, 1.53, 0], 'spherical', 'shoulder');
      J('elbow' + side, 'upperArm' + side, 'lowerArm' + side, [0.24 * sx, 1.27, 0], 'revolute', 'elbow');
    }
  }

  // ---------- pose ----------

  // Target angles in radians. Spherical joints: {x, y, z} rotations about the
  // world axes at rest (x = pitch, z = roll). Revolute joints: a single angle about X.
  restPose() {
    const S = STANCE;
    return {
      spine: { x: S.spineX, y: 0, z: 0 },
      neck: { x: 0, y: 0, z: 0 },
      hipL: { x: S.hipX, y: 0, z: -S.hipZ }, hipR: { x: S.hipX, y: 0, z: S.hipZ },
      kneeL: S.knee, kneeR: S.knee,
      ankleL: { x: S.ankleX, y: 0, z: S.hipZ }, ankleR: { x: S.ankleX, y: 0, z: -S.hipZ },
      shoulderL: { x: 0, y: 0, z: -0.35 }, shoulderR: { x: 0, y: 0, z: 0.35 },
      elbowL: 0.4, elbowR: 0.4,
    };
  }

  applyPose() {
    const { JointAxis } = this.R;
    for (const [name, j] of Object.entries(this.joints)) {
      const t = this.pose[name];
      const boost = (j.isLeg ? this.legBoost : 1) * (this.jointBoost[name] ?? 1);
      const [k0, d0] = this.gains[j.gainKey];
      // (limp < 1: lying fallen - weak muscles, full damping, so he lies still)
      // (a leg kicking while he lies there has its muscles back: unlimp)
      const k = k0 * boost * (this.unlimp?.[name] ? 1 : (this.limp ?? 1)), d = d0 * Math.sqrt(boost) * (this.jointDamp[name] ?? 1);
      if (j.type === 'revolute') {
        // (a target that's moving: its speed too, so the damping doesn't fight the move - keeper arms)
        const v = this.jointVel?.[name];
        if (v) j.joint.configureMotor(t, v, k, d); else j.joint.configureMotorPosition(t, k, d);
      } else {
        // This Rapier build doesn't expose per-axis motors on spherical joints
        // in its JS wrapper, so call the underlying joint set directly.
        const raw = j.joint.rawSet, h = j.joint.handle;
        let tx = t.x, ty = t.y, tz = t.z;
        if (this.armFrame && j.gainKey === 'shoulder') {
          // (in goal: the joint's frame IS the target orientation, the motor holds it at zero - see setArmFrame)
          const side = name.slice(-1), q = this.armQuat?.[side] ?? rotVecQuat(t.x, t.y, t.z);
          // (the anchor may slide a little - the shoulder coming forward across the chest, armShift)
          const base = this.shoulderBase[side], sh = this.armShift?.[side];
          j.joint.setLocalFrame1(sh ? { x: base.x + sh.x, y: base.y + sh.y, z: base.z + sh.z } : base, q);
          tx = ty = tz = 0;
          // ...and the frame's own turning speed as the motor's target velocity (in the
          // frame's axes), so its damping only resists wobble, not the move itself
          const w = this.armVel?.[side];
          if (w) {
            const qi = new THREE.Quaternion(-q.x, -q.y, -q.z, q.w), v = new THREE.Vector3(w.x, w.y, w.z).applyQuaternion(qi);
            raw.jointConfigureMotor(h, JointAxis.AngX, 0, v.x, k, d);
            raw.jointConfigureMotor(h, JointAxis.AngY, 0, v.y, k, d);
            raw.jointConfigureMotor(h, JointAxis.AngZ, 0, v.z, k, d);
            continue;
          }
        }
        raw.jointConfigureMotorPosition(h, JointAxis.AngX, tx, k, d);
        raw.jointConfigureMotorPosition(h, JointAxis.AngY, ty, k, d);
        raw.jointConfigureMotorPosition(h, JointAxis.AngZ, tz, k, d);
      }
    }
  }

  // In goal the gloves are real: a ball collider on the hand end of each forearm (the
  // forearm capsule stops 3 cm short of the hand, so a ball "off the glove" went
  // straight through it), and the forearms get CCD like the feet.
  setGloves(on) {
    const { R, world } = this;
    if (!!this.gloveColliders === !!on) return;
    for (const side of ['L', 'R']) this.parts['lowerArm' + side].body.enableCcd(!!on);
    if (on) {
      this.gloveColliders = ['L', 'R'].map((side) => {
        const body = this.parts['lowerArm' + side].body;
        body.setSoftCcdPrediction(0.3);
        const c = world.createCollider(R.ColliderDesc.ball(GLOVE_R).setTranslation(0, -0.17, 0)
          .setDensity(DENSITY * GLOVE_DENSITY).setFriction(1).setCollisionGroups(GROUP_RAGDOLL), body);
        c.setRestitution(GLOVE_BOUNCE); c.setRestitutionCombineRule(R.CoefficientCombineRule.Multiply);
        return c;
      });
    } else {
      for (const c of this.gloveColliders) world.removeCollider(c, true);
      for (const side of ['L', 'R']) this.parts['lowerArm' + side].body.setSoftCcdPrediction(0);
      this.gloveColliders = null;
    }
  }

  // In goal the arms go anywhere - up over the head, across the body (user: "both
  // arms can do a full 360"). A spherical motor only holds angles up to ~1.5 rad from
  // its zero (overhead from the rest pose left the hands at head height wobbling
  // 0.5–1 m), so in goal each step the shoulder joint's frame is SET to the target
  // orientation and the motor just holds it at zero: any orientation works as long as
  // the arm keeps up with its target (keeperplayer.js moves it at a limited speed).
  // The orientation: `armQuat[side]` (keeperplayer.js, hands) or the usual pose
  // targets read as a rotation vector (the normal arm swing, the star).
  setArmFrame(on) {
    if (!!this.armFrame === !!on) return;
    this.armFrame = !!on; this.armQuat = null; this.armVel = null; this.jointVel = null; this.armShift = null;
    if (on) {
      this.shoulderBase ??= {};
      for (const side of ['L', 'R']) { const a = this.joints['shoulder' + side].joint.anchor1(); this.shoulderBase[side] = { x: a.x, y: a.y, z: a.z }; }
    }
    if (!on) this.resetWrists();
    if (!on) for (const side of ['L', 'R']) {
      const j = this.joints['shoulder' + side].joint;
      j.setLocalFrame1(this.shoulderBase?.[side] ?? j.anchor1(), { x: 0, y: 0, z: 0, w: 1 });
    }
  }

  // ---------- balance assist ----------

  // Helps the player stay on their feet. level 0 = off, 1 = full help.
  //  - tips pelvis and torso towards a target tilt (so it works *with* leans
  //    and side-volley shapes instead of always forcing straight up)
  //  - keeps the body's weight over whichever feet are on the ground
  //  - relaxes in the air so scissor / bicycle kicks are possible
  assist(level, dt, pelvisTilt = { x: 0, z: 0 }, torsoTilt = { x: 0, z: 0 }, opts = {}) {
    if (level <= 0) return;
    const grounded = this.groundedFeet();
    const airborne = this.airborne;
    // (in the air: no righting - landing upright is your own job)
    const uprightScale = airborne ? 0 : 1;

    // Don't fight a rotation you earned at take-off (flips, overhead kicks)
    const tw = this.parts.torso.body.angvel();
    const spinning = opts.airControl || (airborne && Math.hypot(tw.x, tw.z) > 1.5);
    const help = opts.helpScale ?? 1; // < 1 while the player deliberately leans
    const uprightK = spinning ? 0 : uprightScale * help;
    const heading = opts.heading ?? 0;
    const fwd = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
    for (const [name, kp, tilt] of [['pelvis', 900, pelvisTilt], ['torso', 900, torsoTilt]]) {
      // tilt is relative to the way the body faces
      const up = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(tilt.x, heading, tilt.z, 'YXZ'));
      const body = this.parts[name].body;
      const r = body.rotation();
      const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const bodyUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const axis = new THREE.Vector3().crossVectors(bodyUp, up);
      const sin = axis.length();
      const angle = Math.atan2(sin, bodyUp.dot(up));
      const torque = sin > 1e-6 ? axis.multiplyScalar((kp * level * uprightK * angle) / sin) : new THREE.Vector3();

      if (name === 'pelvis' && !airborne) {
        // face the controlled heading
        const bodyFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        bodyFwd.y = 0;
        if (bodyFwd.lengthSq() > 1e-4) {
          bodyFwd.normalize();
          const yawErr = Math.atan2(new THREE.Vector3().crossVectors(bodyFwd, fwd).y, bodyFwd.dot(fwd));
          torque.y += (opts.yawHold ?? YAW_HOLD) * (opts.yawScale ?? 1) * level * yawErr; // (firm, so the stride doesn't twist him about)
        }
      }
      body.applyTorqueImpulse({ x: torque.x * dt, y: torque.y * dt, z: torque.z * dt }, true);

      // Damping applied directly to velocity (stable at any strength)
      const w = body.angvel();
      const damp = 1 - 0.12 * level * uprightK;
      const yawDamp = airborne ? 1 : 1 - (opts.yawDamp ?? YAW_DAMP) * (opts.yawScale ?? 1) * level;
      body.setAngvel({ x: w.x * damp, y: w.y * yawDamp, z: w.z * damp }, true);
    }

    // Keep the centre of mass over the planted feet (a real player shifts
    // their weight onto the standing leg before kicking)
    if (opts.keepWeightOverFeet && grounded.length > 0) {
      const { com, vel } = this.centreOfMass();
      let sx = 0, sz = 0;
      // (opts.feet: balance over these feet only - e.g. the standing leg while
      // the other one is being moved about, even if it brushes the grass)
      const over = opts.feet ?? grounded;
      for (const leg of over) {
        const f = this.parts['foot' + leg].body.translation();
        sx += f.x; sz += f.z;
      }
      sx /= over.length; sz /= over.length;
      // (opts.comOffset: hold the weight this far off the feet - a deliberate
      // lean from the ankles; without it the help pulled the weight back over
      // the feet and the only way left to lean was to stick the hips out behind)
      if (opts.comOffset) { sx += opts.comOffset.x; sz += opts.comOffset.z; }
      const M = this.totalMass;
      let fx = M * level * help * (20 * (sx - com.x) - 5 * vel.x);
      let fz = M * level * help * (20 * (sz - com.z) - 5 * vel.z);
      const max = M * 6 * (opts.comBoost ?? 1);
      const mag = Math.hypot(fx, fz);
      if (mag > max) { fx *= max / mag; fz *= max / mag; }
      this.parts.pelvis.body.applyImpulse({ x: fx * dt, y: 0, z: fz * dt }, true);
    }
  }

  // Add a rotation (rad/s, world axis vector) to the whole body as one piece,
  // around its centre of mass.
  addSpin(d) {
    const { com } = this.centreOfMass();
    for (const p of Object.values(this.parts)) {
      const t = p.body.translation(), v = p.body.linvel(), av = p.body.angvel();
      const rel = new THREE.Vector3(t.x - com.x, t.y - com.y, t.z - com.z);
      const dv = new THREE.Vector3().crossVectors(d, rel); // rigid rotation velocity
      p.body.setLinvel({ x: v.x + dv.x, y: v.y + dv.y, z: v.z + dv.z }, true);
      p.body.setAngvel({ x: av.x + d.x, y: av.y + d.y, z: av.z + d.z }, true);
    }
  }

  // Current whole-body rotation speed (rad/s) relative to a heading, measured
  // on the pelvis: pitch + = rotating backwards, roll + = rolling right.
  getSpin(heading = 0) {
    const w = this.parts.pelvis.body.angvel();
    const right = { x: Math.cos(heading), z: -Math.sin(heading) };
    const fwd = { x: -Math.sin(heading), z: -Math.cos(heading) };
    return { pitch: w.x * right.x + w.z * right.z, roll: w.x * fwd.x + w.z * fwd.z, yaw: w.y };
  }

  // Nudge the whole body's rotation towards a target (fraction k of the gap per call)
  steerSpin(target, heading, k) {
    const cur = this.getSpin(heading);
    const right = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const fwd = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
    const d = right.multiplyScalar((target.pitch - cur.pitch) * k).add(fwd.multiplyScalar((target.roll - cur.roll) * k));
    if (target.yaw !== undefined) d.y += (target.yaw - cur.yaw) * k; // twist about the vertical axis
    this.addSpin(d);
  }

  // Set the whole body's forward/back (pitch) and sideways (roll) rotation
  // speed, in rad/s relative to a heading, leaving yaw alone.
  setSpin(pitch, roll, heading = 0) {
    this.steerSpin({ pitch, roll }, heading, 1);
  }

  // How far the whole body's weight leans away from the feet (rad), relative
  // to a heading: the angle of the line from the planted feet to the centre
  // of mass. back = + weight behind the feet, right = + weight to the right.
  // This is what really decides whether a jump makes you rotate.
  weightLean(heading = 0) {
    const feet = this.groundedFeet();
    const use = feet.length ? feet : ['L', 'R'];
    let fx = 0, fz = 0, fy = 0;
    for (const leg of use) { const f = this.parts['foot' + leg].body.translation(); fx += f.x; fy += f.y; fz += f.z; }
    fx /= use.length; fy /= use.length; fz /= use.length;
    const { com } = this.centreOfMass();
    const dx = com.x - fx, dy = Math.max(0.2, com.y - fy), dz = com.z - fz;
    const back = dx * Math.sin(heading) + dz * Math.cos(heading);
    const right = dx * Math.cos(heading) - dz * Math.sin(heading);
    return { back: Math.atan2(back, dy), right: Math.atan2(right, dy) };
  }

  // How far the torso leans relative to a heading (rad): back = + leaning
  // backwards, right = + leaning to the right.
  torsoLean(heading = 0, part = 'torso') {
    const r = this.parts[part].body.rotation();
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    const back = u.x * Math.sin(heading) + u.z * Math.cos(heading);
    const right = u.x * Math.cos(heading) - u.z * Math.sin(heading);
    return { back: Math.atan2(back, u.y), right: Math.atan2(right, u.y) };
  }

  // Which way the pelvis faces, as a heading angle (0 = towards the goal, -Z)
  yaw() {
    const r = this.parts.pelvis.body.rotation();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    return Math.atan2(-f.x, -f.z);
  }

  // Call once per physics step. "Airborne" only counts after a short time off
  // the ground, so a walking or jogging stride (both feet briefly up) isn't a jump.
  // supported = true while the walking support is carrying the body.
  updateContact(dt, supported = false) {
    this.airTime = supported || this.touchingGround() ? 0 : (this.airTime || 0) + dt;
    this.airborne = this.airTime > 0.1;
  }

  // True when any part of the body (not just the feet) is on the ground.
  // Used to decide "in the air": lying on your back with your feet up is not flying.
  touchingGround() {
    if (this.groundedFeet().length) return true;
    return Object.values(this.parts).some((p) => p.body.translation().y < p.reach + 0.05);
  }

  // Which feet are touching (or almost touching) the ground: e.g. ['L', 'R']
  groundedFeet() {
    return ['L', 'R'].filter((leg) => this.parts['foot' + leg].body.translation().y < 0.09);
  }

  centreOfMass() {
    const com = { x: 0, y: 0, z: 0 }, vel = { x: 0, y: 0, z: 0 };
    for (const p of Object.values(this.parts)) {
      const m = p.body.mass(), t = p.body.translation(), v = p.body.linvel();
      com.x += t.x * m; com.y += t.y * m; com.z += t.z * m;
      vel.x += v.x * m; vel.y += v.y * m; vel.z += v.z * m;
    }
    for (const k of ['x', 'y', 'z']) { com[k] /= this.totalMass; vel[k] /= this.totalMass; }
    return { com, vel };
  }

  // Jump help: give every body part the same extra upward speed, plus an
  // optional take-off rotation (spin.pitch + = backwards, spin.roll + = to the
  // right, in rad/s, relative to spin.heading).
  launch(upSpeed, spin = null) {
    for (const p of Object.values(this.parts)) {
      p.body.applyImpulse({ x: 0, y: upSpeed * p.body.mass(), z: 0 }, true);
    }
    if (spin) this.setSpin(spin.pitch, spin.roll, spin.heading ?? 0);
  }

  // Actual knee bend (rad, negative = bent, like the pose targets)
  kneeAngle(leg) {
    const a = this.parts['thigh' + leg].body.rotation(), b = this.parts['shin' + leg].body.rotation();
    const qa = new THREE.Quaternion(a.x, a.y, a.z, a.w), qb = new THREE.Quaternion(b.x, b.y, b.z, b.w);
    const rel = qa.invert().multiply(qb);
    const e = new THREE.Euler().setFromQuaternion(rel, 'XYZ');
    return e.x;
  }

  // Give every body part the same extra velocity (m/s, world axes)
  addVelocity(d) {
    for (const p of Object.values(this.parts)) {
      const v = p.body.linvel();
      p.body.setLinvel({ x: v.x + (d.x ?? 0), y: v.y + (d.y ?? 0), z: v.z + (d.z ?? 0) }, true);
    }
  }

  // ---------- helpers ----------

  // at: where to stand (x, z offset from the spawn point) and which way to
  // face (yaw: 0 = the goal, PI = back to goal)
  reset(at = { x: 0, z: 0, yaw: 0 }) {
    const yaw = at.yaw ?? 0, c = Math.cos(yaw), s = Math.sin(yaw);
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    for (const p of Object.values(this.parts)) {
      const [sx, sy, sz] = p.start;
      // (turn the standing body round its own spot)
      p.body.setTranslation({ x: at.x + c * sx + s * sz, y: sy, z: at.z - s * sx + c * sz }, true);
      p.body.setRotation(q, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.pose = this.restPose();
    this.airTime = 0;
    this.airborne = false;
  }

  syncMeshes() {
    for (const p of Object.values(this.parts)) {
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    if (this.armFrame) this.palmsForward();
  }

  // In goal the gloves face palms forward, ready to catch (user) - a visual wrist,
  // the physics has none (the glove collider is a ball). Palm (the glove's -Z) =
  // his chest's forward; fingers (-Y) = along the forearm as far as that allows, so
  // with the forearm pointing forward the wrist bends back and the fingers point up.
  palmsForward() {
    const T = THREE_, torso = this.parts.torso.mesh.quaternion;
    const n = T.n.set(0, 0, -1).applyQuaternion(torso), up = T.u.set(0, 1, 0).applyQuaternion(torso);
    for (const side of ['L', 'R']) {
      const la = this.parts['lowerArm' + side].mesh;
      const hand = la.children.find(c => c.userData.wrist);
      if (!hand) continue;
      const f = T.f.set(0, -1, 0).applyQuaternion(la.quaternion);
      f.addScaledVector(n, -f.dot(n)).addScaledVector(up, 0.05).normalize();
      const x = T.x.crossVectors(f, n).normalize();
      f.crossVectors(n, x);   // (exactly square to the palm)
      T.m.makeBasis(x, T.y.copy(f).negate(), T.z.copy(n).negate());
      T.q.setFromRotationMatrix(T.m).premultiply(T.qi.copy(la.quaternion).invert());
      hand.quaternion.slerp(T.q, 0.35);
    }
  }
  resetWrists() {
    for (const side of ['L', 'R']) {
      const hand = this.parts['lowerArm' + side].mesh.children.find(c => c.userData.wrist);
      if (hand) hand.quaternion.identity();
    }
  }

  get pelvisPos() { return this.parts.pelvis.body.translation(); }
  get headHeight() { return this.parts.head.body.translation().y; }
}

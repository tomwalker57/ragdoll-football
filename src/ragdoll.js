// Active ragdoll: rigid body parts joined by joints, driven by joint motors
// towards a target "pose". The player changes the pose; physics does the rest.
import * as THREE from 'three';

// Collision groups: (memberships << 16) | filter
// Ragdoll parts are in group 2 and only collide with group 1 (world, ball),
// so the body never collides with itself.
export const GROUP_WORLD = (0x0001 << 16) | 0xffff;
const GROUP_RAGDOLL = (0x0002 << 16) | 0x0001;

const DENSITY = 1000; // roughly human tissue, kg/m^3

// Overall muscle strength. Lower = floppier and harder to control, higher = stiffer.
// ~3 is very wobbly, ~8 is quite rigid.
export const MUSCLE_STRENGTH = 8;

// Relative motor strength per joint: [stiffness, damping] (acceleration-based, so
// mass-independent). Scaled by MUSCLE_STRENGTH below.
const BASE_GAINS = {
  spine: [2500, 120],
  neck: [800, 50],
  hip: [2000, 100],
  knee: [2000, 100],
  ankle: [1200, 60],
  shoulder: [300, 30],
  elbow: [200, 20],
};
const GAINS = Object.fromEntries(
  Object.entries(BASE_GAINS).map(([k, [s, d]]) => [k, [s * MUSCLE_STRENGTH, d * Math.sqrt(MUSCLE_STRENGTH)]]),
);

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
    this.build();
    this.pose = this.restPose();
  }

  // ---------- construction ----------

  addPart(name, shape, pos, color) {
    const { R, world } = this;
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(pos[0], pos[1], pos[2])
      .setLinearDamping(0.05)
      .setAngularDamping(0.6)
      .setCanSleep(false);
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
    world.createCollider(cdesc, body);

    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.parts[name] = { body, mesh, start: pos.slice() };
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
    this.joints[name] = { joint, type, gains: GAINS[gainKey] };
  }

  build() {
    const P = (n, s, p, c) => this.addPart(n, s, p, c);
    // Torso
    P('pelvis', { type: 'box', hx: 0.14, hy: 0.09, hz: 0.1 }, [0, 1.0, 0], SHORTS);
    P('torso', { type: 'capsule', hh: 0.14, r: 0.14 }, [0, 1.36, 0], SHIRT);
    P('head', { type: 'ball', r: 0.11 }, [0, 1.8, 0], SKIN);
    // Legs and arms (left = -X, the player faces -Z)
    for (const [side, sx] of [['L', -1], ['R', 1]]) {
      P('thigh' + side, { type: 'capsule', hh: 0.15, r: 0.07 }, [0.1 * sx, 0.7, 0], SHORTS);
      P('shin' + side, { type: 'capsule', hh: 0.13, r: 0.06 }, [0.1 * sx, 0.28, 0], SOCKS);
      P('foot' + side, { type: 'box', hx: 0.05, hy: 0.035, hz: 0.12, friction: 1.2 }, [0.1 * sx, 0.035, -0.05], BOOTS);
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
    return {
      spine: { x: 0, y: 0, z: 0 },
      neck: { x: 0, y: 0, z: 0 },
      hipL: { x: 0, y: 0, z: 0 }, hipR: { x: 0, y: 0, z: 0 },
      kneeL: 0, kneeR: 0,
      ankleL: { x: 0, y: 0, z: 0 }, ankleR: { x: 0, y: 0, z: 0 },
      shoulderL: { x: 0, y: 0, z: -0.25 }, shoulderR: { x: 0, y: 0, z: 0.25 },
      elbowL: 0.3, elbowR: 0.3,
    };
  }

  applyPose() {
    const { JointAxis } = this.R;
    for (const [name, j] of Object.entries(this.joints)) {
      const t = this.pose[name];
      const [k, d] = j.gains;
      if (j.type === 'revolute') {
        j.joint.configureMotorPosition(t, k, d);
      } else {
        // This Rapier build doesn't expose per-axis motors on spherical joints
        // in its JS wrapper, so call the underlying joint set directly.
        const raw = j.joint.rawSet, h = j.joint.handle;
        raw.jointConfigureMotorPosition(h, JointAxis.AngX, t.x, k, d);
        raw.jointConfigureMotorPosition(h, JointAxis.AngY, t.y, k, d);
        raw.jointConfigureMotorPosition(h, JointAxis.AngZ, t.z, k, d);
      }
    }
  }

  // ---------- balance assist ----------

  // Extra torque that tips the pelvis and torso back towards upright (and
  // facing the goal). level 0 = off, 1 = full help.
  assist(level, dt) {
    if (level <= 0) return;
    const up = new THREE.Vector3(0, 1, 0);
    const fwd = new THREE.Vector3(0, 0, -1);
    for (const [name, kp] of [['pelvis', 900], ['torso', 900]]) {
      const body = this.parts[name].body;
      const r = body.rotation();
      const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const bodyUp = up.clone().applyQuaternion(q);
      const axis = new THREE.Vector3().crossVectors(bodyUp, up);
      const sin = axis.length();
      const angle = Math.atan2(sin, bodyUp.dot(up));
      const torque = sin > 1e-6 ? axis.multiplyScalar((kp * level * angle) / sin) : new THREE.Vector3();

      if (name === 'pelvis') {
        // keep facing -Z
        const bodyFwd = fwd.clone().applyQuaternion(q);
        bodyFwd.y = 0;
        if (bodyFwd.lengthSq() > 1e-4) {
          bodyFwd.normalize();
          const yawErr = Math.atan2(new THREE.Vector3().crossVectors(bodyFwd, fwd).y, bodyFwd.dot(fwd));
          torque.y += 150 * level * yawErr;
        }
      }
      body.applyTorqueImpulse({ x: torque.x * dt, y: torque.y * dt, z: torque.z * dt }, true);

      // Damping applied directly to velocity (stable at any strength)
      const w = body.angvel();
      const damp = 1 - 0.12 * level;
      body.setAngvel({ x: w.x * damp, y: w.y * (1 - 0.06 * level), z: w.z * damp }, true);
    }
  }

  // ---------- helpers ----------

  reset() {
    for (const p of Object.values(this.parts)) {
      p.body.setTranslation({ x: p.start[0], y: p.start[1], z: p.start[2] }, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.pose = this.restPose();
  }

  syncMeshes() {
    for (const p of Object.values(this.parts)) {
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  get pelvisPos() { return this.parts.pelvis.body.translation(); }
  get headHeight() { return this.parts.head.body.translation().y; }
}

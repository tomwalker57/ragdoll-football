// Goalkeeper (milestone 5): a simple keeper, not a ragdoll. Three kinematic
// bodies (torso + head, and two arms) that the ball bounces off. He shuffles
// across his line to stay between the ball and the goal, reads shots (a ball
// heading for the goal mouth), and after a reaction delay dives to where it
// will cross the line - as far and as fast as his level allows, so good
// finishes beat him.
import * as THREE from 'three';
import { GROUP_WORLD } from './ragdoll.js';
import { BALL_R, BALL_DRAG } from './ball.js';
import { keeperBody, keeperArm } from './looks.js';

const G = 9.81;

// Difficulty: reaction delay (s), dive speed (m/s), reach of the hands from
// where he stands (m), how far he shuffles to follow the ball
export const KEEPER_LEVELS = [
  { name: 'off' },
// misjudge: m he can be wrong about where the shot crosses his line (the same shot
// always fools him the same way - no randomness; user: easy was making good saves)
  { name: 'easy', reaction: 0.48, diveSpeed: 5.0, reach: 2.0, shuffle: 2.5, misjudge: 0.55 },
  { name: 'medium', reaction: 0.28, diveSpeed: 6.5, reach: 2.5, shuffle: 3.5, misjudge: 0.25 },
  { name: 'hard', reaction: 0.17, diveSpeed: 8.0, reach: 2.9, shuffle: 4.5, misjudge: 0.08 },
];

const LINE_OFFSET = 0.45;  // m in front of the goal line he stands
const STAND_Y = 0.95;      // centre height standing
const TORSO_HALF = 0.55, TORSO_R = 0.22;
const ARM_HALF = 0.26, ARM_R = 0.07, GLOVE_R = 0.1;
const SHOULDER_UP = 0.5, SHOULDER_OUT = 0.24;
const DOWN_TIME = 0.9, GETUP_TIME = 0.6;
const LEGS_HALF_W = 0.2, LEGS_HALF_H = 0.24; // legs collider: ~40 cm wide, down to the grass
const SHADE_MAX = 1.5;     // m he moves off the middle of his goal to follow the ball


export class Keeper {
  constructor(RAPIER, world, scene, ball, goal) {
    this.R = RAPIER;
    this.ball = ball;
    this.goal = goal;           // { z, halfWidth, height }
    this.level = 1;             // easy by default
    this.z = goal.z + LINE_OFFSET;
    this.state = { mode: 'ready', x: 0, y: STAND_Y, roll: 0, armUp: 0, t: 0 };
    this.saves = 0;

    const kin = () => world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, STAND_Y, this.z));
    const col = (desc, body) => world.createCollider(desc.setCollisionGroups(GROUP_WORLD).setRestitution(0.35).setFriction(0.6), body);
    this.torso = kin();
    col(RAPIER.ColliderDesc.capsule(TORSO_HALF, TORSO_R), this.torso);
    col(RAPIER.ColliderDesc.ball(0.12).setTranslation(0, TORSO_HALF + TORSO_R + 0.08, 0), this.torso);
    // legs (a ball along the grass at his feet used to roll straight through him)
    col(RAPIER.ColliderDesc.cuboid(LEGS_HALF_W, LEGS_HALF_H, 0.09).setTranslation(0, -(TORSO_HALF + TORSO_R) - LEGS_HALF_H + 0.22, 0), this.torso);
    this.arms = [kin(), kin()];
    for (const a of this.arms) {
      col(RAPIER.ColliderDesc.capsule(ARM_HALF, ARM_R), a);
      col(RAPIER.ColliderDesc.ball(GLOVE_R).setTranslation(0, ARM_HALF + 0.05, 0), a); // glove
    }

    // looks (looks.js): keeper kit, long sleeves, gloves
    this.torsoMesh = keeperBody();
    this.armMeshes = this.arms.map(() => keeperArm());
    for (const m of [this.torsoMesh, ...this.armMeshes]) {
      m.traverse((o) => { o.castShadow = true; });
      scene.add(m);
    }
    this.bodies = [this.torso, ...this.arms];
    this.meshes = [this.torsoMesh, ...this.armMeshes];
    this.setLevel(this.level);
  }

  get settings() { return KEEPER_LEVELS[this.level]; }
  get on() { return this.level > 0; }

  setLevel(i) {
    this.level = (i + KEEPER_LEVELS.length) % KEEPER_LEVELS.length;
    for (const b of this.bodies) b.setEnabled(this.on);
    for (const m of this.meshes) m.visible = this.on;
    this.reset();
  }

  reset() {
    this.state = { mode: 'ready', x: 0, y: STAND_Y, roll: 0, armUp: 0, t: 0 };
    this.shot = null;
    this.pose(true);
  }

  // Where is the ball going? A shot = heading for the goal mouth (a little
  // either side counts - he can't be sure), still in the air or rolling.
  readShot() {
    const v0 = this.ball.vel;
    if (v0.z > -3) return null;
    // follow the flight forward (with bounces off the grass) to his line
    let p = { ...this.ball.pos }, v = { ...v0 };
    const dt = 1 / 60, k = BALL_DRAG;
    let t = 0;
    for (; t < 2; t += dt) {
      if (p.z <= this.z) break;
      v = { x: v.x * Math.exp(-k * dt), y: v.y * Math.exp(-k * dt) - G * dt, z: v.z * Math.exp(-k * dt) };
      p = { x: p.x + v.x * dt, y: p.y + v.y * dt, z: p.z + v.z * dt };
      if (p.y < BALL_R && v.y < 0) {
        // (a real bounce loses pace; a ball already rolling just rolls on - treating
        // every frame of a roll as a bounce 'stopped' ground shots before they
        // reached him, so he never went for them)
        if (v.y < -1) v = { x: v.x * 0.85, y: -v.y * 0.6, z: v.z * 0.85 };
        else v = { x: v.x, y: 0, z: v.z };
        p.y = BALL_R;
      }
      if (v.z > -1) return null; // dies before it gets there
    }
    if (t >= 2) return null;
    const c = p;
    if (Math.abs(c.x) > this.goal.halfWidth + 0.8 || c.y > this.goal.height + 0.4) return null;
    return { x: c.x, y: Math.max(BALL_R, c.y), t };
  }

  step(dt) {
    if (!this.on) return;
    const s = this.state, L = this.settings;
    s.t += dt;
    // (a delivery that hasn't been touched yet isn't a shot - main.js sets ignoreBall)
    const shot = this.ignoreBall ? null : this.readShot();

    if (s.mode === 'ready') {
      // stay between the ball and the middle of the goal, on his line
      const b = this.ball.pos;
      // (only shading towards it - following a ball out on the wing to his post
      // would leave the whole goal open)
      const want = Math.max(-SHADE_MAX, Math.min(SHADE_MAX, b.x * 0.4));
      s.x += Math.max(-L.shuffle * dt, Math.min(L.shuffle * dt, want - s.x));
      s.y += (STAND_Y - s.y) * Math.min(1, dt * 6);
      s.roll += (0 - s.roll) * Math.min(1, dt * 8);
      s.armUp += (0 - s.armUp) * Math.min(1, dt * 6);
      // a shot: react after his reaction time
      if (shot && !this.shot) this.shot = { seen: 0 };
      if (!shot) this.shot = null;
      if (this.shot) {
        this.shot.seen += dt;
        if (this.shot.seen >= L.reaction) this.dive(shot);
      }
    } else if (s.mode === 'dive') {
      const d = s.dive, k = Math.min(1, (s.t) / d.time);
      const e = 1 - (1 - k) * (1 - k); // fast out, easing in
      s.x = d.x0 + (d.x1 - d.x0) * e;
      s.y = d.y0 + (d.y1 - d.y0) * e + (d.hop * Math.sin(Math.PI * k));
      s.roll = d.roll * e;
      s.armUp = Math.min(1, k * 3);
      if (k >= 1) { s.mode = 'down'; s.t = 0; }
    } else if (s.mode === 'down') {
      // land and lie there for a moment (a dive to the side ends on the grass)
      const lying = Math.abs(s.roll) > 0.6;
      s.y += ((lying ? 0.28 : STAND_Y) - s.y) * Math.min(1, dt * 6);
      if (lying) s.roll += (Math.sign(s.roll) * 1.5 - s.roll) * Math.min(1, dt * 4);
      if (s.t > (lying ? DOWN_TIME : 0.3)) { s.mode = 'getup'; s.t = 0; }
    } else if (s.mode === 'getup') {
      const k = Math.min(1, dt * 5);
      s.y += (STAND_Y - s.y) * k;
      s.roll += (0 - s.roll) * k;
      s.armUp += (0 - s.armUp) * k;
      if (s.t > GETUP_TIME) { s.mode = 'ready'; s.t = 0; this.shot = null; }
    }
    this.pose(false);
    this.checkSave();
  }

  // Dive to where the shot will cross his line - limited by reach and speed
  dive(shot) {
    const s = this.state, L = this.settings;
    // (misjudging it: a fixed amount for this shot, up to L.misjudge either way)
    const h = Math.sin(shot.x * 12.9898 + shot.y * 78.233) * 43758.5453;
    const real = shot;
    shot = { ...shot, x: shot.x + (L.misjudge ?? 0) * (2 * (h - Math.floor(h)) - 1) };
    const side = Math.sign(shot.x - s.x) || 1;
    const lateral = Math.abs(shot.x - s.x);
    // his hands reach ~0.85 m beyond his body centre along the dive
    // (a low ball: he goes down sideways across it - lying on the spot left balls
    // ~0.8 m away rolling past his feet even on hard)
    const lowShot = shot.y < 0.6;
    const bodyLat = Math.min(L.reach - 0.85, Math.max(0, lateral - (lowShot ? 0.35 : 0.85)));
    const high = shot.y > 1.5, low = shot.y < 0.6;
    const roll = lateral < 0.5 ? 0 : -side * (low ? 1.35 : high ? 0.9 : 1.15); // (- roll = head goes to +x)
    const y1 = lateral < 0.5 ? Math.max(0.6, Math.min(1.5, shot.y - 0.3)) : low ? 0.45 : high ? Math.min(1.6, shot.y - 0.45) : 0.85;
    const time = 0.12 + Math.hypot(bodyLat, y1 - s.y) / L.diveSpeed;
    s.mode = 'dive'; s.t = 0;
    s.dive = { x0: s.x, x1: s.x + side * bodyLat, y0: s.y, y1, roll, hop: high ? 0.2 : 0.05, time };
    this.shotOnTarget = Math.abs(real.x) < this.goal.halfWidth && real.y < this.goal.height;
  }

  // Place the bodies for the current state
  pose(teleport) {
    const s = this.state;
    const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.roll);
    const centre = new THREE.Vector3(s.x, s.y, this.z);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(qRoll);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(qRoll);
    const set = (body, pos, q) => {
      if (teleport) { body.setTranslation(pos, true); body.setRotation(q, true); }
      body.setNextKinematicTranslation(pos);
      body.setNextKinematicRotation(q);
    };
    set(this.torso, centre, qRoll);
    this.torsoMesh.position.copy(centre); this.torsoMesh.quaternion.copy(qRoll);
    this.arms.forEach((arm, i) => {
      const sd = i === 0 ? -1 : 1;
      const shoulder = centre.clone().addScaledVector(up, SHOULDER_UP).addScaledVector(right, sd * SHOULDER_OUT);
      // ready: hands out to the side and a little forward; diving: reaching
      // past his head along the dive
      const ready = new THREE.Vector3(sd * 0.75, -0.25, 0.55).normalize().applyQuaternion(qRoll);
      const reach = up.clone().addScaledVector(right, sd * 0.25).normalize();
      const dir = ready.lerp(reach, s.armUp).normalize();
      const mid = shoulder.clone().addScaledVector(dir, ARM_HALF + ARM_R);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      set(arm, mid, q);
      this.armMeshes[i].position.copy(mid); this.armMeshes[i].quaternion.copy(q);
    });
  }

  // Did he get something on it? (ball touching any part of him)
  checkSave() {
    const b = new THREE.Vector3().copy(this.ball.pos);
    // distance from the ball to a body's capsule axis (its local Y, +-half)
    const toAxis = (body, half) => {
      const p = body.translation(), r = body.rotation();
      const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
      const rel = b.clone().sub(p);
      const s = Math.max(-half, Math.min(half + 0.05, rel.dot(ax)));
      return rel.sub(ax.multiplyScalar(s)).length();
    };
    const touching = toAxis(this.torso, TORSO_HALF + 0.15) < TORSO_R + BALL_R + 0.04
      || this.arms.some((a) => toAxis(a, ARM_HALF) < GLOVE_R + BALL_R + 0.04);
    if (touching && !this.touching && this.ball.speed > 2) this.justTouched = true;
    this.touching = touching;
  }
}

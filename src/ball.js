// The football: a real-size, real-weight physics ball. Whatever part of the
// player hits it, at whatever speed, is what moves it - no scripted kicks.
import * as THREE from 'three';
import { GROUP_WORLD } from './ragdoll.js';

export const BALL_R = 0.11;          // m (size 5 ball, ~22 cm across)
const BALL_MASS = 0.43;              // kg
export const BALL_DRAG = 0.12;       // linear damping (a bit of air resistance)
const AIR_DRAG = BALL_DRAG;
const SPIN_DRAG = 0.35;              // angular damping
const BOUNCE = 0.65;                 // restitution

export class Ball {
  constructor(RAPIER, world, scene) {
    const volume = (4 / 3) * Math.PI * BALL_R ** 3;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, BALL_R, -1)
        .setLinearDamping(AIR_DRAG)
        .setAngularDamping(SPIN_DRAG)
        .setCcdEnabled(true)        // a 25 m/s strike must never pass through it
        .setCanSleep(false),
    );
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_R)
        .setDensity(BALL_MASS / volume)
        .setRestitution(BOUNCE)
        .setFriction(0.6)
        .setCollisionGroups(GROUP_WORLD),
      this.body,
    );

    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 32, 20),
      new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.45 }),
    );
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  // Put the ball somewhere, optionally moving (m/s, in ball time)
  place(x, y, z, v = { x: 0, y: 0, z: 0 }) {
    this.real = false;
    this.setClock(1);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setLinvel(v, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  // The ball's own clock (user: game speed and slow motion slow only the ball,
  // the keeper and his running - his body and legs always move in real time).
  // The world steps in real time; the ball flies the same path k times slower:
  // velocity x k, gravity x k^2, air drag x k. Once the player has touched it
  // (`real`) it's in real time until it's placed again - the strike came from
  // a real-speed foot.
  setClock(k) {
    if (this.real) k = 1;
    const k0 = this.clock ?? 1;
    if (Math.abs(k - k0) < 1e-5) return;
    const r = k / k0, v = this.body.linvel(), w = this.body.angvel();
    this.body.setLinvel({ x: v.x * r, y: v.y * r, z: v.z * r }, true);
    this.body.setAngvel({ x: w.x * r, y: w.y * r, z: w.z * r }, true);
    this.body.setGravityScale(k * k, true);
    this.body.setLinearDamping(AIR_DRAG * k);
    this.body.setAngularDamping(SPIN_DRAG * k);
    this.clock = k;
  }
  // the player touched it: real time from now (no rescale - its speed now is real)
  makeReal() {
    if (this.real) return;
    this.real = true;
    this.body.setGravityScale(1, true);
    this.body.setLinearDamping(AIR_DRAG);
    this.body.setAngularDamping(SPIN_DRAG);
    this.clock = 1;
  }

  get pos() { return this.body.translation(); }
  get vel() { return this.body.linvel(); }
  get speed() { const v = this.vel; return Math.hypot(v.x, v.y, v.z); }

  sync() {
    const t = this.body.translation(), r = this.body.rotation();
    this.mesh.position.set(t.x, t.y, t.z);
    this.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  }
}

// White ball with dark patches (so you can see it spin)
function ballTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f4f4';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#1d1d1d';
  const spots = [[32, 30], [96, 30], [160, 30], [224, 30], [0, 64], [64, 64], [128, 64], [192, 64], [256, 64], [32, 98], [96, 98], [160, 98], [224, 98]];
  for (const [x, y] of spots) {
    g.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(x + Math.cos(a) * 11, y + Math.sin(a) * 9);
    }
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

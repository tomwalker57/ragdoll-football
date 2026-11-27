import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Ragdoll, GROUP_WORLD } from './ragdoll.js';
import { Input } from './input.js';
import { AssistedMovement } from './movement.js';
import { Hints } from './hints.js';
import { BodyController } from './controller.js';
import { ATTRIBUTES } from './attributes.js';

const STEP = 1 / 120;
const GOAL_Z = -11; // goal line, penalty-spot distance in front of the player
const GOAL_HALF_W = 3.66;
const GOAL_H = 2.44;

await RAPIER.init();

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ec5ff);
scene.fog = new THREE.Fog(0x8ec5ff, 40, 120);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.05, 300);
camera.position.set(0, 2, 4);

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a6b2a, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(6, 12, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 50 });
scene.add(sun);
scene.add(sun.target);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- physics world ----------
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = STEP;

function fixedBox(hx, hy, hz, x, y, z) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(1.0).setCollisionGroups(GROUP_WORLD),
    body,
  );
}

// ---------- pitch ----------
{
  const stripes = document.createElement('canvas');
  stripes.width = 2; stripes.height = 16;
  const g = stripes.getContext('2d');
  for (let i = 0; i < 16; i++) {
    g.fillStyle = i % 2 ? '#3f8f3a' : '#47a040';
    g.fillRect(0, i, 2, 1);
  }
  const tex = new THREE.CanvasTexture(stripes);
  tex.magFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }),
  );
  grass.rotation.x = -Math.PI / 2;
  grass.receiveShadow = true;
  scene.add(grass);
  fixedBox(40, 0.1, 40, 0, -0.1, 0);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const line = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.005, z);
    scene.add(m);
  };
  // goal line, six-yard box, penalty box, penalty spot
  line(40, 0.12, 0, GOAL_Z);
  line(18.32, 0.12, 0, GOAL_Z + 5.5);
  line(0.12, 5.5, -9.16, GOAL_Z + 2.75); line(0.12, 5.5, 9.16, GOAL_Z + 2.75);
  line(40.32, 0.12, 0, GOAL_Z + 16.5);
  line(0.12, 16.5, -20.16, GOAL_Z + 8.25); line(0.12, 16.5, 20.16, GOAL_Z + 8.25);
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), lineMat);
  spot.rotation.x = -Math.PI / 2; spot.position.set(0, 0.006, GOAL_Z + 11);
  scene.add(spot);

  // goal frame (visual + colliders, ready for the ball later)
  const postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const r = 0.06;
  for (const x of [-GOAL_HALF_W, GOAL_HALF_W]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(r, r, GOAL_H, 16), postMat);
    post.position.set(x, GOAL_H / 2, GOAL_Z);
    post.castShadow = true;
    scene.add(post);
    fixedBox(r, GOAL_H / 2, r, x, GOAL_H / 2, GOAL_Z);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, GOAL_HALF_W * 2 + r * 2, 16), postMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, GOAL_H, GOAL_Z);
  bar.castShadow = true;
  scene.add(bar);
  fixedBox(GOAL_HALF_W, r, r, 0, GOAL_H, GOAL_Z);

  const net = new THREE.Mesh(
    new THREE.BoxGeometry(GOAL_HALF_W * 2, GOAL_H, 2),
    new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, wireframe: true }),
  );
  net.position.set(0, GOAL_H / 2, GOAL_Z - 1);
  scene.add(net);
}

// ---------- player ----------
// Move the player to the penalty spot area by offsetting the world view instead:
// the ragdoll is built at the origin, which is 11 m from the goal line.
const player = new Ragdoll(RAPIER, world, scene);
const input = new Input();
const movement = new AssistedMovement(player);
let assistLevel = 1.0;

const controller = new BodyController(player, movement);
const hints = new Hints(player, controller);

// ---------- HUD ----------
const hud = document.getElementById('hud');
const hintEl = document.getElementById('hint');
const modeEl = document.getElementById('mode');
let showControls = true;
const SPEEDS = [1, 0.75, 0.5]; // game speed options (D-pad left = slower, right = faster)
let speedIndex = 0;
const padEl = document.getElementById('pad');
const assistEl = document.getElementById('assist');
const speedEl = document.getElementById('speed');
const sections = [...document.querySelectorAll('.sec[data-layer]')];
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
// Big pop-up when a setting changes
const toastEl = document.getElementById('toast');
let toastTimer = null;
function showToast(text, sub) {
  toastEl.innerHTML = '';
  toastEl.append(text);
  const small = document.createElement('small');
  small.textContent = sub;
  toastEl.append(small);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1200);
}
function drawHud(s, dt) {
  setText(padEl, input.padName ? `Controller: ${input.padName.slice(0, 38)}` : 'Controller: none (press a button on it)');
  setText(assistEl, `${Math.round(assistLevel * 100)}%`);
  setText(speedEl, `${Math.round(SPEEDS[speedIndex] * 100)}%`);
  hud.classList.toggle('hidden', !showControls);
  for (const sec of sections) sec.classList.toggle('active', sec.dataset.layer === controller.layer);
  const layerName = { legs: 'LEGS', body: 'BODY', walk: 'MOVE' }[controller.layer];
  if (modeEl.textContent !== layerName) { modeEl.textContent = layerName; modeEl.className = controller.layer; }
  const hint = hints.update(s, dt);
  if (hintEl.textContent !== hint) hintEl.textContent = hint;
}

// ---------- loop ----------
const clock = new THREE.Clock();
let acc = 0;
const camTarget = new THREE.Vector3();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  acc += dt * SPEEDS[speedIndex]; // slower game speed = fewer physics steps per real second

  const s = input.read();
  if (s.pressed.reset) { player.reset(); controller.reset(); }
  if (s.pressed.assistUp || s.pressed.assistDown) {
    assistLevel = Math.round(Math.min(1, Math.max(0, assistLevel + (s.pressed.assistUp ? 0.1 : -0.1))) * 10) / 10;
    showToast(`Balance assist ${Math.round(assistLevel * 100)}%`, 'D-pad ↑ more help · ↓ less help');
  }
  if (s.pressed.toggleHelp) showControls = !showControls;
  if (s.pressed.slower || s.pressed.faster) {
    speedIndex = s.pressed.slower ? Math.min(SPEEDS.length - 1, speedIndex + 1) : Math.max(0, speedIndex - 1);
    showToast(`Game speed ${Math.round(SPEEDS[speedIndex] * 100)}%`, 'D-pad ← slower · → faster');
  }

  if (simulating || window.game?.paused) acc = 0; // paused: physics frozen, camera still follows
  while (acc >= STEP) {
    controller.step(s, STEP, assistLevel); // pose targets + balance assist
    player.applyPose();
    world.step();
    acc -= STEP;
  }
  player.syncMeshes();

  // Camera: behind and slightly above the player, looking towards goal
  const pp = player.pelvisPos;
  camTarget.lerp(new THREE.Vector3(pp.x, 1.0, pp.z), 0.1);
  camera.position.lerp(new THREE.Vector3(camTarget.x + 1.2, 1.9, camTarget.z + 3.6), 0.08);
  camera.lookAt(camTarget.x, 1.0, camTarget.z - 2);
  sun.target.position.copy(camTarget);

  drawHud(s, dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// Exposed for debugging in the browser console.
// game.sim(seconds, inputs, onStep) runs the physics directly (no rendering),
// so automated tests are deterministic and work even when the page is hidden.
// inputs: an input-state object, or a function (t) => input-state.
// While a sim runs, the normal game loop is paused.
let simulating = false;
function blankInput() {
  return { lx: 0, ly: 0, rx: 0, ry: 0, l2: 0, r2: 0, body: false, legs: false, jump: false, pressed: {} };
}
window.game = {
  player, world, input, controller, movement, attributes: ATTRIBUTES,
  get assist() { return assistLevel; }, set assist(v) { assistLevel = v; },
  reset() { player.reset(); controller.reset(); movement.momentum = 0; movement.amp = 0; },
  sim(seconds, inputs = {}, onStep = null) {
    simulating = true;
    const n = Math.round(seconds / STEP);
    for (let i = 0; i < n; i++) {
      const t = i * STEP;
      const s = Object.assign(blankInput(), typeof inputs === 'function' ? inputs(t) : inputs);
      controller.step(s, STEP, assistLevel);
      player.applyPose();
      world.step();
      if (onStep) onStep(t);
    }
    player.syncMeshes();
    simulating = false;
  },
};

requestAnimationFrame(frame);

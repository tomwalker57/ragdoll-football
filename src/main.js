import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Ragdoll, GROUP_WORLD } from './ragdoll.js';
import { Input } from './input.js';
import { AssistedMovement } from './movement.js';
import { Hints } from './hints.js';
import { BodyController } from './controller.js';
import { ATTRIBUTES } from './attributes.js';
import { Ball, BALL_R } from './ball.js';
import { Deliveries, SITUATIONS } from './deliveries.js';
import { Keeper, KEEPER_LEVELS } from './keeper.js';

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

function fixedBox(hx, hy, hz, x, y, z, restitution = 0.5) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(1.0).setRestitution(restitution).setCollisionGroups(GROUP_WORLD),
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

  // the net catches the ball (soft: almost no bounce)
  const NET_D = 2, t = 0.02;
  fixedBox(GOAL_HALF_W, GOAL_H / 2, t, 0, GOAL_H / 2, GOAL_Z - NET_D, 0.05);                   // back
  fixedBox(GOAL_HALF_W, t, NET_D / 2, 0, GOAL_H, GOAL_Z - NET_D / 2, 0.05);                    // roof
  for (const x of [-GOAL_HALF_W, GOAL_HALF_W]) fixedBox(t, GOAL_H / 2, NET_D / 2, x, GOAL_H / 2, GOAL_Z - NET_D / 2, 0.05); // sides
}

// ---------- ball ----------
const ball = new Ball(RAPIER, world, scene);
const keeper = new Keeper(RAPIER, world, scene, ball, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H });
let goals = 0, shots = 0, pendingSave = 0;
let goalCooldown = 0;
const BALL_TO_FEET = 0.45; // m in front of the hips
// Goal = the whole ball over the line, between the posts and under the bar
function checkGoal(dt) {
  goalCooldown = Math.max(0, goalCooldown - dt);
  const b = ball.pos;
  if (goalCooldown === 0 && b.z < GOAL_Z - BALL_R && b.z > GOAL_Z - 2 && Math.abs(b.x) < GOAL_HALF_W - BALL_R && b.y < GOAL_H - BALL_R) {
    goalCooldown = 3;
    pendingSave = 0; // (he touched it but it still went in)
    const at = deliveries.attempt;
    if (at?.scored) return;
    // (a delivery that drifts in without touching you doesn't count)
    if (at && !at.touched) { if (!simulating) showToast('No touch', "it went in without coming off you - □ to try again"); return; }
    if (at?.expired) { showToast('Too late', 'it has to go in first time - □ to try again'); return; }
    goals++;
    if (at) at.scored = true;
    showToast('GOAL!', `${goals} scored`);
  }
}
// Triangle: ball at your feet
function ballToFeet() {
  const pp = player.pelvisPos, h = controller.heading;
  deliveries.clear();
  deliveries.attempt = null; // free play: goals always count
  ball.place(pp.x - Math.sin(h) * BALL_TO_FEET, BALL_R, pp.z - Math.cos(h) * BALL_TO_FEET);
}
// Square: set up the selected situation - you're put at its starting spot,
// facing the goal, and the ball is played in (always exactly the same; see deliveries.js)
function crossIn() {
  const at = deliveries.situation.player;
  player.reset(at);
  controller.reset();
  keeper.reset();
  controller.heading = at.yaw ?? 0;
  movement.momentum = 0; movement.amp = 0;
  deliveries.launch();
  shots++;
}

// ---------- player ----------
// Move the player to the penalty spot area by offsetting the world view instead:
// the ragdoll is built at the origin, which is 11 m from the goal line.
const player = new Ragdoll(RAPIER, world, scene);
const input = new Input();
const movement = new AssistedMovement(player);
// Balance help is fixed (no slider): balancing is just made easy, and if you
// do go over, △ gets you back up. (game.assist can still change it for tests.)
let assistLevel = 1.0;

const controller = new BodyController(player, movement);
controller.ball = ball; // easy-mode kicks aim at it
const hints = new Hints(player, controller);
const deliveries = new Deliveries(scene, ball, player, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H });
hints.deliveries = deliveries;

// Is the ball in contact with any part of the player right now?
const playerColliders = new Set(Object.values(player.parts).map((p) => p.collider.handle));
function ballTouchesPlayer() {
  let hit = false;
  world.contactPairsWith(ball.collider, (other) => {
    if (hit || !playerColliders.has(other.handle)) return;
    world.contactPair(ball.collider, other, (m) => { if (m.numSolverContacts() > 0) hit = true; });
  });
  return hit;
}

// One physics step: controls -> pose -> physics -> goal check -> delivery tracking
function physicsStep(s) {
  controller.step(s, STEP, assistLevel); // pose targets + balance assist
  player.applyPose();
  keeper.ignoreBall = !!(deliveries.live && !deliveries.live.touched);
  keeper.step(STEP);
  world.step();
  controller.postStep(); // (air kicks: keep the trunk steady)
  if (deliveries.attempt && !deliveries.attempt.touched && ballTouchesPlayer()) deliveries.attempt.touched = true;
  checkGoal(STEP);
  deliveries.step(STEP);
  // the keeper got a hand to a shot: a save, unless it still goes in shortly
  if (keeper.justTouched) { keeper.justTouched = false; if (keeper.shotOnTarget && goalCooldown === 0) pendingSave = 0.8; }
  if (pendingSave > 0 && (pendingSave -= STEP) <= 0) {
    keeper.saves++;
    if (!simulating) showToast('SAVED!', `the keeper got to it (${keeper.saves})`);
  }
}

// ---------- HUD ----------
const hud = document.getElementById('hud');
const hintEl = document.getElementById('hint');
const modeEl = document.getElementById('mode');
let showControls = true;
const SPEEDS = [1, 0.75, 0.5]; // game speed options (D-pad left = slower, right = faster)
let speedIndex = 2; // start at 50%: easier to learn (D-pad right speeds it up)
const padEl = document.getElementById('pad');
const speedEl = document.getElementById('speed');
const goalsEl = document.getElementById('goals');
const deliveryEl = document.getElementById('delivery');
const easyEl = document.getElementById('easy');
const keeperEl = document.getElementById('keeper');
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
  setText(padEl, input.padName ? '' : '· press a controller button');
  setText(speedEl, `${Math.round(SPEEDS[speedIndex] * 100)}%`);
  setText(goalsEl, `${goals}`);
  setText(deliveryEl, `${deliveries.index + 1}. ${deliveries.situation.name}`);
  setText(easyEl, deliveries.easy ? 'on' : 'off');
  setText(keeperEl, keeper.settings.name);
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
const camBall = new THREE.Vector3();
const camFrame = { back: 3.6, up: 1.9, side: 1.2, look: 0, fov: 55 }; // eases between normal and delivery framing
const CAM_BACK_MAX = 8;
const CAM_ORBIT_RATE = 2.2;   // rad/s the camera swings at full stick (R3 held)
const CAM_YAW_MAX = 2.6;      // rad either way (nearly round to the front)
const CAM_AUTO_YAW = 0.55;    // rad: during a cross the camera swings this far round towards the wing it comes from
const camOrbit = { yaw: 0, pitch: 0, held: false, moved: false, manual: false };
const CAM_AUTO_WIDE = 5;      // m: a ball played in from at least this far to the side is a cross from wide
let camYawNow = 0, camAuto = 0, camAutoSide = null;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  // slower game speed = fewer physics steps per real second (x automatic
  // slow motion as a delivery arrives, easy mode)
  acc += dt * SPEEDS[speedIndex] * deliveries.slowmo;
  controller.timeScale = SPEEDS[speedIndex] * deliveries.slowmo;

  const s = input.read();
  // Camera orbit: hold R3 and move the right stick to swing the camera round
  // (the stick doesn't steer the player meanwhile); a plain click of R3 puts it
  // back to the default view.
  if (s.cam) {
    const m = Math.hypot(s.rx, s.ry);
    if (m > 0.2) {
      camOrbit.moved = true; camOrbit.manual = true;
      camOrbit.yaw = THREE.MathUtils.clamp(camOrbit.yaw - s.rx * CAM_ORBIT_RATE * dt, -CAM_YAW_MAX, CAM_YAW_MAX);
      camOrbit.pitch = THREE.MathUtils.clamp(camOrbit.pitch + s.ry * CAM_ORBIT_RATE * 0.6 * dt, -0.5, 1);
    }
    s.rx = 0; s.ry = 0;
  } else if (camOrbit.held && !camOrbit.moved) {
    camOrbit.yaw = 0; camOrbit.pitch = 0; camOrbit.manual = false;
    showToast('Camera reset', 'hold R3 + move the right stick to swing it round');
  }
  if (s.cam && !camOrbit.held) camOrbit.moved = false;
  camOrbit.held = s.cam;
  // Sticks stay screen-relative when the camera is swung round: up = into the screen
  {
    const a = camYawNow, c = Math.cos(a), sn = Math.sin(a);
    for (const [x, y] of [['lx', 'ly'], ['rx', 'ry']]) {
      const vx = s[x], vy = s[y];
      s[x] = vx * c + vy * sn; s[y] = -vx * sn + vy * c;
    }
  }
  if (s.pressed.reset) { player.reset(); controller.reset(); keeper.reset(); ballToFeet(); }
  if (s.pressed.ballFeet) ballToFeet();
  if (s.pressed.cross) crossIn();
  if (s.pressed.prevSit || s.pressed.nextSit) {
    const sit = deliveries.select(s.pressed.nextSit ? 1 : -1);
    showToast(`${deliveries.index + 1}. ${sit.name}`, `${sit.desc} · □ to play it in`);
  }
  if (s.pressed.keeper) {
    keeper.setLevel(keeper.level + 1);
    showToast(`Keeper: ${keeper.settings.name}`, 'B to change');
  }
  if (s.pressed.easy) {
    deliveries.easy = !deliveries.easy;
    showToast(`Easy mode ${deliveries.easy ? 'on' : 'off'}`, 'flight line · slow motion · header aim help');
  }
  if (s.pressed.toggleHelp) showControls = !showControls;
  if (s.pressed.slower || s.pressed.faster) {
    speedIndex = s.pressed.slower ? Math.min(SPEEDS.length - 1, speedIndex + 1) : Math.max(0, speedIndex - 1);
    showToast(`Game speed ${Math.round(SPEEDS[speedIndex] * 100)}%`, 'D-pad ← slower · → faster');
  }

  if (simulating || window.game?.paused) acc = 0; // paused: physics frozen, camera still follows
  while (acc >= STEP) {
    physicsStep(s);
    acc -= STEP;
  }
  player.syncMeshes();
  ball.sync();

  // Camera: behind and slightly above the player, looking towards goal. While
  // a delivery is coming in it pulls back, rises and swings away from the ball's
  // side, and looks partly towards the ball, so you can watch it arrive.
  const pp = player.pelvisPos;
  const fr = deliveries.framing();
  const want = fr
    ? { back: Math.min(CAM_BACK_MAX, 3.6 + 0.35 * fr.dist), up: Math.min(3.4, 1.9 + 0.1 * fr.dist), side: 1.2, look: 0.3, fov: 70 }
    : { back: 3.6, up: 1.9, side: 1.2, look: 0, fov: 55 };
  for (const k of ['back', 'up', 'side', 'look', 'fov']) camFrame[k] += (want[k] - camFrame[k]) * Math.min(1, dt * 2.5);
  if (Math.abs(camera.fov - camFrame.fov) > 0.05) { camera.fov = camFrame.fov; camera.updateProjectionMatrix(); }
  camTarget.lerp(new THREE.Vector3(pp.x, 1.0, pp.z), 0.1);
  // Crosses: the camera swings round a little towards the wing the ball comes
  // from, so its flight across you shows some depth (from straight behind it's
  // hard to tell whether it'll pass in front of or behind your head). Decided
  // once per delivery; a camera you've swung round yourself (R3) wins.
  // (the view turns TOWARDS the wing the ball comes from - the camera orbits
  // the other way round you - and only for crosses from wide: a ball dropping
  // over you from behind, the overhead kick, is best seen straight on)
  if (fr && camAutoSide == null) {
    const dx = fr.ball.x - pp.x, dz = fr.ball.z - pp.z;
    camAutoSide = Math.abs(dx) > Math.max(CAM_AUTO_WIDE, Math.abs(dz) * 0.7) ? -Math.sign(dx) : 0;
  }
  if (!fr) camAutoSide = null;
  camAuto += ((camOrbit.manual ? 0 : CAM_AUTO_YAW * (camAutoSide ?? 0)) - camAuto) * Math.min(1, dt * 2);
  camYawNow = camOrbit.yaw + camAuto;
  {
    const c = Math.cos(camYawNow), sn = Math.sin(camYawNow);
    const ox = camFrame.side * c + camFrame.back * sn, oz = -camFrame.side * sn + camFrame.back * c;
    camera.position.lerp(new THREE.Vector3(camTarget.x + ox, Math.max(0.4, camFrame.up + camOrbit.pitch * 2), camTarget.z + oz), 0.08);
  }
  const lookAt = new THREE.Vector3(camTarget.x - 2 * Math.sin(camYawNow), 1.0, camTarget.z - 2 * Math.cos(camYawNow));
  if (fr) camBall.copy(fr.ball);
  lookAt.lerp(camBall, camFrame.look);
  camera.lookAt(lookAt);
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
  player, world, input, controller, movement, attributes: ATTRIBUTES, ball, ballToFeet, crossIn, deliveries, SITUATIONS, keeper, KEEPER_LEVELS,
  get goals() { return goals; },
  get assist() { return assistLevel; }, set assist(v) { assistLevel = v; },
  reset() { player.reset(); controller.reset(); movement.momentum = 0; movement.amp = 0; },
  sim(seconds, inputs = {}, onStep = null) {
    simulating = true;
    controller.timeScale = 1; // (tests run at normal pose timing)
    const n = Math.round(seconds / STEP);
    for (let i = 0; i < n; i++) {
      const t = i * STEP;
      const s = Object.assign(blankInput(), typeof inputs === 'function' ? inputs(t) : inputs);
      physicsStep(s);
      if (onStep) onStep(t);
    }
    player.syncMeshes();
    ball.sync();
    simulating = false;
  },
};

ballToFeet();
requestAnimationFrame(frame);

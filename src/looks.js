// How the footballers look: shaped body parts (tapered limbs, a torso wider at
// the shoulders, hair, face, kit with a number, socks, boots, hands, gloves)
// laid over the simple physics shapes. Looks only - the colliders are untouched.
import * as THREE from 'three';

const mat = (color, roughness = 0.7, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });

// A rounded, tapered limb along Y from y0 (radius r0) to y1 (radius r1),
// optionally with a bulge (e.g. a calf) at fraction `at` of the length.
export function limb(r0, r1, y0, y1, bulge = 0, at = 0.5, seg = 14) {
  const pts = [];
  const N = 10;
  // bottom cap
  for (let i = 0; i <= 4; i++) {
    const a = -Math.PI / 2 + (i / 4) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * r0, y0 + Math.sin(a) * r0 * 0.6 + r0 * 0.6));
  }
  for (let i = 1; i < N; i++) {
    const f = i / N;
    const r = r0 + (r1 - r0) * f + bulge * Math.exp(-((f - at) ** 2) / 0.04);
    pts.push(new THREE.Vector2(r, y0 + r0 * 0.6 + (y1 - y0 - r0 * 0.6 - r1 * 0.6) * f));
  }
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * r1), y1 - r1 * 0.6 + Math.sin(a) * r1 * 0.6));
  }
  pts[0].x = 0.0001;
  return new THREE.LatheGeometry(pts, seg);
}

function mesh(geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true; o.receiveShadow = true;
  return o;
}

// A shirt number as a decal (canvas texture on a small curved patch)
function numberDecal(num, color, w, h) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color; g.font = 'bold 104px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(num), 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
}

// Torso: wider at the shoulders, narrower at the waist, flatter front to back.
// y runs from -h to +h around the centre.
function torsoGeo(h, sx, sz) {
  const prof = [[0.0, -1.0], [0.8, -0.97], [0.9, -0.6], [0.87, -0.2], [0.93, 0.25], [1.0, 0.55], [0.92, 0.8], [0.55, 0.97], [0.0, 1.0]];
  const pts = prof.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r * 0.15), y * h));
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.scale(sx, 1, sz);
  return geo;
}

// Head with hair, ears, nose and eyes. Faces -Z.
function headGroup(r, skin, hairColor, face = -1) {
  const g = new THREE.Group();
  const head = mesh(new THREE.SphereGeometry(r, 24, 18), skin);
  head.scale.set(0.9, 1.08, 0.98);
  g.add(head);
  // hair: a cap over the top and back
  const hair = mesh(new THREE.SphereGeometry(r * 1.05, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), mat(hairColor, 0.9));
  hair.scale.set(0.92, 1.08, 1.0);
  hair.rotation.x = -face * 0.35; // swept back from the forehead
  hair.position.set(0, r * 0.06, -face * r * 0.06);
  g.add(hair);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(r * 0.22, 10, 8), skin, s * r * 0.88, 0, 0);
    ear.scale.set(0.5, 1, 0.8);
    g.add(ear);
    const eye = mesh(new THREE.SphereGeometry(r * 0.1, 8, 6), mat(0x222222, 0.3), s * r * 0.34, r * 0.12, face * r * 0.88);
    g.add(eye);
    const brow = mesh(new THREE.BoxGeometry(r * 0.32, r * 0.07, r * 0.08), mat(hairColor, 0.9), s * r * 0.34, r * 0.3, face * r * 0.9);
    g.add(brow);
  }
  const nose = mesh(new THREE.ConeGeometry(r * 0.13, r * 0.32, 8), skin, 0, -r * 0.05, face * r * 1.02);
  nose.rotation.x = face * Math.PI / 2 * 0.85;
  g.add(nose);
  const mouth = mesh(new THREE.BoxGeometry(r * 0.38, r * 0.05, r * 0.05), mat(0x8a3b32, 0.6), 0, -r * 0.42, face * r * 0.86);
  g.add(mouth);
  return g;
}

function boot(color, accent) {
  const g = new THREE.Group();
  // upper: a stretched, rounded capsule along Z, toe pointing -Z
  const up = mesh(new THREE.CapsuleGeometry(0.044, 0.15, 6, 14), mat(color, 0.4));
  up.rotation.x = Math.PI / 2; up.scale.set(1.05, 1, 0.78); up.position.set(0, 0.002, -0.005);
  g.add(up);
  const stripe = mesh(new THREE.BoxGeometry(0.094, 0.012, 0.06), mat(accent, 0.4), 0, 0.012, 0.0);
  g.add(stripe);
  const sole = mesh(new THREE.BoxGeometry(0.086, 0.01, 0.235), mat(0x111111, 0.8), 0, -0.03, -0.005);
  g.add(sole);
  // a few studs
  for (const z of [-0.09, -0.04, 0.06]) for (const x of [-0.025, 0.025]) g.add(mesh(new THREE.CylinderGeometry(0.007, 0.006, 0.01, 6), mat(0xbbbbbb, 0.3), x, -0.038, z));
  return g;
}

// ---------- the outfield player (the ragdoll) ----------
export const PLAYER_KIT = { shirt: 0x2f6fd6, trim: 0xffffff, shorts: 0xf2f2f2, socks: 0x2f6fd6, boots: 0x1b1b1b, bootAccent: 0xff7a1a, skin: 0xe0ac69, hair: 0x3a2618, number: 9 };

// Builds a group per body part, in that part's own (physics body) frame.
export function playerParts(k = PLAYER_KIT) {
  const skin = mat(k.skin, 0.65), shirt = mat(k.shirt, 0.75), trim = mat(k.trim, 0.7), shorts = mat(k.shorts, 0.8), socks = mat(k.socks, 0.85);
  const P = {};

  // pelvis (box 0.28 x 0.18 x 0.2): shorts waist + seat
  P.pelvis = new THREE.Group();
  const hips = mesh(new THREE.SphereGeometry(0.15, 20, 14), shorts);
  hips.scale.set(1.08, 0.78, 0.8);
  P.pelvis.add(hips);
  const waist = mesh(new THREE.CylinderGeometry(0.135, 0.15, 0.06, 20), shorts, 0, 0.07, 0);
  waist.scale.set(1.05, 1, 0.78);
  P.pelvis.add(waist);

  // torso (capsule centred, 0.28 tall + caps): chest, shirt hem, collar, neck, number
  P.torso = new THREE.Group();
  // (user: the head looked small and the shoulders too big - slimmer chest, bigger head)
  P.torso.add(mesh(torsoGeo(0.29, 1.22, 0.7), shirt, 0, -0.01, 0));
  const collar = mesh(new THREE.TorusGeometry(0.052, 0.012, 8, 20), trim, 0, 0.27, 0);
  collar.rotation.x = Math.PI / 2;
  P.torso.add(collar);
  P.torso.add(mesh(new THREE.CylinderGeometry(0.05, 0.056, 0.14, 14), skin, 0, 0.32, 0));
  const num = numberDecal(k.number, '#ffffff', 0.16, 0.16);
  num.position.set(0, 0.06, 0.112); // on the back (he faces -Z)
  P.torso.add(num);

  // head (ball r 0.11)
  P.head = headGroup(0.115, skin, k.hair); // (0.105 looked small, 0.125 too big next to the keeper)

  for (const s of ['L', 'R']) {
    // thigh (capsule, joints at +-0.22): shorts leg over the top, skin below
    const th = new THREE.Group();
    th.add(mesh(limb(0.055, 0.082, -0.24, 0.2, 0.006, 0.6), skin));
    th.add(mesh(limb(0.094, 0.1, -0.02, 0.24), shorts));
    P['thigh' + s] = th;
    // shin: sock with a calf, a bit of knee showing above
    const sh = new THREE.Group();
    sh.add(mesh(limb(0.054, 0.056, 0.12, 0.23), skin));
    sh.add(mesh(limb(0.038, 0.056, -0.2, 0.17, 0.014, 0.65), socks));
    sh.add(mesh(new THREE.TorusGeometry(0.056, 0.008, 6, 16), trim, 0, 0.16, 0)).children.at(-1).rotation.x = Math.PI / 2;
    P['shin' + s] = sh;
    P['foot' + s] = boot(k.boots, k.bootAccent);
    // upper arm: short sleeve over the top
    const ua = new THREE.Group();
    ua.add(mesh(limb(0.038, 0.047, -0.14, 0.12), skin));
    ua.add(mesh(limb(0.056, 0.06, 0.0, 0.15), shirt));
    const cuff = mesh(new THREE.TorusGeometry(0.056, 0.007, 6, 16), trim, 0, 0.02, 0); cuff.rotation.x = Math.PI / 2;
    ua.add(cuff);
    P['upperArm' + s] = ua;
    // forearm + hand
    const la = new THREE.Group();
    la.add(mesh(limb(0.03, 0.04, -0.11, 0.13), skin));
    const hand = mesh(new THREE.SphereGeometry(0.042, 12, 10), skin, 0, -0.15, 0);
    hand.scale.set(0.65, 1.15, 0.95);
    la.add(hand);
    P['lowerArm' + s] = la;
  }
  return P;
}

// ---------- the goalkeeper (kinematic, see keeper.js) ----------
export const KEEPER_KIT = { shirt: 0xc9e83a, trim: 0x1d1d1d, shorts: 0x1d1d1d, socks: 0xc9e83a, boots: 0xf2f2f2, bootAccent: 0x2a5bd7, skin: 0xc68642, hair: 0x111111, glove: 0xf4f4f4, gloveAccent: 0x2a5bd7, number: 1 };

// Body group: origin = the torso capsule's centre (hips ~ at 0, he faces +Z)
export function keeperBody(k = KEEPER_KIT) {
  const skin = mat(k.skin, 0.65), shirt = mat(k.shirt, 0.7), shorts = mat(k.shorts, 0.8), socks = mat(k.socks, 0.85), trim = mat(k.trim, 0.7);
  const g = new THREE.Group();
  // legs: a slight ready stance, feet apart
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.add(mesh(limb(0.06, 0.085, -0.5, -0.05, 0.006, 0.6), skin));
    leg.add(mesh(limb(0.096, 0.104, -0.3, -0.02), shorts));
    leg.add(mesh(limb(0.04, 0.058, -0.93, -0.5, 0.015, 0.65), socks));
    const b = boot(k.boots, k.bootAccent);
    b.rotation.y = Math.PI; // toes towards +Z
    b.position.set(0, -0.93, 0.03);
    leg.add(b);
    leg.position.x = s * 0.11;
    leg.rotation.z = s * 0.11; // feet apart, ready to move
    g.add(leg);
  }
  const hips = mesh(new THREE.SphereGeometry(0.16, 20, 14), shorts, 0, -0.02, 0);
  hips.scale.set(1.08, 0.8, 0.8);
  g.add(hips);
  g.add(mesh(torsoGeo(0.32, 1.5, 0.8), shirt, 0, 0.33, 0));
  const collar = mesh(new THREE.TorusGeometry(0.056, 0.013, 8, 20), trim, 0, 0.62, 0);
  collar.rotation.x = Math.PI / 2;
  g.add(collar);
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.14, 14), skin, 0, 0.67, 0));
  const num = numberDecal(k.number, '#1d1d1d', 0.12, 0.12);
  num.position.set(0.09, 0.47, 0.125); // small number on the chest (he faces the player)
  g.add(num);
  const back = numberDecal(k.number, '#1d1d1d', 0.2, 0.2);
  back.position.set(0, 0.4, -0.125); back.rotation.y = Math.PI;
  g.add(back);
  const head = headGroup(0.11, skin, k.hair, 1);
  head.position.y = 0.85;
  g.add(head);
  return g;
}

// Arm group: origin = the arm capsule's centre, +Y towards the hand; the
// shoulder is at -0.33, the glove at +0.31. Long sleeves.
export function keeperArm(k = KEEPER_KIT) {
  const shirt = mat(k.shirt, 0.7), glove = mat(k.glove, 0.5), accent = mat(k.gloveAccent, 0.5);
  const g = new THREE.Group();
  g.add(mesh(limb(0.06, 0.045, -0.36, 0.0), shirt));   // upper arm (shoulder end thicker)
  g.add(mesh(limb(0.047, 0.04, -0.02, 0.24), shirt));  // forearm
  const cuff = mesh(limb(0.05, 0.052, 0.2, 0.27), accent);
  g.add(cuff);
  const palm = mesh(new THREE.SphereGeometry(0.07, 14, 10), glove, 0, 0.33, 0);
  palm.scale.set(1.05, 1.35, 0.55);
  g.add(palm);
  for (let i = 0; i < 4; i++) {
    const f = mesh(new THREE.CapsuleGeometry(0.017, 0.06, 4, 8), glove, -0.045 + i * 0.03, 0.43, 0);
    g.add(f);
  }
  const thumb = mesh(new THREE.CapsuleGeometry(0.018, 0.05, 4, 8), glove, 0.07, 0.33, 0.02);
  thumb.rotation.z = -0.7;
  g.add(thumb);
  return g;
}

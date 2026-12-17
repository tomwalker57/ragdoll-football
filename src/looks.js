// How the footballers look: shaped body parts (tapered limbs, a torso wider at
// the shoulders, hair, face, kit with a number, socks, boots, hands, gloves)
// laid over the simple physics shapes. Looks only - the colliders are untouched.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const mat = (color, roughness = 0.7, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });

// (looks pass 2, user: "more realistic") a fine knit for the kit fabric and a
// soft sheen on skin, both drawn on canvases - no image files
let knitTex = null;
function knit() {
  if (knitTex) return knitTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), img = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const v = 232 + ((x + (y >> 1)) % 4 < 2 ? 14 : 0) + Math.random() * 12;
    const i = (y * 128 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.min(255, v); img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  knitTex = new THREE.CanvasTexture(c); knitTex.wrapS = knitTex.wrapT = THREE.RepeatWrapping; knitTex.repeat.set(6, 6);
  knitTex.colorSpace = THREE.SRGBColorSpace;
  return knitTex;
}
const fabric = (color, roughness = 0.8) => new THREE.MeshStandardMaterial({ color, roughness, map: knit() });
// ---- shirt patterns (user: "customise your own kit more to have stripes or something, so you can recreate kits
// you like"): k.pattern 'stripes' | 'hoops' | 'halves' | 'sash' | 'pinstripes' (else plain) in k.pattern2 over
// k.shirt, drawn on a canvas in the torso's lathe UVs (u round the body from the back, 0.5 = the front centre;
// v from the hem up), with the knit's grain on top. One texture per pattern + colours.
export const PATTERNS = ['plain', 'stripes', 'hoops', 'halves', 'sash', 'pinstripes'];
const patternTex = new Map();
function patternMap(k) {
  const key = `${k.pattern}|${k.shirt}|${k.pattern2}`;
  if (patternTex.has(key)) return patternTex.get(key);
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), hex = (v) => '#' + (v >>> 0).toString(16).padStart(6, '0');
  g.fillStyle = hex(k.shirt); g.fillRect(0, 0, W, H);
  g.fillStyle = hex(k.pattern2 ?? 0xffffff);
  const p = k.pattern;
  if (p === 'stripes') { const n = 10; for (let i = 0; i < n; i++) g.fillRect(((i + 0.25) / n) * W, 0, W / n / 2, H); }   // (a stripe down the front centre)
  else if (p === 'pinstripes') { const n = 26; for (let i = 0; i < n; i++) g.fillRect((i / n) * W, 0, 2, H); }
  else if (p === 'hoops') { const n = 7; for (let i = 0; i < n; i += 2) g.fillRect(0, (i / n) * H, W, H / n); }
  else if (p === 'halves') g.fillRect(0, 0, W / 2, H);
  else if (p === 'sash') {   // (shoulder to hip across the front, and across the back)
    for (const u0 of [0.5, 0]) { g.save(); g.translate(u0 * W, H / 2); g.transform(1, 0, -0.9, 1, 0, 0); g.fillRect(-W * 0.06, -H, W * 0.12, H * 2); g.restore(); }
    g.save(); g.translate(W, H / 2); g.transform(1, 0, -0.9, 1, 0, 0); g.fillRect(-W * 0.06, -H, W * 0.12, H * 2); g.restore();
  }
  // the knit's grain
  const img = g.getImageData(0, 0, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const f = (0.91 + ((x + (y >> 1)) % 4 < 2 ? 0.05 : 0) + Math.random() * 0.04), i = (y * W + x) * 4;
    img.data[i] *= f; img.data[i + 1] *= f; img.data[i + 2] *= f;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  patternTex.set(key, t);
  return t;
}
// the chest's material: plain = the knit in the shirt colour, else the pattern
const chestMat = (k, roughness) => (PATTERNS.includes(k.pattern) && k.pattern !== 'plain' ? new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, map: patternMap(k) }) : fabric(k.shirt, roughness));
const skinMat = (color) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, sheen: 0.4, sheenColor: new THREE.Color(0xffd8c0), sheenRoughness: 0.6, clearcoat: 0.05 });

// A hand: palm, curled fingers and a thumb (+Y = towards the wrist end given by `up`)
function handGroup(m, scale = 1) {
  const g = new THREE.Group();
  const palm = mesh(new THREE.SphereGeometry(0.036, 12, 10), m);
  palm.scale.set(0.62, 1.1, 1.0); g.add(palm);
  for (let i = 0; i < 4; i++) {
    const f = mesh(new THREE.CapsuleGeometry(0.0095, 0.034, 4, 6), m, 0, -0.045, -0.024 + i * 0.016);
    f.rotation.x = 0.1 * (i - 1.5); f.rotation.z = 0.25; g.add(f);
  }
  const th = mesh(new THREE.CapsuleGeometry(0.011, 0.03, 4, 6), m, 0.018, -0.012, -0.03);
  th.rotation.x = 0.7; g.add(th);
  g.scale.setScalar(scale);
  return g;
}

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
  // skull a little narrower and taller, with a jaw and chin under the face
  // (kept well inside / outside the skull: near-touching spheres flickered)
  const head = mesh(new THREE.SphereGeometry(r, 28, 20), skin);
  head.scale.set(0.86, 1.06, 0.96);
  g.add(head);
  const jaw = mesh(new THREE.SphereGeometry(r * 0.7, 20, 14), skin, 0, -r * 0.36, face * r * 0.14);
  jaw.scale.set(0.95, 0.85, 1.0); g.add(jaw);
  const chin = mesh(new THREE.SphereGeometry(r * 0.24, 12, 10), skin, 0, -r * 0.8, face * r * 0.6);
  chin.scale.set(1.15, 0.75, 0.85); g.add(chin);
  // hair: a cap with the hairline well up the forehead, lower at the back
  const hm = mat(hairColor, 0.95);
  const hair = mesh(new THREE.SphereGeometry(r * 1.05, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.43), hm);
  hair.scale.set(0.92, 1.1, 1.02);
  hair.rotation.x = -face * 0.42; // front edge up, back edge down
  hair.position.set(0, r * 0.06, -face * r * 0.04);
  g.add(hair);
  const top = mesh(new THREE.SphereGeometry(r * 0.72, 16, 10), hm, 0, r * 0.66, -face * r * 0.08);
  top.scale.set(1.1, 0.5, 1.15); g.add(top);
  const white = mat(0xf4f1ea, 0.35), iris = mat(0x3b2a1c, 0.25), pupil = mat(0x0a0a0a, 0.2);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(r * 0.22, 10, 8), skin, s * r * 0.84, -r * 0.02, 0);
    ear.scale.set(0.45, 1, 0.75);
    g.add(ear);
    // eyes: an almond of white on the face surface, iris and pupil on it
    const ex = s * r * 0.31, ey = r * 0.12;
    const eye = mesh(new THREE.SphereGeometry(r * 0.12, 14, 10), white, ex, ey, face * r * 0.83);
    eye.scale.set(1.25, 0.72, 0.5); g.add(eye);
    g.add(mesh(new THREE.SphereGeometry(r * 0.065, 12, 8), iris, ex, ey, face * r * 0.875));
    g.add(mesh(new THREE.SphereGeometry(r * 0.032, 8, 6), pupil, ex, ey, face * r * 0.915));
    const brow = mesh(new THREE.CapsuleGeometry(r * 0.04, r * 0.2, 4, 6), hm, s * r * 0.32, r * 0.3, face * r * 0.86);
    brow.rotation.z = Math.PI / 2 + s * 0.15; g.add(brow);
  }  // nose: a bridge and a tip
  const bridge = mesh(new THREE.CapsuleGeometry(r * 0.07, r * 0.2, 4, 8), skin, 0, -r * 0.02, face * r * 0.92);
  bridge.rotation.x = face * 0.35; g.add(bridge);
  const tip = mesh(new THREE.SphereGeometry(r * 0.1, 10, 8), skin, 0, -r * 0.15, face * r * 0.98);
  tip.scale.set(1.2, 0.85, 0.9); g.add(tip);
  const mouth = mesh(new THREE.CapsuleGeometry(r * 0.03, r * 0.24, 4, 6), mat(0x9a4a3e, 0.5), 0, -r * 0.43, face * r * 0.86);
  mouth.rotation.z = Math.PI / 2; g.add(mouth);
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
  // (looks pass 2, user: "more realistic": no gaps at the joints, muscle shape,
  // real hands and face, slimmer shorts, a knit on the kit)
  const skin = skinMat(k.skin), shirt = fabric(k.shirt, 0.75), trim = fabric(k.trim, 0.7), shorts = fabric(k.shorts, 0.8), socks = fabric(k.socks, 0.85);
  // (a second colour, user: "claret and blue Villa or West Ham would feel better": k.sleeves, the shirt's by default)
  const sleeves = k.sleeves != null && k.sleeves !== k.shirt ? fabric(k.sleeves, 0.75) : shirt;
  const P = {};

  // pelvis (box 0.28 x 0.18 x 0.2; hips at y +0.0, thighs hang from x +-0.1): shorts
  P.pelvis = new THREE.Group();
  const hips = mesh(new THREE.SphereGeometry(0.14, 22, 14), shorts);
  hips.scale.set(1.12, 0.72, 0.78);
  P.pelvis.add(hips);
  const waist = mesh(new THREE.CylinderGeometry(0.13, 0.142, 0.07, 22), shorts, 0, 0.07, 0);
  waist.scale.set(1.05, 1, 0.76);
  P.pelvis.add(waist);
  const band = mesh(new THREE.CylinderGeometry(0.131, 0.133, 0.018, 22, 1, true), trim, 0, 0.1, 0);
  band.scale.set(1.05, 1, 0.76); P.pelvis.add(band);
  // shorts side stripes
  for (const s of [-1, 1]) { const st = mesh(new THREE.BoxGeometry(0.008, 0.12, 0.04), trim, s * 0.148, 0.02, 0); P.pelvis.add(st); }

  // torso (capsule centred, shoulders at x +-0.24, y +0.17): chest, collar, neck, number
  P.torso = new THREE.Group();
  // (user: the head looked small and the shoulders too big - slimmer chest, bigger head)
  P.torso.add(mesh(torsoGeo(0.29, 1.22, 0.7), chestMat(k, 0.75), 0, -0.01, 0));
  // trapezius: the slope from the neck down to each shoulder, and the shoulder
  // itself, so the arm joins the body instead of floating beside it
  for (const s of [-1, 1]) {
    const trap = mesh(new THREE.CapsuleGeometry(0.05, 0.13, 6, 12), shirt, s * 0.11, 0.215, 0.005);
    trap.rotation.z = s * (Math.PI / 2 - 0.32); trap.scale.set(1, 1, 0.85); P.torso.add(trap);
    const sh = mesh(new THREE.SphereGeometry(0.068, 16, 12), sleeves, s * 0.215, 0.16, 0);
    sh.scale.set(0.9, 0.95, 0.9); P.torso.add(sh);
  }
  const collar = mesh(new THREE.TorusGeometry(0.058, 0.012, 8, 22), trim, 0, 0.27, 0);
  collar.rotation.x = Math.PI / 2; P.torso.add(collar);  P.torso.add(mesh(limb(0.056, 0.05, 0.22, 0.4), skin));   // neck, thicker at the base
  const num = numberDecal(k.number, '#ffffff', 0.16, 0.16);
  num.position.set(0, 0.06, 0.112); // on the back (he faces -Z)
  P.torso.add(num);

  // head (ball r 0.11)
  P.head = headGroup(0.115, skin, k.hair); // (0.105 looked small, 0.125 too big next to the keeper)

  for (const s of ['L', 'R']) {
    // thigh (capsule, hip +0.22, knee -0.22): quad + hamstring shape, kneecap
    const th = new THREE.Group();
    th.add(mesh(limb(0.052, 0.08, -0.25, 0.2, 0.012, 0.62), skin));
    const quad = mesh(new THREE.SphereGeometry(0.06, 14, 10), skin, 0, -0.08, -0.022);
    quad.scale.set(0.95, 1.9, 0.75); th.add(quad);
    th.add(mesh(new THREE.SphereGeometry(0.046, 12, 10), skin, 0, -0.225, -0.012));   // knee
    th.add(mesh(limb(0.09, 0.096, -0.04, 0.24), shorts));
    P['thigh' + s] = th;
    // shin (knee +0.2, ankle -0.2): sock with a calf, a bit of knee showing above
    const sh = new THREE.Group();
    sh.add(mesh(limb(0.048, 0.052, 0.1, 0.24), skin));
    sh.add(mesh(limb(0.036, 0.054, -0.21, 0.15, 0.016, 0.66), socks));
    const calf = mesh(new THREE.SphereGeometry(0.045, 12, 10), socks, 0, 0.02, 0.018);
    calf.scale.set(0.95, 1.7, 0.85); sh.add(calf);
    sh.add(mesh(new THREE.TorusGeometry(0.054, 0.008, 6, 16), trim, 0, 0.14, 0)).children.at(-1).rotation.x = Math.PI / 2;
    P['shin' + s] = sh;
    P['foot' + s] = boot(k.boots, k.bootAccent);
    // upper arm (shoulder +0.12, elbow -0.14): deltoid in the sleeve, biceps, elbow
    const ua = new THREE.Group();
    // (a keeper's kit, k.glove: long sleeves and gloves)
    ua.add(mesh(limb(0.034, 0.046, -0.15, 0.1, 0.006, 0.55), k.glove ? sleeves : skin));
    ua.add(mesh(limb(0.055, 0.062, -0.01, 0.15), sleeves));
    const delt = mesh(new THREE.SphereGeometry(0.062, 14, 12), sleeves, 0, 0.1, 0);
    delt.scale.set(1, 1.1, 1); ua.add(delt);
    ua.add(mesh(new THREE.SphereGeometry(0.034, 12, 10), skin, 0, -0.14, 0));   // elbow
    const cuff = mesh(new THREE.TorusGeometry(0.056, 0.007, 6, 16), trim, 0, 0.0, 0); cuff.rotation.x = Math.PI / 2;
    ua.add(cuff);
    P['upperArm' + s] = ua;
    // forearm (elbow +0.135) + wrist + hand
    const la = new THREE.Group();
    la.add(mesh(limb(0.024, 0.038, -0.12, 0.14, 0.006, 0.7), k.glove ? shirt : skin));
    la.add(mesh(new THREE.SphereGeometry(0.031, 12, 10), k.glove ? shirt : skin, 0, 0.135, 0));     // elbow
    const hand = k.glove ? gloveHand(k) : handGroup(skin); hand.position.y = -0.155;
    if (s === 'L') hand.scale.x = -1; // (thumb on the inside)
    la.add(hand);
    P['lowerArm' + s] = la;
  }
  return P;
}

// you in goal (keeper sandbox): your own keeper kit - not the AI keeper's colours
export const MY_KEEPER_KIT = { shirt: 0xff8a1f, trim: 0x1d1d1d, shorts: 0x1d1d1d, socks: 0xff8a1f, boots: 0x1b1b1b, bootAccent: 0xff8a1f, skin: 0xe0ac69, hair: 0x3a2618, glove: 0xf4f4f4, gloveAccent: 0x2fbf5a, number: 1 };
// a goalkeeper's glove on the ragdoll's forearm (hand end at the group's origin, fingers down -Y)
function gloveHand(k) {
  const g = new THREE.Group(), glove = mat(k.glove, 0.45), accent = mat(k.gloveAccent, 0.5);
  g.add(mesh(limb(0.042, 0.046, 0.0, 0.07), accent));                        // cuff / strap
  const palm = mesh(new THREE.SphereGeometry(0.06, 14, 10), glove, 0, -0.045, 0);
  palm.scale.set(1.15, 1.15, 0.6); g.add(palm);
  // the dark latex catching face on the palm side (-Z), so you can see which way they face
  const latex = mesh(new THREE.SphereGeometry(0.052, 14, 10), mat(0x2b2b2b, 0.9), 0, -0.05, -0.017);
  latex.scale.set(1.1, 1.2, 0.45); g.add(latex);
  g.userData.wrist = true;   // (Ragdoll.syncMeshes turns it palm-forward in goal)
  for (let i = 0; i < 4; i++) {
    const f = mesh(new THREE.CapsuleGeometry(0.017, 0.06, 4, 8), glove, -0.042 + i * 0.028, -0.12, 0);
    g.add(f);
  }
  const thumb = mesh(new THREE.CapsuleGeometry(0.018, 0.045, 4, 8), glove, 0.07, -0.05, 0.02);
  thumb.rotation.z = 0.7; g.add(thumb);
  return g;
}

// ---------- the goalkeeper (kinematic, see keeper.js) ----------
export const KEEPER_KIT = { shirt: 0xc9e83a, trim: 0x1d1d1d, shorts: 0x1d1d1d, socks: 0xc9e83a, boots: 0xf2f2f2, bootAccent: 0x2a5bd7, skin: 0xc68642, hair: 0x111111, glove: 0xf4f4f4, gloveAccent: 0x2a5bd7, number: 1 };

// Body group: origin = the torso capsule's centre (hips ~ at 0, he faces +Z)
// One leg (origin = the hip, the boot ~0.93 m down -Y, toes towards +Z):
// thigh with quad + kneecap, shorts leg, sock with calf, boot
export function kitLeg(k = KEEPER_KIT) {
  const skin = skinMat(k.skin), shorts = fabric(k.shorts, 0.8), socks = fabric(k.socks, 0.85);
  const leg = new THREE.Group();
  leg.add(mesh(limb(0.058, 0.09, -0.52, -0.05, 0.016, 0.62), skin));
  const quad = mesh(new THREE.SphereGeometry(0.068, 14, 10), skin, 0, -0.33, 0.026);
  quad.scale.set(0.95, 1.8, 0.75); leg.add(quad);
  leg.add(mesh(new THREE.SphereGeometry(0.047, 12, 10), skin, 0, -0.5, 0.014));
  leg.add(mesh(limb(0.092, 0.1, -0.3, -0.02), shorts));
  // the shin hangs from the knee (KNEE_Y), so it can bend: leg.userData.shin.rotation.x
  // (+ = heel back). Static legs (the keeper) just leave it straight.
  const KY = -0.47, shin = new THREE.Group();
  shin.position.y = KY;
  shin.add(mesh(limb(0.05, 0.054, -0.62 - KY, -0.46 - KY), skin));
  shin.add(mesh(limb(0.038, 0.056, -0.93 - KY, -0.55 - KY, 0.016, 0.66), socks));
  const calf = mesh(new THREE.SphereGeometry(0.046, 12, 10), socks, 0, -0.68 - KY, -0.018);
  calf.scale.set(0.95, 1.7, 0.85); shin.add(calf);
  const b = boot(k.boots, k.bootAccent);
  b.rotation.y = Math.PI; // toes towards +Z
  b.position.set(0, -0.93 - KY, 0.03);
  shin.add(b);
  leg.add(shin);
  leg.userData.shin = shin;
  return leg;
}

// noLegs: the defender's legs are separate objects (they splay out to block)
export function keeperBody(k = KEEPER_KIT, noLegs = false) {
  const skin = skinMat(k.skin), shirt = fabric(k.shirt, 0.7), shorts = fabric(k.shorts, 0.8), trim = fabric(k.trim, 0.7);
  const sleeves = k.sleeves != null && k.sleeves !== k.shirt ? fabric(k.sleeves, 0.7) : shirt;
  const g = new THREE.Group();
  // legs: a slight ready stance, feet apart
  for (const s of noLegs ? [] : [-1, 1]) {
    const leg = kitLeg(k);
    leg.position.x = s * 0.11;
    leg.rotation.z = s * 0.11; // feet apart, ready to move
    g.add(leg);
  }
  const hips = mesh(new THREE.SphereGeometry(0.15, 22, 14), shorts, 0, -0.02, 0);
  hips.scale.set(1.12, 0.74, 0.8);
  g.add(hips);
  g.add(mesh(torsoGeo(0.32, 1.5, 0.8), chestMat(k, 0.7), 0, 0.33, 0));
  // trapezius + shoulders, where the arms hang from (keeper.js: shoulder x +-0.24, y 0.5)
  for (const s of [-1, 1]) {
    const trap = mesh(new THREE.CapsuleGeometry(0.055, 0.14, 6, 12), shirt, s * 0.12, 0.565, 0);
    trap.rotation.z = s * (Math.PI / 2 - 0.32); trap.scale.set(1, 1, 0.85); g.add(trap);
    g.add(mesh(new THREE.SphereGeometry(0.072, 16, 12), sleeves, s * 0.225, 0.5, 0));
  }
  const collar = mesh(new THREE.TorusGeometry(0.06, 0.014, 8, 20), trim, 0, 0.62, 0);
  collar.rotation.x = Math.PI / 2;
  g.add(collar);
  g.add(mesh(limb(0.058, 0.05, 0.56, 0.74), skin));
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
// shoulder is at -0.33, the glove at +0.31. Long sleeves, big gloves.
export function keeperArm(k = KEEPER_KIT) {
  const shirt = fabric(k.shirt, 0.7), glove = mat(k.glove, 0.45), accent = mat(k.gloveAccent, 0.5), latex = mat(0x2b2b2b, 0.9);
  const g = new THREE.Group();
  const sh = mesh(new THREE.SphereGeometry(0.068, 16, 12), shirt, 0, -0.33, 0);  // shoulder cap: no gap to the body
  g.add(sh);
  g.add(mesh(limb(0.058, 0.044, -0.34, 0.0, 0.006, 0.4), shirt));   // upper arm (deltoid end thicker)
  g.add(mesh(new THREE.SphereGeometry(0.046, 12, 10), shirt, 0, -0.01, 0));  // elbow
  g.add(mesh(limb(0.04, 0.048, -0.02, 0.22, 0.006, 0.3), shirt));  // forearm
  // glove: cuff + strap, palm, latex palm face, long padded fingers, thumb
  g.add(mesh(limb(0.054, 0.058, 0.19, 0.27), glove));
  const strap = mesh(new THREE.CylinderGeometry(0.061, 0.061, 0.03, 16), accent, 0, 0.225, 0);
  g.add(strap);
  const palm = mesh(new THREE.SphereGeometry(0.078, 16, 12), glove, 0, 0.335, 0);
  palm.scale.set(1.1, 1.3, 0.55);
  g.add(palm);
  const face = mesh(new THREE.SphereGeometry(0.07, 14, 10), latex, 0, 0.34, 0.012);
  face.scale.set(1.08, 1.25, 0.45);
  g.add(face);
  for (let i = 0; i < 4; i++) {
    const len = [0.06, 0.075, 0.072, 0.055][i];
    const f = mesh(new THREE.CapsuleGeometry(0.019, len, 4, 8), glove, -0.052 + i * 0.033, 0.43 + len * 0.3, 0);
    f.rotation.z = (i - 1.5) * -0.06; g.add(f);
  }
  const thumb = mesh(new THREE.CapsuleGeometry(0.02, 0.055, 4, 8), glove, 0.082, 0.325, 0.02);
  thumb.rotation.z = -0.75;
  g.add(thumb);
  const stripe = mesh(new THREE.BoxGeometry(0.15, 0.022, 0.045), accent, 0, 0.38, -0.022);
  g.add(stripe);
  return g;
}

// ---------- the defender (kinematic, see defender.js): an original kit, short sleeves ----------
export const DEFENDER_KIT = { shirt: 0xb3262e, trim: 0xffffff, shorts: 0xffffff, socks: 0xb3262e, boots: 0x1b1b1b, bootAccent: 0xffd23a, skin: 0x8d5524, hair: 0x1a1a1a, number: 5 };
// Arm group like keeperArm (origin = the capsule's centre, shoulder at -0.33,
// hand at +0.31) but a short sleeve, bare forearm and a hand
export function defenderArm(k = DEFENDER_KIT) {
  const shirt = fabric(k.sleeves ?? k.shirt, 0.7), skin = skinMat(k.skin);   // (all sleeve: the second colour)
  const g = new THREE.Group();
  g.add(mesh(new THREE.SphereGeometry(0.066, 16, 12), shirt, 0, -0.33, 0));
  g.add(mesh(limb(0.066, 0.058, -0.32, -0.12), shirt));                     // sleeve
  g.add(mesh(limb(0.042, 0.052, -0.2, 0.0, 0.006, 0.4), skin));             // upper arm
  g.add(mesh(new THREE.SphereGeometry(0.042, 12, 10), skin, 0, -0.01, 0));  // elbow
  g.add(mesh(limb(0.032, 0.042, -0.02, 0.24, 0.006, 0.3), skin));           // forearm
  const hand = handGroup(skin, 1.05);
  hand.rotation.z = Math.PI; hand.position.y = 0.3;
  g.add(hand);
  return g;
}
// ---- fewer draw calls (user: "a bit laggy when there are quite a few players in") ----
// A built player is ~80 little meshes (eyes, fingers, studs...): six box players were ~500 draw
// calls, twice with shadows (+6..17 ms a frame). bakeMeshes merges every rigid piece into one
// mesh per material: the root and any part that moves on its own (an Object3D kept in some
// node's userData - a leg's shin - or a glove's wrist) keep their own merged meshes, so poses,
// replays and Defender.dress (which swaps materials in the same order) still work.
const matKey = (m) => `${m.type}|${m.color?.getHexString?.() ?? ''}|${m.map?.uuid ?? ''}|${m.transparent}|${m.roughness}|${m.side}|${m.depthWrite}`;
export function bakeMeshes(root) {
  root.updateMatrixWorld(true);
  const pivots = new Set([root]);
  root.traverse((o) => {
    if (o.userData?.wrist) pivots.add(o);
    for (const v of Object.values(o.userData ?? {})) if (v?.isObject3D) pivots.add(v);
  });
  for (const P of pivots) {
    const inv = P.matrixWorld.clone().invert();
    const groups = new Map(), drop = [];
    const walk = (o) => {
      for (const ch of o.children) {
        if (pivots.has(ch)) continue;   // its own pivot: baked separately
        if (ch.isMesh && ch.visible && !ch.isSkinnedMesh && !ch.children.length) {
          const k = matKey(ch.material);
          if (!groups.has(k)) groups.set(k, { mat: ch.material, list: [] });
          groups.get(k).list.push(ch);
          drop.push(ch);
        } else walk(ch);
      }
    };
    walk(P);
    for (const { mat, list } of groups.values()) {
      const geos = list.map((m) => {
        let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        const M = inv.clone().multiply(m.matrixWorld);
        g.applyMatrix4(M);
        if (M.determinant() < 0) {   // (mirrored: put the triangles back the right way round)
          for (const name of Object.keys(g.attributes)) {
            const a = g.attributes[name], s = a.itemSize, arr = a.array;
            for (let t = 0; t < a.count; t += 3) for (let j = 0; j < s; j++) { const i1 = (t + 1) * s + j, i2 = (t + 2) * s + j, x = arr[i1]; arr[i1] = arr[i2]; arr[i2] = x; }
          }
        }
        return g;
      });
      const names = ['position', 'normal', 'uv'].filter((n) => geos.every((g) => g.attributes[n]));
      for (const g of geos) for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) { for (const m of list) drop.splice(drop.indexOf(m), 1); continue; }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = list.some((m) => m.castShadow); mesh.receiveShadow = list.some((m) => m.receiveShadow);
      mesh.renderOrder = list[0].renderOrder;
      P.add(mesh);
    }
    for (const m of drop) { m.parent?.remove(m); m.geometry.dispose(); }
    // (and the empty groups left behind - each pivot ends up with only its merged meshes and its pivots)
    const hasPivot = (o) => { let f = false; o.traverse((x) => { if (x !== o && pivots.has(x)) f = true; }); return f; };
    for (const ch of [...P.children]) if (!ch.isMesh && !pivots.has(ch) && !hasPivot(ch)) P.remove(ch);
  }
  return root;
}

// Replays (user: "I'm scoring some screamers and then never getting to see
// them again"). The recorder keeps the last few seconds of every moving thing
// (player parts, ball, keeper) plus the camera, 60 times a second of game
// time; a goal cuts out the run-up to it as a "recent" replay (in memory,
// this session only - main.js). Only the ones the player keeps are stored in
// IndexedDB (user: don't store every goal). The REPLAYS menu plays them back (just moving the meshes - the
// physics isn't touched) and can export one as a video file to send to people.
import * as THREE from 'three';

export const REPLAY_FPS = 60;        // frames per second of game time
const KEEP = 14;                     // s kept in the rolling buffer
const CAM = 8;                       // camera floats per frame: position, quaternion, fov
export const REPLAY_V = 2;           // 2: + shown per object (1: 7 floats an object, no visibility)
const PER = 8;

// ---------- recording ----------
export class Recorder {
  // objects: THREE.Object3D[] (their world = local transform), or a function giving them - the
  // list can be rebuilt (a winger's new kit = new meshes) but never changes length.
  // Per object per frame: position, quaternion, shown (user: the defenders "just disappear")
  constructor(objects, camera) {
    this.list = typeof objects === 'function' ? objects : () => objects;
    this.camera = camera;
    this.size = this.list().length;
    this.stride = this.size * PER + CAM;
    this.max = KEEP * REPLAY_FPS;
    this.buf = new Float32Array(this.max * this.stride);
    this.head = 0; this.n = 0;
    this.count = 0;                    // frames captured ever (to measure clip lengths)
  }
  capture() {
    const o = this.head * this.stride, b = this.buf;
    let i = o;
    for (const m of this.list()) {
      const p = m.position, q = m.quaternion;
      b[i++] = p.x; b[i++] = p.y; b[i++] = p.z; b[i++] = q.x; b[i++] = q.y; b[i++] = q.z; b[i++] = q.w; b[i++] = m.visible ? 1 : 0;
    }
    const c = this.camera;
    b[i++] = c.position.x; b[i++] = c.position.y; b[i++] = c.position.z;
    b[i++] = c.quaternion.x; b[i++] = c.quaternion.y; b[i++] = c.quaternion.z; b[i++] = c.quaternion.w; b[i++] = c.fov;
    this.head = (this.head + 1) % this.max;
    this.n = Math.min(this.n + 1, this.max);
    this.count++;
  }
  // the last `frames` frames, oldest first
  clip(frames) {
    const k = Math.min(this.n, Math.max(1, Math.round(frames)));
    const out = new Float32Array(k * this.stride);
    for (let i = 0; i < k; i++) {
      const idx = (this.head - k + i + this.max) % this.max;
      out.set(this.buf.subarray(idx * this.stride, (idx + 1) * this.stride), i * this.stride);
    }
    return { frames: k, data: out };
  }
}

// ---------- storage (IndexedDB: 'meta' for the list, 'data' for the frames) ----------
let dbP = null;
function db() {
  dbP ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('ragdollFootball', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meta', { keyPath: 'id' });
      req.result.createObjectStore('data', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbP;
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function listReplays() {
  const d = await db();
  const all = await req(d.transaction('meta').objectStore('meta').getAll());
  return all.sort((a, b) => b.id - a.id);   // newest first
}
export async function saveReplay(meta, data) {
  const d = await db();
  const tx = d.transaction(['meta', 'data'], 'readwrite');
  tx.objectStore('meta').put(meta);
  tx.objectStore('data').put({ id: meta.id, data: data.buffer });
  await done(tx);
}
// give a replay your own name ('' = back to the automatic title)
export async function renameReplay(id, name) {
  const d = await db();
  const tx = d.transaction('meta', 'readwrite');
  const st = tx.objectStore('meta');
  const meta = await req(st.get(id));
  if (meta) { if (name) meta.name = name; else delete meta.name; st.put(meta); }
  await done(tx);
}
export async function loadReplay(id) {
  const d = await db();
  const r = await req(d.transaction('data').objectStore('data').get(id));
  return r ? new Float32Array(r.data) : null;
}
export async function deleteReplay(id) {
  const d = await db();
  const tx = d.transaction(['meta', 'data'], 'readwrite');
  tx.objectStore('meta').delete(id);
  tx.objectStore('data').delete(id);
  await done(tx);
}

// ---------- playback ----------
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
export class Player {
  // rec: { meta, data }; objects: the same list the recorder used
  constructor(rec, objects, camera) {
    this.meta = rec.meta; this.data = rec.data; this.objects = objects; this.camera = camera;
    this.stride = this.meta.stride; this.frames = this.meta.frames;
    this.per = (this.meta.v ?? 1) >= 2 ? 8 : 7;
    this.f = 0;              // current frame (fractional)
    this.speed = 1;
    this.paused = false;
    this.view = 0;           // 0 = your camera, 1 = TV camera from the side, 2 = behind the goal, 3 = free camera
    this.tvLook = new THREE.Vector3();
    // free camera (user: "move the camera round yourself as you make the
    // recording or just rewatch"): orbits the action - right stick round /
    // up-down, left stick in / out and round
    this.free = { yaw: 0, pitch: 0.3, dist: 7 };
  }
  // switching to the free camera starts it where the camera is now
  setView(v) {
    if (v === 3) {
      const c = this.camera.position, l = this.tvLook;
      const dx = c.x - l.x, dy = c.y - l.y, dz = c.z - l.z, d = Math.hypot(dx, dy, dz) || 7;
      this.free = { yaw: Math.atan2(dx, dz), pitch: clampN(Math.asin(dy / d), -0.1, 1.3), dist: clampN(d, FREE_MIN, FREE_MAX) };
    }
    this.view = v;
  }
  // sticks (real dt): turn / tilt / zoom the free camera
  steer(s, dt) {
    if (this.view !== 3) return;
    const f = this.free;
    // (user: it turned slowly on its own) a resting stick that sits a little off
    // centre got past the game's small dead zone and kept turning it: a bigger,
    // round one here - an unattended camera has to stay exactly still
    const dzs = (x, y) => { const m = Math.hypot(x, y); if (m < FREE_DEAD) return [0, 0]; const k = (m - FREE_DEAD) / (1 - FREE_DEAD) / m; return [x * k, y * k]; };
    const [lx, ly] = dzs(s.lx, s.ly), [rx, ry] = dzs(s.rx, s.ry);
    s = { lx, ly, rx, ry };
    f.yaw -= (s.rx + 0.6 * s.lx) * FREE_TURN * dt;
    f.pitch = clampN(f.pitch + s.ry * FREE_TURN * 0.6 * dt, -0.1, 1.3);
    f.dist = clampN(f.dist * Math.exp(s.ly * FREE_ZOOM * dt), FREE_MIN, FREE_MAX);
  }
  get progress() { return this.f / Math.max(1, this.frames - 1); }
  get ended() { return this.f >= this.frames - 1; }
  restart() { this.f = 0; this.paused = false; }
  // skip by df frames (back or on)
  seek(df) { this.f = Math.max(0, Math.min(this.frames - 1, this.f + df)); }
  // advance by dt real seconds and pose everything
  update(dt) {
    if (!this.paused) this.f = Math.min(this.frames - 1, this.f + dt * this.speed * REPLAY_FPS);
    this.apply();
  }
  apply() {
    const i0 = Math.floor(this.f), i1 = Math.min(this.frames - 1, i0 + 1), k = this.f - i0;
    const d = this.data, s = this.stride, a = i0 * s, b = i1 * s;
    const per = this.per;
    this.objects.forEach((m, j) => {
      const o = j * per;
      if (per === 8) m.visible = d[a + o + 7] > 0.5;
      m.position.set(lerp(d[a + o], d[b + o], k), lerp(d[a + o + 1], d[b + o + 1], k), lerp(d[a + o + 2], d[b + o + 2], k));
      qa.set(d[a + o + 3], d[a + o + 4], d[a + o + 5], d[a + o + 6]);
      qb.set(d[b + o + 3], d[b + o + 4], d[b + o + 5], d[b + o + 6]);
      m.quaternion.copy(qa.slerp(qb, k));
    });
    const c = this.objects.length * per, cam = this.camera;
    const fovNow = this.view === 0 ? lerp(d[a + c + 7], d[b + c + 7], k) : [0, 38, 45, 55][this.view];
    if (Math.abs(cam.fov - fovNow) > 0.01) { cam.fov = fovNow; cam.updateProjectionMatrix(); }
    if (this.view === 0) {
      cam.position.set(lerp(d[a + c], d[b + c], k), lerp(d[a + c + 1], d[b + c + 1], k), lerp(d[a + c + 2], d[b + c + 2], k));
      qa.set(d[a + c + 3], d[a + c + 4], d[a + c + 5], d[a + c + 6]);
      qb.set(d[b + c + 3], d[b + c + 4], d[b + c + 5], d[b + c + 6]);
      cam.quaternion.copy(qa.slerp(qb, k));
      return;
    }
    // TV cameras look at a point between the player (pelvis = object 0) and the ball
    const ball = this.objects[this.meta.ballIndex].position, pel = this.objects[0].position;
    // (mostly the ball - it's what you want to follow - but keeping him in shot)
    const want = new THREE.Vector3(lerp(pel.x, ball.x, 0.6), Math.max(0.8, lerp(pel.y, ball.y, 0.5)), lerp(pel.z, ball.z, 0.6));
    if (this.f < 1) this.tvLook.copy(want); else this.tvLook.lerp(want, 0.15);
    if (this.view === 1) cam.position.set(18, 7, this.tvLook.z + 2);              // high on the right touchline
    else if (this.view === 2) cam.position.set(this.tvLook.x * 0.3, 3.2, this.meta.goalZ - 9); // behind the goal, looking out
    else {
      const f = this.free, l = this.tvLook;
      cam.position.set(l.x + f.dist * Math.cos(f.pitch) * Math.sin(f.yaw), Math.max(0.2, l.y + f.dist * Math.sin(f.pitch)), l.z + f.dist * Math.cos(f.pitch) * Math.cos(f.yaw));
    }
    cam.lookAt(this.tvLook);
  }
}
const lerp = (a, b, k) => a + (b - a) * k;
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const FREE_TURN = 1.8;              // rad/s at full stick
const FREE_ZOOM = 1.2;              // distance x e^(this) per second at full stick
const FREE_MIN = 1.5, FREE_MAX = 25; // m
const FREE_DEAD = 0.25;             // stick: under this (round) the free camera doesn't move
export const VIEW_NAMES = ['your camera', 'TV camera', 'behind the goal', 'free camera'];

// ---------- video export ----------
// Records the canvas while a replay plays through, then downloads the file.
export function videoType() {
  for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'])
    if (window.MediaRecorder?.isTypeSupported?.(t)) return t;
  return null;
}
export function startVideo(canvas) {
  const type = videoType();
  if (!type) return null;
  const stream = canvas.captureStream(60);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start(250);
  return {
    type,
    stop: (name) => new Promise((resolve) => {
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: type.split(';')[0] });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${name}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        resolve(blob);
      };
      rec.stop();
    }),
  };
}

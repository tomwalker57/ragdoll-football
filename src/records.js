// All-time stats and records (user: "a records page for our fastest ever,
// highest ever... autosave replays so you can watch your very best of each
// thing" + "start recording lots of stats: shot accuracy, conversion rates,
// number of shots").
// - Stats live in localStorage (small numbers).
// - Each record keeps ONE replay, in its own IndexedDB database, separate
//   from My Replays: beating the record overwrites it. The records page can
//   copy it into My Replays to keep it for good.

const STATS_KEY = 'ragdollFootball.stats';

// Records that come with a replay. value(g) = the number from a counted goal
// (g: { speed m/s, from m, touch: { part, ballY, feetY, air } }), or null if
// that goal doesn't count for it.
export const RECORDS = [
  { key: 'fastest', name: 'Fastest goal', unit: 'km/h', fmt: (v) => `${Math.round(v)} km/h`, value: (g) => g.speed * 3.6 },
  { key: 'longest', name: 'Longest-range goal', unit: 'm', fmt: (v) => `${v.toFixed(1)} m`, value: (g) => g.from },
  { key: 'header', name: 'Fastest header', unit: 'km/h', fmt: (v) => `${Math.round(v)} km/h`, value: (g) => (g.touch.part === 'head' ? g.speed * 3.6 : null) },
  { key: 'volley', name: 'Fastest volley', unit: 'km/h', fmt: (v) => `${Math.round(v)} km/h`,
    value: (g) => (/^(foot|shin)/.test(g.touch.part) && g.touch.air ? g.speed * 3.6 : null) },
  { key: 'highest', name: 'Highest strike', unit: 'm', fmt: (v) => `${v.toFixed(2)} m up`, value: (g) => (g.touch.ballY > 0.5 ? g.touch.ballY : null) },
  { key: 'leap', name: 'Highest leap', unit: 'm', fmt: (v) => `feet ${v.toFixed(2)} m up`, value: (g) => (g.touch.feetY > 0.15 ? g.touch.feetY : null) },
  // (user: "a record for lowest xG goal") - low: smaller beats it
  { key: 'lowXg', name: 'Lowest-xG goal', low: true, fmt: (v) => `xG ${v.toFixed(2)}`, value: (g) => (g.xg > 0 ? g.xg : null) },
  // in goal (user: "goalkeeper records too including highest xGOT saved"): k = { result, xg (xGOT), speed m/s }
  // from keeper levels / PRACTICE · IN GOAL (a shot you've had before - □ same shot - doesn't count)
  { key: 'kSave', keeper: true, name: 'Best save (xGOT)', how: 'make a save in goal', fmt: (v) => `xGOT ${v.toFixed(2)}`,
    value: (k) => (/SAVED|CAUGHT/.test(k.result) && k.xg > 0 ? k.xg : null) },
  { key: 'kCatch', keeper: true, name: 'Best catch (xGOT)', how: 'catch a shot in goal', fmt: (v) => `xGOT ${v.toFixed(2)}`,
    value: (k) => (k.result === 'CAUGHT!' && k.xg > 0 ? k.xg : null) },
  { key: 'kFast', keeper: true, name: 'Fastest shot saved', how: 'make a save in goal', fmt: (v) => `${Math.round(v)} km/h`,
    value: (k) => (/SAVED|CAUGHT/.test(k.result) && k.xg > 0 ? k.speed * 3.6 : null) },
];

const PER_LEVEL = ['kicks', 'kicksHit', 'shots', 'onTarget', 'saved', 'defended', 'noGoal', 'xg', 'xgShots', 'xgGoals'];
const blank = () => ({
  since: new Date().toISOString(),
  played: 0,        // balls played in (deliveries)
  touched: 0,       // ...that you got a touch on
  touches: 0,       // all touches (free play too)
  kicks: 0,         // kicks struck with the ball in play (a delivery coming, or yours within reach)...
  kicksHit: 0,      // ...that connected: that foot / shin on the ball within KICK_HIT_TIME (user: "how often I actually connected")
  shots: 0,         // touches sending the ball towards goal
  onTarget: 0,      // ...that would have gone in (goal or keeper save)
  goals: 0,
  xg: 0, xgShots: 0, xgGoals: 0,       // expected goals of your shots (main.js chanceXg), how many shots that was, and the goals from them (finishing = xgGoals - xg)
  headers: 0, volleys: 0, others: 0,   // goals by how
  saved: 0,         // keeper saves against you
  streak: 0, bestStreak: 0,            // deliveries scored in a row
  seconds: 0,       // time played (levels + free play), real s
  byDelivery: {},   // name -> { played, touched, goals, kicks, kicksHit, shots, onTarget, saved, defended, noGoal (ruled out by a level's must) }
  records: {},      // key -> { value, date, title, sub }
});

export class Stats {
  constructor() {
    this.s = blank();
    try { this.s = { ...this.s, ...JSON.parse(localStorage.getItem(STATS_KEY) || '{}') }; } catch { /* fresh */ }
    this.dirty = false; this.saveIn = 0;
  }
  save() { try { localStorage.setItem(STATS_KEY, JSON.stringify(this.s)); } catch { /* private mode */ } this.dirty = false; }
  // (writes are batched - called every frame)
  tick(dt, playing) {
    if (playing) { this.s.seconds += dt; this.dirty = true; }
    if (this.dirty && (this.saveIn -= dt) <= 0) { this.saveIn = 2; this.save(); }
  }
  // (user: "stats per level - how many attempts, connected, on target, scored"):
  // these are also counted for the delivery being played (curName, set by main.js)
  bump(field, n = 1) {
    this.s[field] = (this.s[field] ?? 0) + n; this.dirty = true;
    const name = PER_LEVEL.includes(field) ? this.curName?.() : null;
    if (name) { const d = this.delivery(name); d[field] = (d[field] ?? 0) + n; }
  }
  // a delivery you got a touch on (per delivery, for the % by delivery)
  touchedOn(name) { const d = (this.s.byDelivery[name] ??= { played: 0, goals: 0 }); d.touched = (d.touched ?? 0) + 1; this.dirty = true; }
  delivery(name) { return (this.s.byDelivery[name] ??= { played: 0, goals: 0 }); }
  played(name, prevScored) {
    // (a delivery that ended without a goal breaks the streak)
    if (prevScored === false) this.s.streak = 0;
    this.s.played++; this.delivery(name).played++; this.dirty = true;
  }
  goal(name, touch, delivered) {
    const s = this.s;
    s.goals++;
    if (touch?.part === 'head') s.headers++; else if (touch && /^(foot|shin)/.test(touch.part) && touch.air) s.volleys++; else s.others++;
    if (delivered) { this.delivery(name).goals++; s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak); }
    this.dirty = true;
  }
  // which records this goal beats (and sets them)
  // (keeper: a keeper result { result, xg, speed } - only the in-goal records)
  checkRecords(g, title, sub, keeper = false) {
    const broken = [];
    for (const r of RECORDS) {
      if (!!r.keeper !== keeper) continue;
      const v = keeper || g.touch ? r.value(g) : null;
      if (v == null || !(v > 0)) continue;
      const old = this.s.records[r.key];
      if (old && (r.low ? old.value <= v : old.value >= v)) continue;
      this.s.records[r.key] = { value: v, date: new Date().toISOString(), title, sub };
      broken.push({ rec: r, value: v, old: old?.value ?? null });
    }
    if (broken.length) this.save();
    return broken;
  }
  reset() { this.s = blank(); this.save(); }
}

// ---------- record replays (own database, one per record) ----------
let dbP = null;
function db() {
  dbP ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('ragdollFootballRecords', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('records', { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbP;
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function saveRecordReplay(key, meta, data) {
  const d = await db();
  const tx = d.transaction('records', 'readwrite');
  tx.objectStore('records').put({ key, meta, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
  await done(tx);
}
// key -> meta (no frames), for the list
export async function listRecordReplays() {
  const d = await db();
  const all = await req(d.transaction('records').objectStore('records').getAll());
  return Object.fromEntries(all.map((r) => [r.key, r.meta]));
}
export async function loadRecordReplay(key) {
  const d = await db();
  const r = await req(d.transaction('records').objectStore('records').get(key));
  return r ? { meta: r.meta, data: new Float32Array(r.data) } : null;
}

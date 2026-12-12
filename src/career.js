// CAREER (user: "a new mode called career mode, where you make your team and play
// matches... a collection of chances for both the striker and goal keeper... momentum
// which represents how easy it will be for you to win, and dictates how many chances you
// get and how easy they are vs the same for the opposition... play through a league season.
// We'll build it up and iterate").
// This file is the bookkeeping only (no physics): teams, fixtures, the table, a match's
// momentum and what the next chance is. main.js plays the chances: yours are the goalmouth
// scramble (one ball played out, or crosses coming back in until the time's up), theirs are
// keeper-level shots / crosses at you (keepersandbox.js).

const KEY = 'ragdollFootball.career';

// made-up clubs (original game: no real clubs or branding)
export const CLUB_NAMES = ['Northgate Town', 'Harbour City', 'Riverside Rovers', 'Kingsford United', 'Elmbridge Athletic', 'Castleton Wanderers',
  'Port Ashby', 'Millbrook', 'Westvale Albion', 'Ironbridge Rangers', 'Southmoor City', 'Brackenfield', 'Oakhurst Villa', 'Redcliffe Town',
  'Stonebay United', 'Ashworth Park', 'Fernley Rovers', 'Highmoor Athletic', 'Thornbury', 'Marston Forest'];
export const KITS = [
  { name: 'Sky blue', shirt: 0x6fb8ff, shorts: 0xffffff, socks: 0x6fb8ff, trim: 0x1d3c78 },
  { name: 'Green and white', shirt: 0x1f9a4a, shorts: 0xffffff, socks: 0x1f9a4a, trim: 0xffffff },
  { name: 'Yellow', shirt: 0xf5d21f, shorts: 0x1d1d1d, socks: 0xf5d21f, trim: 0x1d1d1d },
  { name: 'Black and white', shirt: 0xf2f2f2, shorts: 0x1d1d1d, socks: 0x1d1d1d, trim: 0x1d1d1d },
  { name: 'Purple', shirt: 0x6a3bb5, shorts: 0xffffff, socks: 0x6a3bb5, trim: 0xffd23a },
  { name: 'Orange', shirt: 0xff7a1a, shorts: 0x1d1d1d, socks: 0xff7a1a, trim: 0x1d1d1d },
  { name: 'Navy', shirt: 0x1d2f6b, shorts: 0xffffff, socks: 0x1d2f6b, trim: 0xffffff },
  { name: 'Claret and blue', shirt: 0x7a1f3d, shorts: 0xffffff, socks: 0x6fb8ff, trim: 0x6fb8ff },
];
export const LEAGUE_SIZE = 8;   // you + 7, home and away = 14 matchdays

// ---- saves ----
export function loadCareer() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
export function saveCareer(c) { try { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); } catch { /* private mode */ } }

// ---- a new career / season ----
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function newCareer(name, kit, seed = (Math.random() * 1e9) >>> 0) {
  const r = rng(seed);
  const others = CLUB_NAMES.filter((n) => n !== name).sort(() => r() - 0.5).slice(0, LEAGUE_SIZE - 1);
  // strength 0..1 (how hard they are): spread from a soft side to a top one
  const teams = [{ name, kit, str: 0.5, you: true }, ...others.map((n, i) => ({ name: n, kit: Math.floor(r() * KITS.length), str: +(0.12 + (0.8 * i) / (LEAGUE_SIZE - 2) + (r() - 0.5) * 0.08).toFixed(2) }))];
  const c = { v: 1, seed, season: 1, teams, history: [] };
  newSeason(c, r);
  return c;
}
export function newSeason(c, r = rng(c.seed + c.season * 7919)) {
  // (each season the others move about a little)
  for (const t of c.teams) if (!t.you) t.str = +Math.max(0.05, Math.min(0.95, t.str + (r() - 0.5) * 0.15)).toFixed(2);
  c.fixtures = fixtures(c.teams.length, r);
  c.round = 0;
  c.table = c.teams.map(() => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 }));
  c.results = [];   // per round: [{ h, a, hg, ag }]
}
// double round robin (circle method), home and away swapped in the second half
function fixtures(n, r) {
  const ids = [...Array(n).keys()].sort(() => r() - 0.5), rounds = [];
  for (let k = 0; k < n - 1; k++) {
    const round = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i], b = ids[n - 1 - i];
      round.push((k + i) % 2 ? [a, b] : [b, a]);
    }
    rounds.push(round);
    ids.splice(1, 0, ids.pop());
  }
  return [...rounds, ...rounds.map((rd) => rd.map(([h, a]) => [a, h]))];
}
// this round's match for you: { h, a, home (you're at home), opp }
export function yourFixture(c) {
  const rd = c.fixtures[c.round];
  if (!rd) return null;
  const [h, a] = rd.find(([x, y]) => x === 0 || y === 0);
  return { h, a, home: h === 0, opp: h === 0 ? a : h };
}
// the table, sorted: [{ i, team, p, w, d, l, gf, ga, gd, pts }]
export function standings(c) {
  return c.table.map((t, i) => ({ i, team: c.teams[i], ...t, gd: t.gf - t.ga, pts: t.w * 3 + t.d }))
    .sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.team.name.localeCompare(y.team.name));
}
// the round's result: yours, and the others simulated from their strengths
export function finishRound(c, yourGoals, theirGoals) {
  const r = rng(c.seed + c.season * 104729 + c.round * 31);
  const res = [];
  for (const [h, a] of c.fixtures[c.round]) {
    let hg, ag;
    if (h === 0 || a === 0) { hg = h === 0 ? yourGoals : theirGoals; ag = h === 0 ? theirGoals : yourGoals; }
    else { hg = goalsFor(c.teams[h].str, c.teams[a].str, true, r); ag = goalsFor(c.teams[a].str, c.teams[h].str, false, r); }
    res.push({ h, a, hg, ag });
    const H = c.table[h], A = c.table[a];
    H.p++; A.p++; H.gf += hg; H.ga += ag; A.gf += ag; A.ga += hg;
    if (hg > ag) { H.w++; A.l++; } else if (hg < ag) { A.w++; H.l++; } else { H.d++; A.d++; }
  }
  c.results.push(res);
  c.round++;
  if (c.round >= c.fixtures.length) {
    const pos = standings(c).findIndex((s) => s.team.you) + 1;
    c.history.push({ season: c.season, pos, of: c.teams.length, pts: standings(c).find((s) => s.team.you).pts });
  }
  return res;
}
// (a Poisson draw round 1.35 goals, more for the stronger side, a bit more at home)
function goalsFor(str, vs, home, r) {
  const mean = Math.max(0.25, 1.35 + (str - vs) * 1.6 + (home ? 0.2 : 0));
  let k = 0, p = Math.exp(-mean), s = p; const u = r();
  while (u > s && k < 8) { k++; p *= mean / k; s += p; }
  return k;
}
export const seasonOver = (c) => c.round >= c.fixtures.length;

// ---- a match ----
// momentum m: -1 (all them) .. +1 (all you). It starts from how strong they are (and home
// advantage), each chance pulls it back a little towards that start (M_DECAY), and what
// happens pushes it: goals, misses, saves, catches (applyOutcome).
export const M = {
  start: 0.6,         // × (0.5 − their strength): a weak side = you start on top
  home: 0.08,
  decay: 0.85,        // each chance, the push left over
  goal: 0.28, conceded: 0.28, miss: 0.06,
  save: 0.05, saveXg: 0.2, catch: 0.1, catchXg: 0.25,
};
// minutes between chances, ÷ the match's tempo (user: 5-3, 4-3, 7-6 were "unrealistic
// scorelines... should have some lower xg lower scoring games"): was [4, 13] every match
const GAP = [6, 15];
const TEMPO = [0.7, 1.15];     // a cagey match .. an open one (fewer / more chances)
const OPEN = [-0.06, 0.04];    // and their chances' xGOT nudged by it
// a goal's quality (user: "better goals increase your momentum... a bicycle kick gives you a
// much higher chance of winning the game overall"): q = { xg, acro, header, volley, kmh }
export const STYLE = { lowXg: 0.25, acro: 0.3, aerial: 0.08, fast: 0.08, fastKmh: 90, max: 0.6, keep: 0.4 };
export function goalStyle(q) {
  if (!q) return 0;
  let s = STYLE.lowXg * (1 - Math.min(1, q.xg ?? 0.5));
  if (q.acro) s += STYLE.acro;
  if (q.header || q.volley) s += STYLE.aerial;
  if ((q.kmh ?? 0) >= STYLE.fastKmh) s += STYLE.fast;
  return Math.min(STYLE.max, s);
}
export function newMatch(c) {
  const f = yourFixture(c), opp = c.teams[f.opp];
  const base = Math.max(-0.7, Math.min(0.7, M.start * (0.5 - opp.str) + (f.home ? M.home : -M.home)));
  const r = rng(c.seed + c.season * 7 + c.round * 1009);
  const tempo = TEMPO[0] + (TEMPO[1] - TEMPO[0]) * r();
  const open = OPEN[0] + (OPEN[1] - OPEN[0]) * (tempo - TEMPO[0]) / (TEMPO[1] - TEMPO[0]);
  const m = { ...f, us: 0, them: 0, minute: 0, half: 1, base, mom: base, r, tempo, open, log: [], next: null, over: false, ht: false, ft: false };
  m.next = planChance(m, c, 2 + Math.floor(r() * 5));
  return m;
}
// how hard YOUR chances are, 0 easy .. 2 hard (the opposition keeper and defenders)
export function attackDiff(m, opp, k = 0) {
  const x = opp.str - m.mom * 0.5 - k;
  return x < 0.3 ? 0 : x < 0.65 ? 1 : 2;
}
// THEIR chance: the xGOT band of the shot at you
export function defendBand(m, opp, k = 0) {
  const mid = Math.max(0.08, Math.min(0.72, 0.15 + 0.3 * opp.str - 0.22 * m.mom + (m.open ?? 0) + k));
  return [Math.max(0.03, mid - 0.08), Math.min(0.9, mid + 0.08)];
}
// the next chance at `minute` (null minute = pick one): { minute, side 'us' | 'them', kind, ... }
// - yours: 'ball' (one ball, played out till it's dead), 'scramble' (they keep coming back in
//   until the time's up: TIME s), 'counter' (after a catch: one easier ball)
// - theirs: 'shot' / 'cross' (headed / volleyed), 'rebound' (parried into danger: another go, close in)
// End of each half: a long scramble one way or the other (the "last-minute" chance).
export function planChance(m, c, minute = null, forced = null) {
  const r = m.r, opp = c.teams[m.opp];
  if (minute == null) minute = m.minute + Math.round((GAP[0] + r() * (GAP[1] - GAP[0])) / (m.tempo ?? 1));
  const end = m.half === 1 ? 45 : 90;
  let late = false;
  if (minute >= end - 1) {
    if (m.lateDone?.[m.half]) return { event: m.half === 1 ? 'half' : 'full', minute: end };
    minute = end; late = true; (m.lateDone ??= {})[m.half] = true;
  }
  // (never all one way: even on top they get some, and you always get a few)
  const pUs = Math.max(0.25, Math.min(0.75, 0.5 + 0.3 * m.mom));
  const side = forced?.side ?? (r() < pUs ? 'us' : 'them');
  if (side === 'us') {
    // (user: "my striker's chances are all goalmouth scramble type... would be nice to have
    // some proper headers and longer shots more like the levels"): mostly one level-style ball
    // (main.js: a level / practice delivery), now and then a short scramble, always late on
    const kind = forced?.kind ?? (late ? 'scramble' : r() < 0.12 ? 'scramble' : 'ball');
    const easier = kind === 'counter' ? 1 : 0;
    return { minute, side, kind, late, diff: attackDiff(m, opp, easier * 0.35), time: kind === 'scramble' ? (late ? 20 : 10) : 0, seed: Math.floor(r() * 1e9) };
  }
  const kind = forced?.kind ?? (r() < 0.45 ? 'cross' : 'shot');
  const k = kind === 'rebound' ? 0.15 : late ? 0.05 : 0;
  return { minute, side, kind, late, band: defendBand(m, opp, k), shots: late && kind !== 'rebound' ? 2 : 1, cross: r() < 0.5 ? 'Header' : 'Volley' };
}
// what happened -> the score, momentum, and the next chance (or half / full time)
// o: { side: 'us', goals } | { side: 'them', result: 'GOAL' | 'CAUGHT!' | 'SAVED!' | 'Wide' | ..., xg, safe }
export function applyOutcome(m, c, o) {
  const ch = m.next;
  m.mom = m.base + (m.mom - m.base) * M.decay;
  let follow = null;
  if (o.side === 'us') {
    m.us += o.goals;
    m.mom += o.goals ? M.goal * o.goals : -M.miss;
    // a better goal = a bigger swing, and some of it lasts the whole match (the base moves)
    const style = o.goals ? goalStyle(o.quality) : 0;
    m.mom += style; m.base = Math.min(0.9, m.base + STYLE.keep * style);
    m.lastStyle = style;
    const what = o.quality ? [o.quality.acro && 'acrobatic', o.quality.header ? 'header' : o.quality.volley ? 'volley' : null].filter(Boolean).join(' ') : '';
    m.log.push({ minute: ch.minute, text: o.goals ? `GOAL - ${style >= 0.3 ? 'a wonder goal' : what ? `a ${what}` : ch.kind === 'counter' ? 'on the counter' : 'you finished it'}${o.quality?.xg != null ? ` (xG ${o.quality.xg.toFixed(2)})` : ''}` : ch.kind === 'scramble' ? 'chances came and went' : 'chance gone', good: o.goals > 0 });
  } else {
    const xg = o.xg ?? 0;
    if (o.result === 'GOAL') { m.them++; m.mom -= M.conceded; m.log.push({ minute: ch.minute, text: `conceded${o.reboundGoal ? ' - the rebound' : ''}${xg ? ` (xGOT ${xg.toFixed(2)})` : ''}`, bad: true }); }
    else if (o.result === 'CAUGHT!') {
      m.mom += M.catch + M.catchXg * xg;
      m.log.push({ minute: ch.minute, text: 'caught it - straight out on the counter', good: true });
      follow = { side: 'us', kind: 'counter' };
    } else if (o.result === 'SAVED!' && o.safe === false) {
      m.mom += M.save * 0.5;
      m.log.push({ minute: ch.minute, text: 'parried - but it\'s still in front of goal' });
      follow = { side: 'them', kind: 'rebound' };
    } else if (o.result === 'SAVED!') { m.mom += M.save + M.saveXg * xg; m.log.push({ minute: ch.minute, text: `saved${xg ? ` (xGOT ${xg.toFixed(2)})` : ''}`, good: true }); }
    else m.log.push({ minute: ch.minute, text: o.result === 'Wide' || o.result === 'Missed' ? 'they missed the target' : 'kept out' });
    // (a rebound already played out live in the box - main.js - no extra one)
    if (follow?.kind === 'rebound' && o.reboundDone) follow = null;
    // (late on: a second shot before the whistle, unless that was already the follow-up)
    if (!follow && o.result !== 'GOAL' && ch.shots > 1) follow = { side: 'them', kind: ch.kind, shots: ch.shots - 1 };
  }
  m.mom = Math.max(-1, Math.min(1, m.mom));
  m.minute = ch.minute;
  if (follow) {
    const nx = planChance({ ...m, lateDone: {} }, c, Math.min(ch.minute + 1, m.half === 1 ? 45 : 90), follow);
    if (follow.shots) nx.shots = follow.shots;
    nx.late = ch.late; nx.follow = true;   // (played straight away, no card in between)
    m.next = nx;
  } else m.next = planChance(m, c);
  return m.next;
}
// after the half-time / full-time card
export function secondHalf(m, c) {
  m.half = 2; m.minute = 45; m.ht = true;
  m.next = planChance(m, c, 46 + Math.floor(m.r() * 6));
}

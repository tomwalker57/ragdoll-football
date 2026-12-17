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
  { name: 'Claret and blue', shirt: 0x7a1f3d, sleeves: 0x6fb8ff, shorts: 0xffffff, socks: 0x6fb8ff, trim: 0x6fb8ff },
  { name: 'Red, white sleeves', shirt: 0xd71920, sleeves: 0xf2f2f2, shorts: 0xf2f2f2, socks: 0xd71920, trim: 0xf2f2f2 },
  { name: 'Black and white stripes', shirt: 0x1d1d1d, pattern: 'stripes', pattern2: 0xf2f2f2, shorts: 0x1d1d1d, socks: 0x1d1d1d, trim: 0xf2f2f2 },
  { name: 'Blue and white hoops', shirt: 0x1f4fb4, pattern: 'hoops', pattern2: 0xf2f2f2, shorts: 0xf2f2f2, socks: 0xf2f2f2, trim: 0xf2f2f2 },
  { name: 'Red and white halves', shirt: 0xd71920, pattern: 'halves', pattern2: 0xf2f2f2, shorts: 0xf2f2f2, socks: 0xd71920, trim: 0xf2f2f2 },
  { name: 'Blue, white sleeves', shirt: 0x1f4fb4, sleeves: 0xf2f2f2, shorts: 0xf2f2f2, socks: 0x1f4fb4, trim: 0xf2f2f2 },
];
// (user: "bump up to a league of 20 now with all the premier league teams"): you + 19 of the 20
// below (the lowest-rated misses out - you've taken his place), home and away = 38 matchdays
export const LEAGUE_SIZE = 20;

// the opposition (user: "fake names of the real English teams... London Red for Arsenal... make
// their kits colours that and their ability match"): place-style nicknames and kit colours only
// - no crests, sponsors or real players. str 0..1 = how good; away = their change kit (a clash)
// (sleeves: a second colour - user: "claret and blue Villa or West Ham would feel better")
const K = (shirt, shorts, socks, trim, sleeves = shirt, pattern = 'plain', pattern2 = undefined) => ({ shirt, shorts, socks, trim, sleeves, pattern, pattern2 });
// (the 2025-26 top flight; str = how good they really are - user: "an inbuilt quality so you know
// certain teams will be a harder game... more likely to challenge you for the league title")
export const CLUBS = [
  { name: 'Merseyside Red', str: 0.93, kit: K(0xc8102e, 0xc8102e, 0xc8102e, 0xf6eb61), away: K(0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 0xc8102e) },
  { name: 'London Red', str: 0.93, kit: K(0xdb0007, 0xffffff, 0xffffff, 0xffffff, 0xffffff), away: K(0xf5d21f, 0x1d2f6b, 0xf5d21f, 0x1d2f6b) },
  { name: 'Manchester Blue', str: 0.91, kit: K(0x6cabdd, 0xffffff, 0x6cabdd, 0x1c2c5b), away: K(0x1c2c5b, 0x1c2c5b, 0x1c2c5b, 0x6cabdd) },
  { name: 'London Blue', str: 0.86, kit: K(0x034694, 0x034694, 0xffffff, 0xffffff), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x034694) },
  { name: 'Tyneside Stripes', str: 0.8, kit: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0xf2f2f2, 0x1d1d1d, 'stripes', 0xf2f2f2), away: K(0x6fb8ff, 0xffffff, 0x6fb8ff, 0x1d1d1d) },
  { name: 'Birmingham Claret and Blue', str: 0.78, kit: K(0x670e36, 0xffffff, 0x95bfe5, 0x95bfe5, 0x95bfe5), away: K(0xf2f2f2, 0x670e36, 0xf2f2f2, 0x670e36) },
  { name: 'Manchester Red', str: 0.74, kit: K(0xda291c, 0xffffff, 0x1d1d1d, 0x1d1d1d), away: K(0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 0xda291c) },
  { name: 'North London Whites', str: 0.73, kit: K(0xf2f2f2, 0x132257, 0xf2f2f2, 0x132257), away: K(0x132257, 0x132257, 0x132257, 0xf2f2f2) },
  { name: 'South Coast Seagulls', str: 0.7, kit: K(0x0057b8, 0xffffff, 0xffffff, 0xffffff), away: K(0xf5d21f, 0x1d2f6b, 0xf5d21f, 0x1d2f6b) },
  { name: 'Nottingham Red', str: 0.68, kit: K(0xdd0000, 0xffffff, 0xdd0000, 0xffffff), away: K(0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 0xdd0000) },
  { name: 'South Coast Cherries', str: 0.66, kit: K(0xda291c, 0x1d1d1d, 0x1d1d1d, 0x1d1d1d), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xda291c) },
  { name: 'South London Eagles', str: 0.66, kit: K(0x1b458f, 0x1b458f, 0x1b458f, 0xc4122e), away: K(0xf2f2f2, 0xc4122e, 0xf2f2f2, 0x1b458f) },
  { name: 'West London Bees', str: 0.62, kit: K(0xe30613, 0x1d1d1d, 0x1d1d1d, 0xffffff, 0xe30613, 'stripes', 0xf2f2f2), away: K(0x1d2f6b, 0x1d2f6b, 0x1d2f6b, 0xffffff) },
  { name: 'West London Whites', str: 0.6, kit: K(0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 0xcc0000), away: K(0xcc0000, 0x1d1d1d, 0xcc0000, 0xf2f2f2) },
  { name: 'Merseyside Blue', str: 0.57, kit: K(0x003399, 0xffffff, 0xffffff, 0xffffff), away: K(0xf5d21f, 0x003399, 0xf5d21f, 0x003399) },
  { name: 'East London Claret', str: 0.56, kit: K(0x7a263a, 0xffffff, 0xffffff, 0x1bb1e7, 0x1bb1e7), away: K(0xf2f2f2, 0x1bb1e7, 0xf2f2f2, 0x7a263a) },
  { name: 'Wolverhampton Gold', str: 0.5, kit: K(0xfdb913, 0x231f20, 0xfdb913, 0x231f20), away: K(0x231f20, 0x231f20, 0x231f20, 0xfdb913) },
  { name: 'Yorkshire Whites', str: 0.48, kit: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x1d428a), away: K(0x1d428a, 0x1d428a, 0x1d428a, 0xffcd00) },
  { name: 'Wearside Stripes', str: 0.45, kit: K(0xeb172b, 0x1d1d1d, 0x1d1d1d, 0xf2f2f2, 0xeb172b, 'stripes', 0xf2f2f2), away: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0xeb172b) },
  { name: 'Lancashire Claret', str: 0.4, kit: K(0x6c1d45, 0xffffff, 0x6c1d45, 0x99d6ea, 0x99d6ea), away: K(0x99d6ea, 0x6c1d45, 0x99d6ea, 0x6c1d45) },
];
// ---- the European cup (user: "a european trophy for the second season where you can play Munich Red and
// Madrid White etc if you finish in the top four"): 15 of the continent's best as place-style nicknames +
// kit colours (same rule as the English clubs), a 16-club knockout - one match a round, played between
// league matchdays (EURO_AT), level after 90 = penalties (simulated, the better side a bit likelier)
export const EURO_CLUBS = [
  { name: 'Madrid White', str: 0.95, kit: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xd4af37), away: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0xd4af37) },
  { name: 'Munich Red', str: 0.94, kit: K(0xdc052d, 0xdc052d, 0xdc052d, 0xf2f2f2), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xdc052d) },
  { name: 'Paris Blue', str: 0.92, kit: K(0x004170, 0x004170, 0x004170, 0xda291c, 0x004170, 'sash', 0xda291c), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x004170) },
  { name: 'Catalan Blue and Claret', str: 0.92, kit: K(0x004d98, 0x004d98, 0x004d98, 0xedbb00, 0x004d98, 'stripes', 0xa50044), away: K(0xf5d21f, 0xf5d21f, 0xf5d21f, 0xa50044) },
  { name: 'Milan Blue and Black', str: 0.87, kit: K(0x0068a8, 0x1d1d1d, 0x1d1d1d, 0xf2f2f2, 0x0068a8, 'stripes', 0x1d1d1d), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x0068a8) },
  { name: 'Madrid Red and White', str: 0.85, kit: K(0xcb3524, 0x272e61, 0x272e61, 0xf2f2f2, 0xcb3524, 'stripes', 0xf2f2f2), away: K(0x272e61, 0x272e61, 0x272e61, 0xcb3524) },
  { name: 'Dortmund Yellow', str: 0.84, kit: K(0xfde100, 0x1d1d1d, 0xfde100, 0x1d1d1d), away: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0xfde100) },
  { name: 'Turin Stripes', str: 0.83, kit: K(0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 0x1d1d1d, 0xf2f2f2, 'stripes', 0x1d1d1d), away: K(0xf5d21f, 0x1d2f6b, 0xf5d21f, 0x1d2f6b) },
  { name: 'Milan Red and Black', str: 0.82, kit: K(0xfb090b, 0xf2f2f2, 0x1d1d1d, 0x1d1d1d, 0xfb090b, 'stripes', 0x1d1d1d), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xfb090b) },
  { name: 'Lisbon Red', str: 0.8, kit: K(0xe20e17, 0xf2f2f2, 0xe20e17, 0xf2f2f2), away: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0xe20e17) },
  { name: 'Leverkusen Red', str: 0.8, kit: K(0xe32221, 0x1d1d1d, 0xe32221, 0x1d1d1d), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xe32221) },
  { name: 'Naples Sky Blue', str: 0.8, kit: K(0x12a0d7, 0xf2f2f2, 0x12a0d7, 0xf2f2f2), away: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x12a0d7) },
  { name: 'Amsterdam Red and White', str: 0.76, kit: K(0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0xd2122e, 0xf2f2f2, 'halves', 0xd2122e), away: K(0x1d2f6b, 0x1d2f6b, 0x1d2f6b, 0xf2f2f2) },
  { name: 'Porto Blue and White', str: 0.76, kit: K(0x003b8f, 0x003b8f, 0x003b8f, 0xf2f2f2, 0x003b8f, 'stripes', 0xf2f2f2), away: K(0xf5a800, 0xf5a800, 0xf5a800, 0x003b8f) },
  { name: 'Glasgow Hoops', str: 0.7, kit: K(0x018749, 0xf2f2f2, 0xf2f2f2, 0xf2f2f2, 0x018749, 'hoops', 0xf2f2f2), away: K(0x1d1d1d, 0x1d1d1d, 0x1d1d1d, 0x018749) },
];
export const EURO_AT = [9, 18, 27, 34];   // league matchdays played before each round (round of 16, quarters, semis, final)
export const EURO_ROUNDS = ['round of 16', 'quarter-final', 'semi-final', 'final'];
export const EURO_PRIZE = [4, 6, 10, 20];   // £m for winning each round
export const leagueCount = (c) => c.teams.filter((t) => !t.euro).length;
// everyone but the lowest-rated (you're in his place), strongest first
function pickClubs(r, avoid = '') {
  return CLUBS.filter((c) => c.name !== avoid).slice(0, LEAGUE_SIZE - 1);
}
const clubTeam = (c) => ({ name: c.name, colours: c.kit, away: c.away, str: c.str, base: c.str });
// two colours look alike (your kit vs theirs: then they wear their change kit)
// (user: "kit clashes need to be fixed"): the shirt alone (and a plain RGB distance under 110) let close
// shades, sleeves, stripes and shorts through. Now every colour you see on a kit counts by how much of it
// there is (the shirt's base and its pattern colour, the sleeves, shorts, socks), compared pairwise with a
// perceptual distance (redmean); kitClashScore 0 = nothing alike .. 1 = the same kit
const PATTERN_SHARE = { plain: 0, stripes: 0.5, hoops: 0.5, halves: 0.5, sash: 0.2, pinstripes: 0.12 };
const rgbOf = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
function colourDist(a, b) {
  const x = rgbOf(a), y = rgbOf(b), r = (x[0] + y[0]) / 2, dr = x[0] - y[0], dg = x[1] - y[1], db = x[2] - y[2];
  return Math.sqrt((2 + r / 256) * dr * dr + 4 * dg * dg + (2 + (255 - r) / 256) * db * db);
}
function kitColours(k) {
  const p = PATTERN_SHARE[k.pattern ?? 'plain'] ?? 0, sl = k.sleeves ?? k.shirt;
  const top = [[k.shirt, 0.75 * (1 - p)], [k.pattern2 ?? k.shirt, 0.75 * p], [sl, 0.25]];
  return { top, shorts: k.shorts ?? 0xffffff, socks: k.socks ?? k.shirt };
}
const SAME = 260;   // redmean distance under which two colours read as alike (fades to 0 there)
const alike = (a, b) => Math.max(0, 1 - colourDist(a, b) / SAME);
export function kitClashScore(a, b) {
  const A = kitColours(a), B = kitColours(b);
  let top = 0;
  for (const [ca, wa] of A.top) for (const [cb, wb] of B.top) top += wa * wb * alike(ca, cb);
  // (the shirts' own colours share - so a white shirt v a white-sleeved one still counts, but much less)
  return 0.75 * top / Math.max(1e-6, A.top.reduce((s, [, w]) => s + w * w, 0) ** 0.5 * B.top.reduce((s, [, w]) => s + w * w, 0) ** 0.5)
    + 0.18 * alike(A.shorts, B.shorts) + 0.07 * alike(A.socks, B.socks);
}
export const CLASH_AT = 0.32;   // (red v claret, red v orange with the same shorts count as a clash)
export function kitClash(a, b) { return kitClashScore(a, b) > CLASH_AT; }
// third kits for when their home and change kits both clash with yours
export const THIRD_KITS = [
  { shirt: 0xf2f2f2, shorts: 0xf2f2f2, socks: 0xf2f2f2, trim: 0x1d1d1d },
  { shirt: 0x1d1d1d, shorts: 0x1d1d1d, socks: 0x1d1d1d, trim: 0xf5d21f },
  { shirt: 0xf5d21f, shorts: 0x1d2f6b, socks: 0xf5d21f, trim: 0x1d2f6b },
  { shirt: 0x7a2fb5, shorts: 0x7a2fb5, socks: 0x7a2fb5, trim: 0xf2f2f2 },
  { shirt: 0x14b8a6, shorts: 0x1d1d1d, socks: 0x14b8a6, trim: 0x1d1d1d },
];
// the kit a side wears against yours: home, else the change kit, else whichever clashes least
export function pickKit(home, away, mine) {
  if (!kitClash(home, mine)) return home;
  if (away && !kitClash(away, mine)) return away;
  let best = away ?? home, bs = kitClashScore(best, mine);
  for (const k of THIRD_KITS) { const s = kitClashScore(k, mine); if (s < bs) { bs = s; best = k; } }
  return best;
}

// ---- saves ----
export function loadCareer() {
  let c = null;
  try { c = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
  // (older saves: an 8-club league of made-up / picked clubs - the season you're in is finished as
  // it is (renamed to nickname clubs), the full 20-club league comes in with the next one)
  if (c && c.v === 1) {
    const order = c.teams.map((t, i) => [t, i]).filter(([t]) => !t.you).sort((a, b) => b[0].str - a[0].str);
    const clubs = CLUBS.slice(0, 2).concat(CLUBS.slice(8, 11), CLUBS.slice(16, 18));
    order.forEach(([, i], k) => { c.teams[i] = clubTeam(clubs[k] ?? CLUBS[k]); });
    c.v = 2;
  }
  if (c && c.v === 2) { c.v = 3; c.money ??= START_MONEY; c.up ??= newUpgrades(); }
  if (c) { c.money ??= START_MONEY; fixUpgrades(c); }
  // (the clubs' colours as they are now - older saves have no sleeves)
  if (c) for (const t of c.teams) { const k = !t.you && [...CLUBS, ...EURO_CLUBS].find((x) => x.name === t.name); if (k) { t.colours = k.kit; t.away = k.away; } }
  return c;
}
export function saveCareer(c) { try { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); } catch { /* private mode */ } }

// ---- a new career / season ----
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function newCareer(name, kit, seed = (Math.random() * 1e9) >>> 0) {
  const r = rng(seed);
  const teams = [{ name, kit, str: YOU_STR, you: true }, ...pickClubs(r, name).map(clubTeam)];
  const c = { v: 3, seed, season: 1, teams, history: [], money: START_MONEY, up: newUpgrades(), fans: FANS.start };
  newSeason(c, r);
  return c;
}
export function newSeason(c, r = rng(c.seed + c.season * 7919)) {
  c.teams = c.teams.filter((t) => !t.euro);   // (last season's European opponents leave)
  // (an old 8-club league grows to the full 20 at the start of a season)
  if (c.teams.length < LEAGUE_SIZE) {
    const you = c.teams.find((t) => t.you);
    c.teams = [you, ...pickClubs(r, you.name).map(clubTeam)];
  }
  const me = c.teams.find((t) => t.you);
  me.str = teamStr(c);
  // (each season the others move about a little)
  // (a little form either side of how good they really are - the giants stay giants)
  for (const t of c.teams) if (!t.you) t.str = +Math.max(0.05, Math.min(0.97, (t.base ?? t.str) + (r() - 0.5) * 0.1)).toFixed(2);
  c.fixtures = fixtures(c.teams.length, r);
  c.round = 0;
  // Europe: a top-four finish last season (the clubs go on after the league, never in the table / fixtures)
  const last = c.history.at(-1);
  c.euro = null;
  if (last && last.pos <= 4) {
    const first = c.teams.length;
    for (const k of EURO_CLUBS) c.teams.push({ ...clubTeam(k), euro: true, str: +Math.max(0.05, Math.min(0.97, k.str + (r() - 0.5) * 0.06)).toFixed(2) });
    c.euro = { round: 0, alive: [...Array(EURO_CLUBS.length).keys()].map((i) => first + i), opp: null, out: false, won: false, log: [] };
  }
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
export const euroDue = (c) => !!(c.euro && !c.euro.out && !c.euro.won && c.euro.round < EURO_AT.length && c.round >= EURO_AT[c.euro.round]);
export function yourFixture(c) {
  if (euroDue(c)) {
    const e = c.euro;
    if (e.opp == null) { const r = rng(c.seed + c.season * 313 + e.round * 17); e.opp = e.alive[Math.floor(r() * e.alive.length)]; }
    const fin = e.round === EURO_AT.length - 1;
    return { euro: true, stage: e.round, neutral: fin, home: !fin && e.round % 2 === 0, opp: e.opp, h: 0, a: e.opp };
  }
  const rd = c.fixtures[c.round];
  if (!rd) return null;
  const [h, a] = rd.find(([x, y]) => x === 0 || y === 0);
  return { h, a, home: h === 0, opp: h === 0 ? a : h };
}
// the table, sorted: [{ i, team, p, w, d, l, gf, ga, gd, pts }]
export function standings(c) {
  return c.table.map((t, i) => ({ i, team: c.teams[i], ...t, gd: t.gf - t.ga, pts: t.w * 3 + t.d })).filter((s) => !s.team.euro)
    .sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.team.name.localeCompare(y.team.name));
}
// the round's result: yours, and the others simulated from their strengths
export function finishRound(c, yourGoals, theirGoals, pensWon) {
  if (euroDue(c)) return finishEuro(c, yourGoals, theirGoals, pensWon);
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
    c.history.push({ season: c.season, pos, of: leagueCount(c), pts: standings(c).find((s) => s.team.you).pts, euro: c.euro ? (c.euro.won ? 'won' : EURO_ROUNDS[c.euro.round]) : null });
  }
  return res;
}
// a European tie: yours (level = penalties, the better side a little likelier), the rest simulated
// -> { won, pens, prize }
function finishEuro(c, us, them, pensWon) {
  const e = c.euro, r = rng(c.seed + c.season * 7717 + e.round * 101), opp = e.opp ?? yourFixture(c).opp, stage = e.round;
  let won = us > them, pens = null;
  // (level: the shootout you played - main.js - or, if there wasn't one, a simulated one)
  if (us === them) { won = pensWon ?? r() < 0.5 + 0.35 * (teamStr(c) - c.teams[opp].str); pens = won ? 'won on penalties' : 'lost on penalties'; }
  e.log.push({ stage, opp, us, them, pens });
  e.alive = e.alive.filter((i) => i !== opp);
  // the other ties (pairs of the rest)
  const rest = [...e.alive].sort(() => r() - 0.5), next = [];
  for (let i = 0; i + 1 < rest.length; i += 2) {
    const a = rest[i], b = rest[i + 1], A = c.teams[a].str, B = c.teams[b].str;
    const ga = goalsFor(A, B, false, r), gb = goalsFor(B, A, false, r);
    next.push(ga > gb || (ga === gb && r() < 0.5 + 0.35 * (A - B)) ? a : b);
  }
  if (rest.length % 2) next.push(rest.at(-1));
  e.alive = next; e.opp = null;
  const prize = won ? EURO_PRIZE[stage] : 0;
  if (!won) e.out = true;
  else if (stage === EURO_AT.length - 1) e.won = true;
  else e.round++;
  if (won && stage === EURO_AT.length - 1) e.round = EURO_AT.length;
  return { euro: true, won, pens, prize, stage };
}
// (a Poisson draw round 1.35 goals, more for the stronger side, a bit more at home)
function goalsFor(str, vs, home, r) {
  // (×2.2, was 1.6: the big clubs win more of their games and fight it out at the top)
  const mean = Math.max(0.25, 1.35 + (str - vs) * 2.2 + (home ? 0.2 : 0));
  let k = 0, p = Math.exp(-mean), s = p; const u = r();
  while (u > s && k < 8) { k++; p *= mean / k; s += p; }
  return k;
}
export const seasonOver = (c) => c.round >= c.fixtures.length;

// ---- a match ----
// momentum m: -1 (all them) .. +1 (all you). It starts from how strong they are (and home
// advantage), each chance pulls it back a little towards that start (M_DECAY), and what
// happens pushes it: goals, misses, saves, catches (applyOutcome).
// (flattened, user: "went 5 nil down because I just kept conceding and couldn't get out the
// cycle... flatten it a little": was decay 0.85, goal / conceded 0.28, slope 0.3, and a side
// that's ahead now eases off - `chase`)
// (flattened again, user 2026-12-17: "momentum is still maybe too strong because I always lose
// and then when I do win I win 5-0": was start 1.6 (±0.9), decay 0.72, goal 0.2 / conceded 0.18,
// slope 0.24, chase 0.05 - a bad start or one goal snowballed)
export const M = {
  // (user, after a season: "momentum should be way less effective... when that was at 100 it just became so easy,
  // most games should sit more around the middle unless you're playing really well or a very poor opposition"):
  // the gap between the sides now sets how hard a match is (GAPK); momentum starts near the middle and only
  // nudges things (slope, diffMom, bandMom)
  start: 0.25,        // × (P(win) − P(lose)) from the odds, within ±startMax (was 0.5 / ±0.35, before that 0.9 / ±0.55)
  startMax: 0.15,
  home: 0.08,         // (now in the odds)
  decay: 0.6,         // each chance, the push left over (back to the start quicker)
  goal: 0.12, conceded: 0.12, miss: 0.04,
  save: 0.05, saveXg: 0.15, catch: 0.08, catchXg: 0.2,
  // (user, after upgrades: "it just becomes too easy because momentum is always so high, I preferred the earlier
  // game where I was struggling"): good momentum is hard to build and hard to keep - a push the right way
  // shrinks as it nears upMax, leads make them push harder (chase, leadBand), a wonder goal's lasting lift
  // is capped (baseMax), and every match is a touch harder (EDGE)
  upMax: 0.45, baseMax: 0.2, leadBand: 0.025,
  slope: 0.06,        // P(next chance is yours) += slope × momentum (was 0.2)
  diffMom: 0.1,       // your chances' level -= this × momentum (was 0.2)
  bandMom: 0.03,      // their shots' xGOT -= this × momentum (was 0.07)
  chase: 0.12,        // per goal behind: the side that's losing pushes on (more of the chances)
};
// ---- money and upgrades (user: "depending on score you could earn money to spend on upgrades...
// slowly over many games you'll feel your player and team get better") ----
export const START_MONEY = 5;    // £m
export const YOU_STR = 0.45;     // your club's rating before any upgrades (lower half of the table)
// (user: "we'll need to add more upgrade tiers and make the upgrading slower so it takes multiple seasons, I
// basically maxed mine out in one season"): 10 levels for the players, midfield and defence (the club's
// stay at 5), dearer as they go: 3, 5, 7 ... 21 (£120m each to max)
export const UP_MAX = 10;        // levels per upgrade (upMaxOf: the club ones 5)
// key: where it lives in c.up; area: the group shown; what it does (main.js applies the player ones)
export const UPGRADES = [
  // (user: "club upgrades... a stadium upgrade, you earn more money for wins and draws and league
  // finish position each time you buy it, so it's an investment... the stadium visibly got nicer")
  { key: 'club.stadium', area: 'CLUB', name: 'Stadium', desc: 'a bigger, better ground: +25% money for results and the season prize each level, a bit more home advantage', cost: [10, 18, 28, 40, 55], max: 5 },
  // (user: "fan happiness... affects your income from matches... other upgrades which improve fan happiness")
  { key: 'club.fanzone', area: 'CLUB', name: 'Fan zone', desc: 'match-day fun: +1.5 fan happiness after every match a level', cost: [5, 9, 14, 20, 27], max: 5 },
  { key: 'club.community', area: 'CLUB', name: 'Community', desc: 'the fans stick with you: defeats cost 15% less happiness a level', cost: [4, 7, 11, 15, 20], max: 5 },
  { key: 'att.jump', area: 'STRIKER', name: 'Jumping', desc: 'higher leaps for headers and overheads (+2% a level)' },
  { key: 'att.kick', area: 'STRIKER', name: 'Shooting', desc: 'kick power (+2.5% a level)' },
  { key: 'att.pace', area: 'STRIKER', name: 'Pace', desc: 'jog / sprint speed and acceleration (+2% a level)' },
  // (user: "can the striker also have agility that makes him move around faster in side steps, back steps and in
  // the air... he's sooo slow at those")
  { key: 'att.agility', area: 'STRIKER', name: 'Agility', desc: 'quicker side steps and back steps, and spins / flips in the air' },
  { key: 'mid', area: 'MIDFIELD', name: 'Midfield', desc: 'a better side: more of the chances yours, and easier ones' },
  { key: 'def', area: 'DEFENCE', name: 'Defence', desc: 'a better side: they get fewer chances' },
  { key: 'gk.jump', area: 'KEEPER', name: 'Jumping', desc: 'higher jumps and high dives (+2% a level)' },
  { key: 'gk.dive', area: 'KEEPER', name: 'Diving', desc: 'further dives (+2.5% a level)' },
  { key: 'gk.catch', area: 'KEEPER', name: 'Handling', desc: 'a wider catching window (from 75% of the usual to 145%)' },
  // (user: "if you want a similar one for keeper you could upgrade how fast he gets up"; side steps faster)
  { key: 'gk.recover', area: 'KEEPER', name: 'Recovery', desc: 'up off the grass quicker after a dive (+5% a level)' },
  { key: 'gk.agility', area: 'KEEPER', name: 'Agility', desc: 'quicker side steps and back steps in goal (+3.5% a level)' },
];
export const newUpgrades = () => ({ att: { jump: 0, kick: 0, pace: 0, agility: 0 }, mid: 0, def: 0, gk: { jump: 0, dive: 0, catch: 0, recover: 0, agility: 0 }, club: { stadium: 0, fanzone: 0, community: 0 } });
// (older saves: the newer upgrade slots, and the fans)
export function fixUpgrades(c) {
  c.up ??= newUpgrades(); c.up.club ??= {}; c.up.gk ??= {};
  for (const k of ['stadium', 'fanzone', 'community']) c.up.club[k] ??= 0;
  for (const k of ['jump', 'dive', 'catch', 'recover', 'agility']) c.up.gk[k] ??= 0;
  c.up.att ??= {}; for (const k of ['jump', 'kick', 'pace', 'agility']) c.up.att[k] ??= 0;
  c.fans ??= FANS.start;
}
export const STADIUM = { money: 0.25, home: 0.03 };   // per stadium level: × money for results / prize, + starting momentum at home
export function upLevel(c, key) { const [a, b] = key.split('.'); return (b ? c.up?.[a]?.[b] : c.up?.[a]) ?? 0; }
// £m for the next level: 2, 4, 6, 8, 10 (the club ones have their own prices)
export const upMaxOf = (key) => UPGRADES.find((u) => u.key === key)?.max ?? UP_MAX;
export const upgradeCost = (lvl, key) => UPGRADES.find((u) => u.key === key)?.cost?.[lvl] ?? 3 + 2 * lvl;
export function buyUpgrade(c, key) {
  const lvl = upLevel(c, key), cost = upgradeCost(lvl, key);
  fixUpgrades(c);
  if (lvl >= upMaxOf(key) || c.money < cost) return false;
  c.money -= cost;
  const [a, b] = key.split('.');
  if (b) c.up[a][b]++; else c.up[a]++;
  const me = c.teams.find((t) => t.you); me.str = teamStr(c);
  return true;
}
// your club's rating: every level counts, midfield and defence most
export function teamStr(c) {
  const u = c.up ?? newUpgrades(), player = u.att.jump + u.att.kick + u.att.pace + (u.att.agility ?? 0) + u.gk.jump + u.gk.dive + u.gk.catch + (u.gk.recover ?? 0) + (u.gk.agility ?? 0);
  // (user: "went from losing every game to winning every game after buying some upgrades... the biggest factor
  // should always be the player's skill": was 0.008 / 0.025 a level)
  // (10 levels each: everything maxed = 0.92, a top side - half from the players, half from midfield + defence)
  return +Math.min(0.95, YOU_STR + 0.47 * (0.5 * player / 90 + 0.5 * (u.mid + u.def) / 20)).toFixed(3);
}
// a match's earnings: win 5 / draw 2 / loss 1 (× the stadium), + 1 a goal, + 1 a clean sheet, + 2 a wonder goal,
// all × the fans (fansMoney: 0.7 unhappy .. 1.3 delighted)
export function matchMoney(us, them, wonders = 0, stadium = 0, fans = FANS.start) {
  return Math.max(1, Math.round((Math.round((us > them ? 5 : us === them ? 2 : 1) * (1 + STADIUM.money * stadium)) + us + (them === 0 ? 1 : 0) + 2 * wonders) * fansMoney(fans)));
}
// ---- fan happiness 0..100 (user: "good celebrations could improve fan happiness, which could be another
// thing which affects your income from matches and another bar / metric to keep high") ----
// after a match: result (win / draw / loss, defeats softened by Community), goals for / against,
// the match's celebrations (main.js adds them to m.fanCeleb), + the Fan zone; then eased a little
// back towards `mid` so it never sticks at either end
export const FANS = { start: 50, win: 6, draw: 0, loss: -7, goal: 1, goalMax: 4, conceded: -1, concededFrom: 2, fanzone: 1.5, community: 0.15, ease: 0.06, mid: 50, money: [0.7, 1.3], home: 0.05, style: 14 };   // (style: fans per unit of goalStyle - goalFans)
export const fansMoney = (f) => FANS.money[0] + (FANS.money[1] - FANS.money[0]) * Math.max(0, Math.min(100, f)) / 100;
export function fanChange(c, m) {
  const u = c.up?.club ?? {};
  let d = m.us > m.them ? FANS.win : m.us === m.them ? FANS.draw : FANS.loss * (1 - FANS.community * (u.community ?? 0));
  d += Math.min(FANS.goalMax, m.us * FANS.goal) + FANS.conceded * Math.max(0, m.them - FANS.concededFrom);
  d += (m.fanCeleb ?? 0) + (m.fanGoals ?? 0);   // (celebrations, and how good the goals were: goalFans)
  d += FANS.fanzone * (u.fanzone ?? 0);
  const f0 = c.fans ?? FANS.start, f1 = f0 + d;
  return Math.max(0, Math.min(100, f1 + (FANS.mid - f1) * FANS.ease)) - f0;
}
// a celebration's fan happiness: score 0..100 × how much the goal mattered (an equaliser / a goal
// that puts you ahead, late on, a wonder goal count more)
// (user: "scoring great goals improves the fans which therefore improves money and the club, so you're
// incentivised to score really good goals"): each goal's fan happiness by its style (goalStyle: a low-xG
// chance, acrobatic, a header / volley, a screamer) - a tap-in ~+0.3, an overhead kick from a hard chance ~+5
export function goalFans(q) { return Math.round(FANS.style * goalStyle(q) * 10) / 10; }
export function celebFans(score, weight) { return Math.round(score / 100 * 5 * weight * 10) / 10; }
// the end of the season: prize money by where you finished (top £20m .. bottom £1m, × the stadium)
export const seasonPrize = (pos, n = LEAGUE_SIZE, stadium = 0) => Math.round(Math.max(1, Math.round(20 * (n - pos) / (n - 1))) * (1 + STADIUM.money * stadium));

// ---- ratings (user: "not everyone understands odds, every team should also have a star rating
// out of 5 (including half stars) which can vary depending on how the season pans out... yours
// starts quite low and varies with your upgrades and your results"): how good a side is right
// now = its strength (yours: teamStr, the upgrades) nudged by its points a game against what a
// side that good should get (counts fully after FORM.full games)
export const FORM = { k: 0.12, full: 8, scale: 1.2 };
const strOf = (c, t) => (t.you ? teamStr(c) : t.str);
export function rating(c, i) {
  const t = c.teams[i], row = c.table?.[i], str = strOf(c, t);
  if (!row?.p) return str;
  const lg = c.teams.filter((x) => !x.euro), avg = lg.reduce((s, x) => s + strOf(c, x), 0) / lg.length;
  const expect = 1.37 + 3.2 * (str - avg), ppg = (row.w * 3 + row.d) / row.p;
  const form = Math.max(-1, Math.min(1, (ppg - expect) / FORM.scale)) * Math.min(1, row.p / FORM.full);
  return Math.max(0.05, Math.min(0.99, str + FORM.k * form));
}
// out of 5 in halves: 0.3 -> ½ .. 0.95 -> 5 (you start on 1½, the giants on 5)
export const starsOf = (r) => Math.max(0.5, Math.min(5, Math.round((0.5 + (r - 0.3) / 0.65 * 4.5) * 2) / 2));

// ---- the bookies (user: "frame the initial momentum... what the bookies' odds are of your team
// winning"): a quick Poisson model of the match from the strengths + home, a 6% margin
export function matchOdds(c, f = yourFixture(c)) {
  const gap = rating(c, 0) - rating(c, f.opp), h = f.neutral ? 0 : f.home ? 0.18 : -0.18;
  const mu = Math.max(0.3, 1.35 + 2.2 * gap + h), mt = Math.max(0.3, 1.35 - 2.2 * gap - h);
  const pois = (m, k) => { let p = Math.exp(-m); for (let i = 1; i <= k; i++) p *= m / i; return p; };
  let win = 0, draw = 0, lose = 0;
  for (let a = 0; a <= 9; a++) for (let b = 0; b <= 9; b++) {
    const p = pois(mu, a) * pois(mt, b);
    if (a > b) win += p; else if (a === b) draw += p; else lose += p;
  }
  const s = win + draw + lose;
  return { win: win / s, draw: draw / s, lose: lose / s };
}
// a probability as bookies' odds (with their margin): 'Evens', '6/4', '11/2'...
const FRACS = [[1, 10], [1, 8], [1, 6], [1, 5], [2, 9], [1, 4], [2, 7], [1, 3], [4, 11], [2, 5], [4, 9], [1, 2], [8, 15], [4, 7], [8, 13], [4, 6], [8, 11], [4, 5], [5, 6], [10, 11], [1, 1], [11, 10], [6, 5], [5, 4], [11, 8], [6, 4], [13, 8], [7, 4], [15, 8], [2, 1], [9, 4], [5, 2], [11, 4], [3, 1], [10, 3], [7, 2], [4, 1], [9, 2], [5, 1], [11, 2], [6, 1], [7, 1], [8, 1], [9, 1], [10, 1], [12, 1], [14, 1], [16, 1], [20, 1], [25, 1], [33, 1]];
export function fracOdds(p) {
  const want = 1 / Math.max(0.02, p * 1.06) - 1;   // (their margin: a bit shorter than fair)
  let best = FRACS[0];
  for (const f of FRACS) if (Math.abs(f[0] / f[1] - want) < Math.abs(best[0] / best[1] - want)) best = f;
  return best[0] === best[1] ? 'Evens' : `${best[0]}/${best[1]}`;
}
// minutes between chances, ÷ the match's tempo (user: 5-3, 4-3, 7-6 were "unrealistic
// scorelines... should have some lower xg lower scoring games"): was [4, 13] every match
const GAP = [6, 15];
const TEMPO = [0.7, 1.15];     // a cagey match .. an open one (fewer / more chances)
const OPEN = [-0.06, 0.04];    // and their chances' xGOT nudged by it
// a goal's quality (user: "better goals increase your momentum... a bicycle kick gives you a
// much higher chance of winning the game overall"): q = { xg, acro, header, volley, kmh }
export const STYLE = { lowXg: 0.2, acro: 0.2, aerial: 0.06, fast: 0.06, fastKmh: 90, max: 0.35, keep: 0.25, wonder: 0.18 };   // (was max 0.6, keep 0.4, a wonder goal ≥ 0.3)
export function goalStyle(q) {
  if (!q) return 0;
  let s = STYLE.lowXg * (1 - Math.min(1, q.xg ?? 0.5));
  if (q.acro) s += STYLE.acro;
  if (q.header || q.volley) s += STYLE.aerial;
  if ((q.kmh ?? 0) >= STYLE.fastKmh) s += STYLE.fast;
  return Math.min(STYLE.max, s);
}
export function newMatch(c) {
  const f = yourFixture(c), you = rating(c, 0);
  // (user: "a game we're highly unlikely to win, your momentum should start very low"): from the
  // bookies - their win chance minus their lose chance (home advantage is in it), + the stadium at home
  const o = matchOdds(c, f), st = f.home && !f.neutral ? STADIUM.home * (c.up?.club?.stadium ?? 0) + FANS.home * ((c.fans ?? FANS.start) - FANS.mid) / 50 : 0;   // (+ a happy home crowd)
  const base = Math.max(-M.startMax, Math.min(M.startMax, M.start * (o.win - o.lose) + st));
  const r = rng(c.seed + c.season * 7 + c.round * 1009);
  const tempo = TEMPO[0] + (TEMPO[1] - TEMPO[0]) * r();
  const open = OPEN[0] + (OPEN[1] - OPEN[0]) * (tempo - TEMPO[0]) / (TEMPO[1] - TEMPO[0]);
  // (how much better you are: what decides how hard it is - being the better side helps only GAPK.ahead as much
  // as being the worse side hurts: "the bottom teams should be a bit easier but could still definitely cause an
  // upset, no game is easy")
  const g0 = you - rating(c, f.opp), gap = g0 > 0 ? g0 * GAPK.ahead : g0;
  const m = { ...f, us: 0, them: 0, minute: 0, half: 1, base, mom: base, r, tempo, open, you, gap, upMid: c.up?.mid ?? 0, upDef: c.up?.def ?? 0,   /* (not .def: main.js keeps the in-goal state in cm.def) */
    log: [], next: null, over: false, ht: false, ft: false };
  m.next = planChance(m, c, 2 + Math.floor(r() * 5));
  return m;
}
// how hard YOUR chances are, 0 easy .. 2 hard (the opposition keeper and defenders)
// (a touch harder for everyone - the user liked the struggle: your chances' difficulty, their shots' xGOT)
export const EDGE = { attack: 0.06, defend: 0.03 };
export const GAPK = { attack: 0.7, defend: 0.25, chances: 0.25, ahead: 0.5 };   // per unit of the gap: your chances' level, their shots' xGOT, your share of the chances
export function attackDiff(m, opp, k = 0) {
  // (midfield upgrades: easier chances)
  // (gentler since the user's "losing every game to winning every game": momentum 0.35 -> 0.2, midfield 0.05 -> 0.02
  // a level; and no cliffs - the level is picked at random around where x is, e.g. 1.3 = level 1 70%, level 2 30%)
  // (user, after a season: "the quality range should still match the opposition... no game is easy"): from the gap
  // between the sides (a top side v a top side = even), momentum only a nudge
  const gap = m.gap ?? (m.you ?? 0.45) - opp.str;
  const x = 0.5 + EDGE.attack - GAPK.attack * gap - M.diffMom * m.mom - k;
  const f = Math.max(0, Math.min(2, (x - 0.3) / 0.35 + 0.5)), lo = Math.floor(f);
  return Math.min(2, lo + ((m.r ? m.r() : Math.random()) < f - lo ? 1 : 0));
}
// THEIR chance: the xGOT band of the shot at you (user: "still finding it very hard to save shots...
// you might be underestimating the difficulty": was 0.15 + 0.3 str, up to 0.72; defence upgrades lower it)
// (user: "the goalkeeper became boring because we limited their shots to such bad shots... bad teams with few
// chances can still have good games and score worldies"): each shot's xGOT is drawn from a spread round a
// middle set by the gap, and now and then (WORLDIE) it's a real test whoever they are; a narrow band round it
export const WORLDIE = { p: 0.14, band: [0.5, 0.78] };
export function defendBand(m, opp, k = 0, r = Math.random) {
  if (r() < WORLDIE.p + k) { const v = WORLDIE.band[0] + (WORLDIE.band[1] - WORLDIE.band[0]) * r(); return [v - 0.05, Math.min(0.85, v + 0.05)]; }
  const gap = m.gap ?? (m.you ?? 0.45) - opp.str;
  const mid = Math.max(0.1, Math.min(0.5, 0.26 + EDGE.defend - GAPK.defend * gap - M.bandMom * m.mom + (m.open ?? 0) + k + M.leadBand * Math.max(0, Math.min(3, (m.us ?? 0) - (m.them ?? 0)))));
  const v = Math.max(0.06, Math.min(0.75, mid + (r() + r() - 1) * 0.2));
  return [Math.max(0.03, v - 0.05), Math.min(0.85, v + 0.05)];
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
  // (+ midfield and defence upgrades: more of the chances yours)
  const gap = m.gap ?? (m.you ?? 0.45) - opp.str;
  const pUs = Math.max(0.3, Math.min(0.7, 0.5 + GAPK.chances * gap + M.slope * m.mom + M.chase * (m.them - m.us)));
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
  return { minute, side, kind, late, band: defendBand(m, opp, k, r), shots: late && kind !== 'rebound' ? 2 : 1, cross: r() < 0.5 ? 'Header' : 'Volley' };
}
// what happened -> the score, momentum, and the next chance (or half / full time)
// o: { side: 'us', goals } | { side: 'them', result: 'GOAL' | 'CAUGHT!' | 'SAVED!' | 'Wide' | ..., xg, safe }
export function applyOutcome(m, c, o) {
  const ch = m.next;
  m.mom = m.base + (m.mom - m.base) * M.decay;
  const mom0 = m.mom;
  let follow = null;
  if (o.side === 'us') {
    m.us += o.goals;
    m.mom += o.goals ? M.goal * o.goals : -M.miss;
    // a better goal = a bigger swing, and some of it lasts the whole match (the base moves)
    const style = o.goals ? goalStyle(o.quality) : 0;
    m.mom += style; m.base = Math.min(Math.max(m.base, M.baseMax), m.base + STYLE.keep * style);
    m.lastStyle = style;
    const what = o.quality ? [o.quality.acro && 'acrobatic', o.quality.header ? 'header' : o.quality.volley ? 'volley' : null].filter(Boolean).join(' ') : '';
    m.log.push({ minute: ch.minute, text: o.goals ? `GOAL - ${style >= STYLE.wonder ? 'a wonder goal' : what ? `a ${what}` : ch.kind === 'counter' ? 'on the counter' : 'you finished it'}${o.quality?.xg != null ? ` (xG ${o.quality.xg.toFixed(2)})` : ''}` : ch.kind === 'scramble' ? 'chances came and went' : 'chance gone', good: o.goals > 0 });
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
  // (good momentum is harder to come by the more you have: a push up shrinks towards upMax)
  if (m.mom > mom0 && mom0 > 0) m.mom = mom0 + (m.mom - mom0) * Math.max(0, 1 - mom0 / M.upMax);
  m.mom = Math.max(-1, Math.min(Math.max(M.upMax, m.base), m.mom));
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

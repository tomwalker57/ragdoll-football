import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Ragdoll, GROUP_WORLD } from './ragdoll.js';
import { Input } from './input.js';
import { AssistedMovement } from './movement.js';
import { Hints } from './hints.js';
import { BodyController } from './controller.js';
import { ATTRIBUTES, DEFAULT_ATTRIBUTES } from './attributes.js';
import { Ball, BALL_R } from './ball.js';
import { Deliveries, SITUATIONS, OLD_LEVEL_ORDER } from './deliveries.js';
import { practiceSituation } from './practice.js';
import { scrambleBall, scrambleDefenders, pickCrosser, ballOut, rng, Wingers, SCRAMBLE_TIME, WINGER_WINDUP } from './scramble.js';
import { Keeper, KEEPER_LEVELS } from './keeper.js';
import { Defender, defenderHooks } from './defender.js';
import { DEFENDER_KIT, playerParts, PLAYER_KIT, MY_KEEPER_KIT, PATTERNS } from './looks.js';
import { KeeperSandbox, KINDS as KEEPER_KINDS, KEEPER_SPOT, CROSS as KEEPER_CROSS } from './keepersandbox.js';
import { loadCareer, saveCareer, newCareer, newSeason, yourFixture, standings, finishRound, seasonOver, newMatch, applyOutcome, secondHalf, goalStyle, matchOdds, fracOdds, kitClash, pickKit, UPGRADES, UP_MAX, upLevel, upgradeCost, buyUpgrade, matchMoney, seasonPrize, rating as clubRating, starsOf, CLUB_NAMES, KITS, M as MOMENTUM, STYLE, FANS, fanChange, fansMoney, celebFans, goalFans, upMaxOf, leagueCount, EURO_ROUNDS } from './career.js';
import { buildScenery } from './scenery.js';
import { Recorder, Player as ReplayPlayer, REPLAY_FPS, REPLAY_V, VIEW_NAMES, listReplays, saveReplay, loadReplay, deleteReplay, renameReplay, startVideo, videoType } from './replay.js';
import { Stats, RECORDS, saveRecordReplay, listRecordReplays, loadRecordReplay } from './records.js';
import { WarmUp, STEPS, makeCone, makeHurdle } from './warmup.js';
import { handPoints } from './keeperplayer.js';
import { Sound } from './sound.js';
import { Achievements, ACHIEVEMENTS } from './achievements.js';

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

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.05, 1000);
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
// (the defenders' contact hook only runs when the world is stepped with an event queue)
const stepEvents = new RAPIER.EventQueue(true);
world.timestep = STEP;

function fixedBox(hx, hy, hz, x, y, z, restitution = 0.5) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(1.0).setRestitution(restitution).setCollisionGroups(GROUP_WORLD),
    body,
  );
}

// ---------- pitch ----------
let venue;   // { stadium, training } groups (scenery.js)
{
  // grass, net, stands, sky... (looks only - see scenery.js)
  venue = buildScenery(scene, renderer, { goalZ: GOAL_Z, goalHalfW: GOAL_HALF_W, goalH: GOAL_H, netDepth: 2 });
  fixedBox(40, 0.1, 40, 0, -0.1, 0);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const line = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.005, z);
    scene.add(m);
  };
  // six-yard box, penalty box, penalty spot (goal line and the rest: scenery.js)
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
  // (its own material: in goal it fades when it's between the camera and the ball / you)
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, GOAL_HALF_W * 2 + r * 2, 16), postMat.clone());
  bar.material.transparent = true;
  scene.userData.goalBar = bar;
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, GOAL_H, GOAL_Z);
  bar.castShadow = true;
  scene.add(bar);
  fixedBox(GOAL_HALF_W, r, r, 0, GOAL_H, GOAL_Z);


  // the net catches the ball (soft: almost no bounce)
  const NET_D = 2, t = 0.02;
  fixedBox(GOAL_HALF_W, GOAL_H / 2, t, 0, GOAL_H / 2, GOAL_Z - NET_D, 0.05);                   // back
  fixedBox(GOAL_HALF_W, t, NET_D / 2, 0, GOAL_H, GOAL_Z - NET_D / 2, 0.05);                    // roof
  for (const x of [-GOAL_HALF_W, GOAL_HALF_W]) fixedBox(t, GOAL_H / 2, NET_D / 2, x, GOAL_H / 2, GOAL_Z - NET_D / 2, 0.05); // sides
}

// ---------- ball ----------
const ball = new Ball(RAPIER, world, scene);
const keeper = new Keeper(RAPIER, world, scene, ball, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H });
const defender = new Defender(RAPIER, world, scene, ball, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H });   // (levels 11+)
// (the scramble: a second one, on the goal line - different hair and number so you can tell them apart)
const defender2 = new Defender(RAPIER, world, scene, ball, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H }, { ...DEFENDER_KIT, hair: 0xd9b26a, skin: 0xe8b98a, number: 3 });
defender.mate = defender2; defender2.mate = defender;   // (they keep apart when both are on, and can knock into each other)
defender.mateLead = true;   // (one of them works out their collisions)
const wingers = new Wingers(scene);   // (the scramble: your wingers put the balls in)
// (career, you in goal - user: "more realistic by having other players around... would be cool if
// they could score on rebounds too"): their attackers and your defenders in the box (the ball hits them, you don't - on your
// chances they're your teammates and their defenders, placeAttackMen);
// they chase a loose ball after you've got a hand to it - an attacker there first shoots, a
// defender clears it (careerBoxStep)
const boxAtt = new Wingers(scene, [{ x: 0, z: 0, number: 7 }, { x: 0, z: 0, number: 10 }, { x: 0, z: 0, number: 11 }]);
const boxDef = new Wingers(scene, [{ x: 0, z: 0, number: 4 }, { x: 0, z: 0, number: 5 }, { x: 0, z: 0, number: 2 }]);
boxAtt.addBodies(RAPIER, world); boxDef.addBodies(RAPIER, world);
const sound = new Sound();
const ach = new Achievements();
let instant = null;   // instant replay after a goal: { start, goalAt, t, quiet } waiting, then + rp playing
let goals = 0, shots = 0, pendingSave = 0;
let goalCooldown = 0;
const BALL_TO_FEET = 0.45; // m in front of the hips
// Goal = the whole ball over the line, between the posts and under the bar
function checkGoal(dt) {
  goalCooldown = Math.max(0, goalCooldown - dt);
  const b = ball.pos;
  if (goalCooldown === 0 && b.z < GOAL_Z - BALL_R && b.z > GOAL_Z - 2 && Math.abs(b.x) < GOAL_HALF_W - BALL_R && b.y < GOAL_H - BALL_R) {
    goalCooldown = 3;
    if (controller.keeperMode) { keeperBox.conceded(); return; }   // (you're in goal - sandbox, keeper levels, warm-up: that's one against you)
    pendingSave = 0; // (he touched it but it still went in)
    // (user: an achievement for scoring with a handball - it went in off your hand)
    if (handAgo < 3) { earn('handOfGod'); if (!simulating) setTimeout(() => showToast('HAND OF GOD!', "the referee didn't see a thing"), 900); }
    const at = deliveries.attempt;
    if (at?.scored) return;
    // (a delivery that drifts in without touching you doesn't count)
    // (not in the scramble - user: 'any goal should be a goal there'; its balls are
    // picked so they don't go in on their own, see prepareScrambleBall)
    if (at && !at.touched && !scrambling()) { if (!simulating) showToast('No touch', "it went in without coming off you - ← to try again"); return; }
    if (at?.expired) { at.late = true; if (!simulating) showToast('Too late', 'it has to go in first time - ← to try again'); return; }
    // (levels 18+: it only counts done the level's way - no letting it bounce and walking it in)
    const must = at && deliveries.situation.must, mustWhy = must ? starMiss(must, starGoal(at)) : '';
    if (mustWhy) { at.disallowed = true; at.whyNot = `${must.text} - ${mustWhy}`; if (counting()) { stats.bump('noGoal'); shotOnTarget(); } if (!simulating) showToast('No goal', at.whyNot); return; }
    goals++;
    if (scrambling() && !scramble.over) {
      scramble.goals++;
      if (gameMode === 'scramble' && scramble.goals >= 5) earn('scramble5');
      if (gameMode === 'scramble' && scramble.goals >= 10) earn('scramble10');
    }
    if (gameMode === 'practice' && at) practice.scored++;   // (balls scored from; the ball at your feet doesn't count)
    if (at) { at.scored = true; at.got = starsFor(at); }
    if (!at) freeGoalAt = 0;
    // (career: how good a goal it was - a better one swings the match more, career.js goalStyle)
    let wonder = false;
    if (gameMode === 'career' && cm) {
      const t = sinceTouch < 3 ? lastTouch : null, foot = t && /^(foot|shin)/.test(t.part);
      cm.goalQ = { xg: curShot && sinceTouch < 3 ? curShot.xg : null, acro: !!(t && (t.upside || t.feetY >= 0.5)), header: t?.part === 'head', volley: !!(foot && t.air), kmh: shotMax * 3.6 };
      wonder = goalStyle(cm.goalQ) >= STYLE.wonder;
      cm.lastWonder = wonder;
      if (wonder) { cm.wonders = (cm.wonders ?? 0) + 1; if (!simulating) earn('wonderGoal'); }
      cm.lastGoalFans = goalFans(cm.goalQ); cm.fanGoals = (cm.fanGoals ?? 0) + cm.lastGoalFans;   // (a great goal pleases the fans)
    }
    if (!simulating) {
      const xg = curShot && sinceTouch < 3 ? ` · ${xgText(curShot.xg)}` : '';   // (how hard a chance it was)
      showToast(wonder ? 'WONDER GOAL!' : 'GOAL!', (gameMode === 'career' && cm ? `${career.teams[0].name} ${careerUs()} - ${cm.them} ${career.teams[cm.opp].name}${wonder ? ' · the momentum swings your way' : ''}${cm.lastGoalFans >= 0.5 ? ` · fans +${cm.lastGoalFans.toFixed(1)}` : ''}` : gameMode === 'scramble' ? (scramble.goals > scrambleBest() && scrambleBest() > 0 ? `NEW BEST - ${scramble.goals} in the scramble` : `${scramble.goals} in the scramble`) : gameMode === 'practice' ? (at ? `${practice.scored} / ${practice.played} balls in practice · ○ next` : `${goals} scored`) : `${goals} scored`) + xg);
      sound.cheer();
    }
    queueInstantReplay();
    goalForReplay();
    goalStats();
  }
}
// Free play: ball at your feet (it comes back on its own - see freePlayStep)
function ballToFeet() {
  const pp = player.pelvisPos, h = controller.heading;
  deliveries.clear();
  deliveries.attempt = null; // free play: goals always count
  launchIn = -1; sv.skip = 2;
  ball.place(pp.x - Math.sin(h) * BALL_TO_FEET, BALL_R, pp.z - Math.cos(h) * BALL_TO_FEET);
  defender.setup(null); defender2.setup(null); wingers.show(false);
  instant = null;
  newSequence(); // (a saved replay starts from here at the earliest)
  seqWaiting = false; seqFeet = true;
}
// Set up the selected situation - you're put at its starting spot, facing the
// goal, and the ball is played in (always exactly the same; see deliveries.js)
// `delay` s (game time) later: levels give you a moment to get ready.
let launchIn = -1, lastAttempt = null, camSnap = false, camRedecide = false;
function crossIn(delay = 0, spot = null) {
  const at = spot ?? deliveries.situation.player;   // (the warm-up volley puts you on the exact spot)
  if (instant?.rp) endInstant(); else instant = null;
  newSequence(); // (before the attempt is cleared - it names the one that ended)
  player.reset(at);
  controller.reset();
  keeper.reset();
  defender.setup(deliveries.situation.defender, settings.difficulty);   // (levels 11+: a defender)
  defender2.setup(null); wingers.show(false);
  controller.heading = at.yaw ?? 0;
  movement.momentum = 0; movement.amp = 0;
  deliveries.clear();
  deliveries.attempt = null;
  holdBall();
  launchIn = delay;
  camSnap = true; // (the camera starts already framing the cross - no swing in from the last go - user)
  if (delay <= 0) launchNow();
}
// (waiting to be played in: the ball sits where it'll come from)
function holdBall() { const p = deliveries.situation.start; ball.place(p.x, p.y, p.z); sv.skip = 2; }
function launchNow() {
  launchIn = -1;
  // (stats: one more ball played in; the last one not scored ends the streak)
  if (counting()) stats.played(deliveries.situation.name, lastAttempt ? !!lastAttempt.scored : undefined);
  deliveries.launch(); sv.skip = 2; grassSince = false;
  // (the level intro goes soon after the ball is played in - on Hard the cross
  // arrives in ~1.3 s and the intro was still in the way)
  if (toastEl.classList.contains('intro') && toastEl.classList.contains('show')) { clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 500 / Math.max(0.5, gameSpeed())); }
  lastAttempt = deliveries.attempt;
  clipStart = recorder.count; seqWaiting = false;
  shots++;
}

// ---------- game modes: LEVELS (score each delivery to unlock the next) and FREE PLAY ----------
const LEVELS_KEY = 'ragdollFootball.levels';
const LEVEL_READY = 0.45;  // s (game time) between being put on your spot and the ball being played in (was 1.2 + a camera swing: user plays a level ~10 times, cut the wait)
const RESULT_DELAY = 0.9;  // s after the goal / the end of the attempt before the result shows
const FREE_RETURN = { far: 14, still: 1.5, afterGoal: 1.5 }; // free play: when the ball comes back to your feet
let progress = { unlocked: 1, level: 1 };
try { progress = { ...progress, ...JSON.parse(localStorage.getItem(LEVELS_KEY) || '{}') }; } catch { /* fresh start */ }
// Stars (user): each level's best - 1 = scored, 2 = scored with its first
// requirement, 3 = with both (SITUATIONS[].stars). (Older saves: every level
// below the unlocked one had been scored = 1 star.)
if (!Array.isArray(progress.stars)) progress.stars = SITUATIONS.map((_, i) => (i < progress.unlocked - 1 || (progress.allDone && i === SITUATIONS.length - 1) ? 1 : 0));
// (levels re-ordered / replaced - user: overhead kick too early, 6 and 7 too
// alike): saved stars follow each level by name
{
  const names = SITUATIONS.map((s) => s.name), was = progress.names ?? OLD_LEVEL_ORDER;
  if (was.join('|') !== names.join('|')) {
    const byName = Object.fromEntries(was.map((n, i) => [n, progress.stars[i] || 0]));
    progress.stars = names.map((n) => byName[n] || 0);
    const cur = was[progress.level - 1];
    progress.level = Math.max(1, names.indexOf(cur) + 1);
    // (unlocked: everything up to the furthest level you've scored, + the next)
    const last = progress.stars.reduce((m, s, i) => (s ? i + 1 : m), 0);
    progress.unlocked = Math.min(names.length, Math.max(progress.unlocked, last + 1));
  }
  progress.names = names;
}
progress.sudden ??= [0, 0, 0];   // best sudden-death score (levels scored in a row) per difficulty
delete progress.run; delete progress.bestRun;   // (the old first-time star runs)
const saveProgress = () => { try { localStorage.setItem(LEVELS_KEY, JSON.stringify(progress)); } catch { /* private mode */ } };
const totalStars = () => progress.stars.reduce((a, b) => a + b, 0);
let gameMode = 'menu';     // 'menu' | 'levelsel' | 'levels' | 'sudden' | 'practice' | 'scramble' | ...
const MENU = ['warmup', 'levels', 'career', 'sudden', 'practice', 'scramble', 'replays', 'records', 'settings'];   // (same order as #menu in index.html)
const inLevels = () => gameMode === 'levels' || gameMode === 'sudden';
const PLAY_MODES = ['warmup', 'levels', 'sudden', 'practice', 'scramble', 'keeper', 'career'];
const MENU_PAGES = ['menu', 'levelsel', 'settings', 'howto', 'records', 'achievements', 'replays', 'careerhub'];   // (over a game: it's paused)
const inPlay = () =>inLevels() || gameMode === 'practice' || gameMode === 'scramble' || gameMode === 'career';
// CAREER (career.js): the match being played (null = none) - its phase: 'card' (between
// chances), 'attack' (your chance: the scramble machinery) or 'defend' (theirs: you in goal)
let career = loadCareer(), cm = null;
const scrambling = () => gameMode === 'scramble' || (gameMode === 'career' && cm?.phase === 'attack');
// PRACTICE (user: "endless deliveries one after another"): seeded random balls
// (practice.js), you move on with ○. seed = base + n, so □ replays one. It's free
// play too: ↓ puts the ball at your feet (FREE PLAY's menu entry was dropped).
let practice = { base: 1, n: 0, scored: 0, played: 0, feet: false };
// Sudden death (user): levels 1-10 in order, one go each - miss and it's over;
// the score is how many you scored in a row
let sudden = { level: 1, over: false };
const levelNo = () => (gameMode === 'sudden' ? sudden.level : progress.level);
let levelSel = 0;          // the LEVELS page: the highlighted level
const WARMUP_KEY = 'ragdollFootball.warmupDone';
let menuSel = localStorage.getItem(WARMUP_KEY) ? 1 : 0;   // new players start on the WARM-UP
// (user: 'mention somewhere that the warm-up is the tutorial so people who have
// never played know to start here'): a NEW? START HERE badge on it until it's been
// done, and a one-off nudge if a new player goes straight into a game
let warmDone = !!localStorage.getItem(WARMUP_KEY), nudged = false;
const newHereEl = document.getElementById('newHere');
newHereEl.classList.toggle('off', warmDone);
function firstTimeNudge() {
  if (warmDone || nudged || simulating) return;
  nudged = true;
  setTimeout(() => showToast('First time?', 'the WARM-UP is the tutorial - Options -> WARM-UP teaches every move', 4500), 2600);
}
let levelResult = null;    // levels: { scored, title, sub } once an attempt is over
let resultIn = -1;
let resultAfterInstant = false;   // (an instant replay held the result back: show it the moment the replay ends)
let freeGoalAt = -1, freeStill = 0;
let lastMode = null;       // the mode the menu was opened from
// Stars for a goal: 1, 2 with the level's first requirement, 3 with both.
// Judged on the scoring touch (lastTouch) and the shot off it.
// (returns '' when met, else why not - shown on the result panel, user: "I did a
// volley before it bounced and it didn't count")
const PART_NAMES = { head: 'your head', torso: 'your chest', pelvis: 'your hips', thighL: 'your thigh', thighR: 'your thigh', shinL: 'your shin', shinR: 'your shin', footL: 'your foot', footR: 'your foot' };
function starMiss(c, g) {
  const t = g.touch;
  if (!c) return 'no requirement';
  if (!t) return 'no touch';
  if (c.part === 'head' && t.part !== 'head') return `off ${PART_NAMES[t.part] ?? t.part}, not your head`;
  if (c.part === 'foot' && !/^(foot|shin)/.test(t.part)) return `off ${PART_NAMES[t.part] ?? t.part}, not your foot`;
  if (c.noBounce && t.bounced) return 'it bounced before your touch';
  if (c.air && t.feetY < AIR_FOOT_Y - 0.05) return 'a foot was on the grass';   // (feetY is the soles: foot body - 0.05)
  if (c.slide && !t.slide) return 'not sliding or diving';
  if (c.oneTouch && g.touches > 1) return `${g.touches} touches`;
  if (c.minTouches && g.touches < c.minTouches) return 'first time - take a touch first';
  if (c.noDefender && g.defended) return 'the defender got a touch';
  if (c.kmh && g.kmh < c.kmh) return `${Math.round(g.kmh)} km/h`;
  return '';
}
const starMet = (c, g) => !!c && !starMiss(c, g);
const starGoal = (at) => ({ touch: sinceTouch < 3 ? lastTouch : null, touches: at?.touches ?? 1, kmh: shotMax * 3.6, defended: !!at?.defended });
function starsFor(at) {
  const [a, b] = deliveries.situation.stars ?? [];
  const g = starGoal(at);
  const A = starMet(a, g), B = A && starMet(b, g);
  return { n: 1 + (A ? 1 : 0) + (B ? 1 : 0), A, B: starMet(b, g), kmh: g.kmh, whyA: a ? starMiss(a, g) : '', whyB: b ? starMiss(b, g) : '' };
}
const starText = (n, of = 3) => '★'.repeat(n) + '☆'.repeat(of - n);
const starHtml = (n, of = 3) => '★'.repeat(n) + `<i>${'☆'.repeat(of - n)}</i>`;
// (user: "hard to see what's going on with the stars and which are complete"):
// the three stars as rows - what each needs, ticked when done. now = this
// attempt's {n} (the result panel: ✓ this time / ✓ before / ✗), else just the best.
function starRows(sit, best = 0, now = null) {
  const rows = [['★', sit.keeper ? 'Keep it out' : sit.must ? `Score it - ${sit.must.text}` : 'Score it'],['★★', sit.stars?.[0]?.text], ['★★★', sit.stars && `+ ${sit.stars[1].text}`]];
  return rows.filter((r) => r[1]).map(([s, text], i) => {
    const k = i + 1, did = !!now && now.n >= k, had = best >= k;
    const cls = did ? 'ok' : had ? 'had' : 'no';
    const why = now && !did && i > 0 ? (i === 1 ? now.whyA : now.whyA || now.whyB) : '';
    const tk = now ? (did ? '✓' : `${had ? '✓ before' : '✗'}${why ? ` · ${esc(why)}` : ''}`) : had ? '✓' : '';
    return `<div class="req ${cls}"><span class="rs">${s}</span><span>${esc(text)}</span><span class="tk">${tk}</span></div>`;
  }).join('');
}
// (user: "stats per level - look at a level and see how you do against it")
function levelStatsHtml(sit) {
  const d = stats.s.byDelivery[sit.name];
  if (!d?.played) return '<div class="lstats">No goes yet</div>';
  // (counts only kept per level since this was added - older goes show '–', not 0)
  const pc = (a, b) => (b && a != null ? ` <i>${Math.round((100 * a) / b)}%</i>` : '');
  const cell = (label, v, of) => `<span><b>${v ?? '–'}</b>${pc(v, of)}<small>${label}</small></span>`;
  // in goal: kept out, away from danger, caught, and goals prevented (xGOT faced − let in)
  if (sit.keeper) return `<div class="lstats">${[
    cell('goes', d.played), cell('kept out', d.kept ?? 0, d.played), cell('away from danger', d.safe ?? 0, d.played), cell('caught', d.caught ?? 0, d.played),
    cell('xGOT a shot', ((d.xgot ?? 0) / d.played).toFixed(2)), cell('goals prevented', fmtPlus((d.xgot ?? 0) - (d.conceded ?? 0))),
  ].join('')}</div>`;
  return `<div class="lstats">${[
    cell('goes', d.played), cell('got a touch', d.touched, d.played), d.kicks ? cell('kicks connected', `${d.kicksHit ?? 0}/${d.kicks}`) : '',
    cell('shots', d.shots), cell('on target', d.onTarget, d.shots), cell('scored', d.goals, d.played),
    d.xgShots ? cell('xG a shot', (d.xg / d.xgShots).toFixed(2)) : '', d.xgShots ? cell('goals − xG', fmtPlus((d.xgGoals ?? 0) - d.xg)) : '',
    d.saved ? cell('saved', d.saved) : '', d.defended ? cell('defender won it', d.defended) : '', d.noGoal ? cell('no goal (rule)', d.noGoal) : '',
  ].join('')}</div>`;
}
// the next star to go for on a level ('' once it has all three)
const nextStar = (sit, best) => (best >= 3 ? '' : best === 0 ? (sit.keeper ? 'keep it out' : 'score it') : best === 1 ? sit.stars?.[0]?.text : `${sit.stars?.[0]?.text} + ${sit.stars?.[1]?.text}`);
const starReqs = (sit) =>(sit.stars ? `★★ ${sit.stars[0].text} · ★★★ + ${sit.stars[1].text}` : '');

// put a level's ball in (levels and sudden death)
function playLevel(n, toast = true) {
  deliveries.index = n - 1; deliveries.custom = null;
  levelResult = null; resultIn = -1; resultAfterInstant = false;
  const sit = SITUATIONS[n - 1];
  if (!sit.keeper && controller.keeperMode) stopKeeper();
  applyDifficulty(); ball.mesh.visible = true;   // (after the warm-up: no keeper / help there)
  if (sit.keeper) {
    // in goal: a new shot each go, about as hard as the level says (keepersandbox.js planShot)
    goInGoal();
    keeperBox.level = sit.keeper;
    keeperBox.base = (Math.random() * 1e9) >>> 0;
    keeperBox.setup(0);
    keeperGo = { done: false, result: '' };
    // (first time in goal: the warm-up's IN GOAL part teaches it)
    if (!simulating && !keeperNudged && !localStorage.getItem(KEEPER_WARMUP_KEY)) { keeperNudged = true; setTimeout(() => showToast('You\'re in goal!', 'new in the WARM-UP: an IN GOAL part - Options → WARM-UP teaches the keeper moves', 4500), 2400); }
  } else {
    keeperGo = null;
    crossIn(LEVEL_READY);
  }
  if (!simulating && toast) showToast(`${gameMode === 'sudden' ? 'SUDDEN DEATH · ' : ''}Level ${n}: ${sit.name}`, `${sit.desc}${gameMode === 'levels' ? ` · ${starReqs(sit)}` : ''}`, 2200, true);
}
function startLevel(n) {
  gameMode = 'levels';
  firstTimeNudge();
  n = Math.max(1, Math.min(SITUATIONS.length, n));
  if (keeperWarmupFirst(n)) return;
  progress.level = n; saveProgress();
  playLevel(n);
}
function startSudden() {
  gameMode = 'sudden';
  firstTimeNudge();
  sudden = { level: 1, over: false };
  playLevel(1);
}
function startPractice() {
  gameMode = 'practice';
  firstTimeNudge();
  levelResult = null;
  practice = { base: (Math.random() * 1e9) >>> 0, n: 0, scored: 0, played: 0, feet: false };
  applyDifficulty(); ball.mesh.visible = true;
  playPractice(0);
}
// put practice ball n in (the same n = the same ball)
function playPractice(n) {
  practice.n = n; practice.feet = false; practice.played++;
  deliveries.custom = practiceSituation(practice.base + n);
  crossIn(LEVEL_READY + 0.35);
  if (!simulating) showToast(`Practice · ball ${n + 1}`, `${deliveries.custom.desc} · ○ next ball · □ again`, 2000, true);
}
// ↓ the ball at your feet: free play (it comes back by itself, like free play's did)
function practiceFeet() {
  practice.feet = true; freeGoalAt = -1; freeStill = 0;
  ballToFeet();
}
// (user: "goes don't automatically end, you skip to the next ball yourself - play
// one go out as long as you like... then we don't need free play"): nothing ends
// a go here - ○ / → / □ / ← / ↓ decide what comes next
function practiceStep(dt) {
  if (launchIn > 0) { holdBall(); if ((launchIn -= dt) <= 0) launchNow(); }
  if (practice.feet) freePlayStep(dt);
}
// the camera in goal: m behind the goal line, m up, × your sideways position it
// follows, where it looks (m out from the line, height), fov, the net's opacity
// (user: "a bit lower would be easier to judge" - was 4 m up, looking down at 0.6 m;
// now just over the bar, which fades while it's in the way: BAR_FADE)
// (v3, user: "closer to what the keeper sees… angle slightly to match where the ball is
// coming from": back 3.4 / up 2.5 / fov 64 before; turn = share of the ball's bearing)
// (v4, user: "the camera slides across behind you rather than tilting and spinning… the ball
// coming towards the camera, more like what the keeper would see"): turn 0 = never swings
// round; the camera slides sideways after you (side 0.9 of your x, at slideRate / s, within
// ±slideMax), always looking straight out - the sticks never turn either
const KEEPER_CAM = { back: 2.6, up: 2.15, side: 0.9, slideRate: 5, slideMax: 3.6, lookOut: 8, lookY: 1.3, fov: 70, net: 0.18, turn: 0, turnMax: 0.6, turnRate: 3 };
let keeperCamYaw = 0, keeperCamWant = 0, keeperCamX = 0;
const BODY_FADE = 0.35, BODY_FADE_NEAR = 0.1;   // the keeper's opacity while his body hides the ball; m of margin round each part
let bodyFade = 1;
const BAR_FADE = 0.3, BAR_FADE_NEAR = 0.25;   // crossbar opacity while in the way; m around it that counts
let netFaded = false;
// KEEPER SANDBOX: you in goal, a striker shoots (keepersandbox.js); the hands,
// gloves, leg blocks and the star are in keeperplayer.js (controller.keeperMode)
function keeperToLine() {
  player.reset({ x: 0, z: GOAL_Z + KEEPER_SPOT, yaw: Math.PI }); controller.reset();
  controller.heading = Math.PI; movement.momentum = 0; movement.amp = 0;
}
// you in goal (the sandbox, keeper levels 21-25, the warm-up's IN GOAL part): no AI
// keeper or defenders, the striker out front, the keeper's kit and gloves on
function goInGoal() {
  if (instant?.rp) endInstant(); else instant = null;
  if (gameMode !== 'career') wingers.dress(PLAYER_KIT);   // (career dresses them in the opposition's kit first)
  newSequence();
  deliveries.clear(); deliveries.custom = null; deliveries.attempt = null; launchIn = -1;
  keeper.setLevel(0);
  defender.setup(null); defender2.setup(null);
  wingers.show(true); wingers.men.forEach((w, i) => { if (i) for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = false; });
  if (!controller.keeperMode) {
    controller.keeperMode = true;
    wearKit(MY_KEEPER_KIT); player.setArmFrame(true); player.setGloves(true);
  }
  keeperBox.difficulty = settings.difficulty;
  keeperBox.noShots = false;   // (the warm-up's no-shot steps left it on: level 21 straight after had no shot)
  ball.mesh.visible = true;
  camSnap = true;
}
function startKeeper() {
  gameMode = 'keeper';
  keeperBox.level = null;
  goInGoal();
  keeperBox.setup(0);
  if (!simulating) showToast('PRACTICE · IN GOAL', '□ same shot · ○ / → next · ↑ kind of shot · ↓ shots off · Left stick = shuffle across · X = jump · L1 + left stick = lean that way (down = low), + hold X, let go = dive (longer = further) · △ = cancel · R1 + sticks = arms (in the air: always) · L2 / R2 = grab in (press as the ball reaches your hands = catch, let go quick = punch) · on the grass L2 / R2 = leg blocks, both = starfish · D-pad ↓ = shots off', 5000);
}
function stopKeeper() {
  keeperBox.release(); keeperBox.attacker(null); keeperBox.s = null; keeperBox.level = null; keeperBox.noShots = false; keeperGo = null;
  controller.keeperMode = false; controller.holding = false;
  wearKit(PLAYER_KIT); player.setArmFrame(false); player.setGloves(false);
  wingers.show(false);
  applyDifficulty();
}
// SCRAMBLE (scramble.js): a minute in the box, keeper + two defenders, and a new
// ball from a winger whenever the last one's dead - score as many as you can
let scramble = { time: SCRAMBLE_TIME, goals: 0, balls: 0, next: -1, over: false };
// opts (career chances): { career: true, time (s; 0 = one ball, played out till it's dead),
// diff 0-2 (their keeper and defenders), oneDef (only the one defender) }
function startScramble(opts = {}) {
  gameMode = opts.career ? 'career' : 'scramble';
  if (!opts.career) firstTimeNudge();
  if (controller.keeperMode) stopKeeper();
  levelResult = null; deliveries.custom = null;
  applyDifficulty(); ball.mesh.visible = true;
  const diff = opts.diff ?? settings.difficulty;
  if (opts.career) { keeper.setLevel(1 + diff); wearKit(teamKit()); dressDefenders(); }
  if (instant?.rp) endInstant(); else instant = null;
  const at = { x: 0, z: -4 };
  player.reset(at); controller.reset(); keeper.reset();
  controller.heading = 0; movement.momentum = 0; movement.amp = 0;
  deliveries.clear(); deliveries.attempt = null;
  const seed = (Math.random() * 1e9) >>> 0, r = rng(seed);
  scramble = { time: opts.time ?? SCRAMBLE_TIME, goals: 0, balls: 0, next: 1.2, prepared: false, over: false, endIn: -1, started: false,
    crosser: r() < 0.5 ? 0 : 1, r, seed, dead: 0, still: 0, age: 0, inside: false, vel: { x: 0, z: 0 },
    career: !!opts.career, diff, oneDef: !!opts.oneDef, single: opts.career && !opts.time };
  const [d1, d2] = scrambleDefenders(at, { target: { x: 0.5 } });
  defender.setup({ ...d1, at: { x: 0.8, z: -6.3 } }, diff);
  defender2.setup(scramble.oneDef ? null : d2, diff);
  wingers.dress(opts.career ? teamKit() : PLAYER_KIT);
  wingers.show(true); wingers.reset();
  { const c = wingers.men[scramble.crosser].home; ball.place(c.x * 0.97, BALL_R, c.z); sv.skip = 2; }
  newSequence(); seqWaiting = true;
  if (!simulating && !opts.career) showToast('GOALMOUTH SCRAMBLE', `89 minutes gone - ${SCRAMBLE_TIME} seconds to score as many as you can`, 2000);
  else if (!simulating && !cm?.next?.late) showToast('SCRAMBLE', 'the ball keeps coming back in - one goal ends it', 1600, true);
}
// the next ball: aimed near where you are now, its flight line shown straight
// away (user: 'the line appear earlier... more time to react') - the crosser's
// run-up starts WINGER_WINDUP before it goes in
function prepareScrambleBall() {
  const sc = scramble;
  const pp = player.pelvisPos;
  // (user: 'make some effort to make crosses not go in automatically'): a ball
  // whose flight - bounces and roll included - would go in untouched is picked again
  let sit;
  for (let i = 0; i < 12; i++) {
    sit = scrambleBall({ x: pp.x, z: pp.z }, sc.vel, sc.crosser, sc.r);
    deliveries.custom = sit;
    deliveries.preview();
    if (!pathGoesIn(deliveries.path)) break;
  }
  deliveries.clear(); deliveries.attempt = null;
  holdBall();
  deliveries.preview();
  sc.prepared = true; sc.ranUp = false;
}
// would this predicted flight ({t, x, y, z} points) end up in the goal by itself?
// (the line stops after a couple of bounces - from there it rolls on, slowing)
function pathGoesIn(path) {
  const inGoal = (p) => p.z < GOAL_Z - BALL_R && p.z > GOAL_Z - 2 && Math.abs(p.x) < GOAL_HALF_W && p.y < GOAL_H;
  if (!path?.length) return false;
  if (path.some(inGoal)) return true;
  const a = path[path.length - 2], b = path[path.length - 1];
  if (!a) return false;
  const dt = Math.max(1e-3, b.t - a.t), vx = (b.x - a.x) / dt, vz = (b.z - a.z) / dt, k = 0.19;
  for (let t = 0.1; t < 8; t += 0.1) {
    const e = (1 - Math.exp(-k * t)) / k, p = { x: b.x + vx * e, y: BALL_R, z: b.z + vz * e };
    if (inGoal(p)) return true;
    if (p.z < GOAL_Z - 2 || Math.abs(p.x) > 30) break;
  }
  return false;
}
// who's next, as soon as the last ball's dead (the camera turns to him at once)
// (user: "whichever attacker the ball is nearest to could be the one to cross it in next")
function nextScrambleCrosser() {
  const sc = scramble;
  sc.crosser = pickCrosser(ball.pos, sc.crosser, sc.r);
  camRedecide = true;
}
const SCRAMBLE_LINE = 1.15;   // s before the ball goes in that its flight line shows
function launchScramble() {
  const sc = scramble;
  const pp = player.pelvisPos, [d1, d2] = scrambleDefenders({ x: pp.x, z: pp.z }, deliveries.situation);
  defender.retarget(d1, sc.diff ?? settings.difficulty);
  if (!sc.oneDef) defender2.retarget(d2, sc.diff ?? settings.difficulty);
  goalCooldown = 0;
  launchNow();
  sc.balls++; sc.started = true; sc.dead = 0; sc.still = 0; sc.age = 0; sc.inside = false;
}
const SCRAMBLE_GAP = 1.0, SCRAMBLE_GAP_GOAL = 2.0;   // s after a dead ball / a goal before the next run-up (was 0.3 / 1.2)
function scrambleStep(dt) {
  const sc = scramble;
  if (sc.over) return;
  if (sc.started) sc.time = Math.max(0, sc.time - dt);   // (the clock starts with the first ball)
  // (your run, smoothed: the next ball may be put out ahead of you)
  { const v = player.parts.pelvis.body.linvel(), k = Math.min(1, dt * 4); sc.vel.x += (v.x - sc.vel.x) * k; sc.vel.z += (v.z - sc.vel.z) * k; }
  const at = deliveries.attempt;
  // 90:00 = FINAL PLAY (user: "give you the final chance even when it hits 90 so the
  // game only ends when that ball then goes out"): the ball in play - or the one on
  // its way in - plays out, and the whistle goes once it's dead (in, out, stopped, gone
  // away) or after FINAL_MAX
  if (sc.time <= 0 && !sc.final) {
    sc.final = true; sc.finalT = 0;
    // (career, user: "mid match... they should just say scramble. Last ball or final play should only be
    // for pre half time or final whistle"): nothing when a mid-match scramble's time runs out
    const n = sc.career ? cm?.next : null;
    if (!simulating && !sc.single) {
      if (!sc.career || (n?.late && cm.half === 2)) showToast('FINAL PLAY', 'last chance - the whistle goes when this ball is dead', 1800);
      else if (n?.late) showToast('LAST BALL', 'before half time - play this one out', 1800);
    }
  }
  if (sc.final && (sc.finalT += dt) > FINAL_MAX && sc.endIn < 0) sc.endIn = 0.01;
  if (sc.endIn >= 0) { if ((sc.endIn -= dt) <= 0) endScramble(); return; }
  if (sc.next >= 0) {
    if (!sc.prepared && sc.next <= SCRAMBLE_LINE) prepareScrambleBall();
    if (sc.prepared && !sc.ranUp && sc.next <= WINGER_WINDUP) { const s = deliveries.situation; wingers.runUp(sc.crosser, s.start, s.target); sc.ranUp = true; }
    if (sc.prepared) holdBall();
    if ((sc.next -= dt) <= 0) { sc.next = -1; sc.prepared = false; launchScramble(); }
    return;
  }
  // a ball in play: dead once it's in, out, stopped away from you, or gone off away from you
  let wait = -1;
  sc.age += dt;
  // (user: 'it can feel a bit relentless'): a breather between balls
  if (at?.scored) wait = SCRAMBLE_GAP_GOAL;
  else {
    const b = ball.pos, pp = player.pelvisPos, away = Math.hypot(b.x - pp.x, b.z - pp.z);
    // (a cross starts out wide, outside the 'out' lines: it only counts as out once
    // it's been in - the crosses that "randomly cancel themselves", user)
    const out = ballOut(b);
    if (!out) sc.inside = true;
    sc.dead = out && (sc.inside || sc.age > 2.5) ? sc.dead + dt : 0;
    sc.still = ball.speed < 0.5 && away > 2.5 ? sc.still + dt : 0;
    if (sc.dead > 0.3 || sc.still > 1.5 || (away > 7 && sc.age > 3.5)) wait = SCRAMBLE_GAP;
  }
  if (wait >= 0 && sc.final) { sc.endIn = at?.scored ? FINAL_GOAL_WAIT : FINAL_DEAD_WAIT; return; }   // (that was the last one)
  // (career, user: "should still end if you score... doesn't make sense if you score and then it gets crossed back in")
  if (sc.career && at?.scored) { sc.endIn = FINAL_GOAL_WAIT; return; }
  if (wait >= 0) { sc.next = Math.max(wait + WINGER_WINDUP, SCRAMBLE_LINE + 0.05); sc.prepared = false; nextScrambleCrosser(); }
}
const FINAL_MAX = 20;          // s: the final play can't go on longer than this
const FINAL_GOAL_WAIT = 1.5;   // s after a last-gasp goal before the whistle (see it go in)
const FINAL_DEAD_WAIT = 0.5;   // s after the last ball's dead
// the scoreboard clock: the minute from 89:00 to the whistle at 90:00, red and
// ticking in the last 10 s (user: 'the whole point... you're running out of time
// to score the winner, it should feel dramatic')
const sclockEl = document.getElementById('sclock'), sclockTimeEl = document.getElementById('sclockTime');
const sclockGoalsEl = document.getElementById('sclockGoals'), sclockBestEl = document.getElementById('sclockBest'), sclockStateEl = document.getElementById('sclockState');
const sclockGoalsLblEl = document.getElementById('sclockGoalsLbl'), sclockBestLblEl = document.getElementById('sclockBestLbl');
let sclockTick = -1;
function drawScrambleClock() {
  // (career: the match scoreboard while a chance is on - minute, score, momentum)
  const inCareer = (gameMode === 'career' || (MENU_PAGES.includes(gameMode) && lastMode === 'career')) && cm && cm.phase !== 'card';
  if (inCareer) {
    sclockEl.classList.remove('off');
    const sc = scramble, att = cm.phase === 'attack', n = cm.next;
    setText(sclockGoalsLblEl, career.teams[0].name.split(' ')[0].toUpperCase());
    setText(sclockTimeEl, `${n.minute}'`);
    setText(sclockGoalsEl, `${careerUs()}-${cm.them}`);
    setText(sclockBestLblEl, 'MOMENTUM');
    setText(sclockBestEl, `${Math.round((cm.mom + 1) * 50)}%`);
    const late = att && n.late && !cm.ball && !sc.single && sc.started && sc.time <= 5 && !sc.over;
    // (a scramble is just SCRAMBLE mid-match; only the late one before half time / the whistle counts down)
    const scr = !n.late ? 'SCRAMBLE' : sc.final ? (cm.half === 2 ? 'FINAL PLAY' : 'LAST BALL') : `${Math.ceil(sc.time)} S LEFT`;
    setText(sclockStateEl, att ? (cm.ball || sc.single ? 'YOUR CHANCE' : scr) : 'IN GOAL');
    sclockEl.classList.toggle('late', late); sclockEl.classList.remove('ft');
    return;
  }
  setText(sclockGoalsLblEl, 'GOALS'); setText(sclockBestLblEl, 'BEST');
  const on = gameMode === 'scramble' || (MENU_PAGES.includes(gameMode) && lastMode === 'scramble');
  sclockEl.classList.toggle('off', !on);
  if (!on) return;
  const sc = scramble, gone = Math.min(SCRAMBLE_TIME, SCRAMBLE_TIME - sc.time);
  const secs = Math.floor(gone * 60 / SCRAMBLE_TIME), clock = secs >= 60 ? '90:00' : `89:${String(secs).padStart(2, '0')}`;
  setText(sclockTimeEl, clock);
  setText(sclockGoalsEl, String(sc.goals));
  setText(sclockBestEl, String(Math.max(scrambleBest(), sc.over ? 0 : sc.goals)));
  const late = !sc.over && sc.started && sc.time <= 10, ft = sc.over || sc.endIn >= 0;
  setText(sclockStateEl, ft ? 'FULL TIME' : sc.final ? 'FINAL PLAY' : late ? 'LAST SECONDS' : sc.started ? 'LAST MINUTE' : 'GET READY');
  sclockEl.classList.toggle('late', late && !ft);
  sclockEl.classList.toggle('ft', ft);
  // a tick each of the last 10 seconds
  const left = Math.ceil(sc.time);
  if (late && !ft && gameMode === 'scramble' && left !== sclockTick && left > 0) { sclockTick = left; sound.tick(left <= 3); }
}
// your best scramble on this difficulty (before this one)
function scrambleBest() { return progress.scramble?.[settings.difficulty] || 0; }
function endScramble() {
  const sc = scramble, d = settings.difficulty;
  sc.over = true; sc.endIn = -1;
  deliveries.clear();
  if (sc.career) { careerChanceOver({ side: 'us', goals: Math.min(1, sc.goals), quality: cm?.goalQ }); return; }   // (a career chance: the match goes on)
  if (!simulating) sound.whistle(true);   // (full time)
  progress.scramble ??= [0, 0, 0];
  const was = progress.scramble[d] || 0;
  if (!simulating) { progress.scramble[d] = Math.max(was, sc.goals); saveProgress(); }
  levelResult = { scored: sc.goals > 0, stars: 0,
    title: sc.goals > was && sc.goals > 0 ? `NEW BEST! ${sc.goals} GOAL${sc.goals === 1 ? '' : 'S'}` : `${sc.goals} GOAL${sc.goals === 1 ? '' : 'S'}`,
    sub: `from ${sc.balls} ball${sc.balls === 1 ? '' : 's'} in ${SCRAMBLE_TIME} s · best ${Math.max(was, sc.goals)} (${DIFFICULTIES[d].name})` };
}
// ---------- CAREER (career.js): your club through a league season ----------
// A match is a run of chances (cm.next): yours are the scramble machinery (one ball played
// out till it's dead, or crosses coming back in until the time's up), theirs put you in goal
// (keeper-level shots / crosses, keepersandbox.js). Between them a card (the level panel):
// the minute, the score, the momentum, what's next - X plays it.
// your colours: your own (teams[0].custom, the kit maker) or the preset you picked
const myColours = () => career?.teams[0].custom ?? KITS[career?.teams[0].kit ?? 0];
const teamKit = () => ({ ...PLAYER_KIT, ...myColours() });
// ---- the kit maker (user: "let teams have secondary colours... we could also customise our own one more") ----
const KIT_COLOURS = [['white', 0xf2f2f2], ['black', 0x1d1d1d], ['grey', 0x9aa0a6], ['red', 0xd71920], ['dark red', 0x9e1b22], ['claret', 0x7a1f3d],
  ['pink', 0xf28cb8], ['orange', 0xff7a1a], ['amber', 0xfdb913], ['yellow', 0xf5d21f], ['lime', 0x9ad43a], ['green', 0x1f9a4a], ['dark green', 0x0f5a30],
  ['teal', 0x1a9c9c], ['sky blue', 0x7cc4ef], ['royal blue', 0x1f4fb4], ['navy', 0x1d2f6b], ['purple', 0x6a3bb5]];
const KIT_PARTS = [['shirt', 'Shirt'], ['pattern', 'Pattern'], ['pattern2', 'Stripe colour'], ['sleeves', 'Sleeves'], ['shorts', 'Shorts'], ['socks', 'Socks'], ['trim', 'Collar and trim']];
const presetColours = (i) => { const k = KITS[i]; return { shirt: k.shirt, pattern: k.pattern ?? 'plain', pattern2: k.pattern2 ?? (k.trim !== k.shirt ? k.trim : 0xf2f2f2), sleeves: k.sleeves ?? k.shirt, shorts: k.shorts, socks: k.socks, trim: k.trim }; };
// ←→ on a kit-maker row: the pattern cycles, the rest step round the palette
function kitStep(col, p, d) {
  if (p === 'pattern') { const i = PATTERNS.indexOf(col.pattern ?? 'plain'); col.pattern = PATTERNS[(i + d + PATTERNS.length) % PATTERNS.length]; }
  else col[p] = stepColour(col[p] ?? (p === 'pattern2' ? 0xf2f2f2 : col.shirt), d);
}
const kitVal = (k, p) => (p === 'pattern' ? (k.pattern ?? 'plain') : `${swatch(k[p] ?? k.shirt)} ${colourName(k[p] ?? k.shirt)}`);
// (←→ steps round the palette, from the nearest colour to the one it has now)
function stepColour(v, d) {
  const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255], a = rgb(v);
  let best = 0, bd = 1e9;
  KIT_COLOURS.forEach(([, c], i) => { const b = rgb(c), dd = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; if (dd < bd) { bd = dd; best = i; } });
  const n = KIT_COLOURS.length;
  return KIT_COLOURS[bd > 0 ? best : (best + d + n) % n][1];   // (not one of ours: first press = the nearest)
}
const colourName = (v) => KIT_COLOURS.find(([, c]) => c === v)?.[0] ?? colourName(stepColour(v, 1));   // (a ready-made kit's own shade: the nearest one's name)
const swatch = (v) => `<span class="sw" style="background:#${v.toString(16).padStart(6, '0')}"></span>`;
const kitSwatches = (k) => KIT_PARTS.filter(([p]) => p !== 'pattern' && (p !== 'pattern2' || (k.pattern ?? 'plain') !== 'plain')).map(([p]) => swatch(k[p] ?? k.shirt)).join('') + ((k.pattern ?? 'plain') !== 'plain' ? ` ${k.pattern}` : '');
// rows of the kit maker (sel = which part is picked, -1 = none)
const kitRowsHtml = (k, sel) => KIT_PARTS.map(([p, label], i) => `<div class="opt kitrow${sel === i ? ' sel' : ''}">${label} <b>◂ ${kitVal(k, p)} ▸</b></div>`).join('');
let careerKitEd = null;   // the club page's kit maker: { col, row } (row KIT_PARTS.length = save)
let careerNew = { name: 0, kit: 0, row: 0, col: null }, careerResetArm = false, careerShown = '', careerSel = 0;
// (user: "upgrades... slowly make your striker better"): the club's upgrades on the player -
// role 'att' up front, 'gk' in goal, null = the standard player (outside career)
let careerAttrsOn = false, careerTrigLock = false;
function careerAttrs(role) {
  const D = DEFAULT_ATTRIBUTES, A = ATTRIBUTES, u = (k) => (career && role ? upLevel(career, k) : 0);
  const aj = role === 'att' ? u('att.jump') : role === 'gk' ? u('gk.jump') : 0;
  // (10 levels now, half a step each - the same at the top: user, "make the upgrading slower")
  A.jumpPower = D.jumpPower * (1 + 0.02 * aj);
  A.runningJumpPower = D.runningJumpPower * (1 + 0.02 * aj);
  A.kickPower = D.kickPower * (1 + 0.025 * (role === 'att' ? u('att.kick') : 0));
  const pace = 1 + 0.02 * (role === 'att' ? u('att.pace') : 0);
  A.jogSpeed = D.jogSpeed * pace; A.sprintSpeed = D.sprintSpeed * pace; A.acceleration = D.acceleration * pace;
  // (striker Agility: side / back steps up to forward speed, turns and air rotation +2% a level)
  const ag = role === 'att' ? u('att.agility') : 0;
  A.footwork = D.footwork + 0.1 * ag; A.agility = D.agility * (1 + 0.02 * ag); A.airControl = D.airControl * (1 + 0.025 * ag);
  A.keeperDive = 1 + 0.025 * (role === 'gk' ? u('gk.dive') : 0);
  A.keeperRecover = 1 + 0.05 * (role === 'gk' ? u('gk.recover') : 0);   // (get up quicker)
  A.keeperAgility = 1 + 0.035 * (role === 'gk' ? u('gk.agility') : 0);   // (side / back steps)
  // (user: "catching is slightly too easy… with no upgrades it should be a bit harder, then easier as you get better"):
  // in career the catch window starts at 0.75 of the usual and Handling adds 0.07 a level (1.45 maxed)
  keeperBox.catchK = role === 'gk' ? 0.75 + 0.07 * u('gk.catch') : 1;
  careerAttrsOn = !!role;
}
function startCareerMatch() {
  if (!career || seasonOver(career)) return;
  cm = newMatch(career); cm.phase = 'card';
  cm.pWin = matchOdds(career, cm).win;   // (giant killer: a win the bookies gave you < 25%)
  gameMode = 'career';
  careerPark();
  const opp = career.teams[cm.opp];
  if (!simulating) showToast(cm.euro ? `EUROPE · ${EURO_ROUNDS[cm.stage].toUpperCase()} vs ${opp.name}` : `${cm.home ? 'HOME' : 'AWAY'} vs ${opp.name}`, `${cm.euro ? (cm.neutral ? 'the final, on neutral ground' : cm.home ? 'at home' : 'away') : `matchday ${career.round + 1}`} · the bookies: ${oddsText()}`, 3000);
}
// between chances: everyone off, you in your kit
function careerPark() {
  if (controller.keeperMode) stopKeeper();
  wearKit(teamKit());
  defender.setup(null); defender2.setup(null); wingers.show(false); boxAtt.show(false); boxDef.show(false);
  deliveries.clear(); deliveries.custom = null; deliveries.attempt = null; launchIn = -1;
  levelResult = null;
  if (cm) cm.ball = null;
}
const oppLevel = (t) => (t.str < 0.3 ? 'an easy side' : t.str < 0.55 ? 'a decent side' : t.str < 0.75 ? 'a strong side' : 'one of the best');
// a club's stars out of 5 (half stars), drawn as gold over grey (CSS .stars)
const starsNow = (i) => starsOf(clubRating(career, i));
const clubStars = (n) => `<span class="stars" title="${n} out of 5"><i style="width:${n * 20}%"></i></span>`;
// the ground for this moment of a career: { name, shirt, trim, level } (null = the normal stadium)
// - yours (your stadium upgrade) at home and on the club page, theirs away (bigger for better clubs)
let venueShown = '';
function careerGround() {
  const inCareer = gameMode === 'career' || gameMode === 'careerhub' || (MENU_PAGES_CAREER.includes(gameMode) && (lastMode === 'career' || lastMode === 'careerhub'));
  if (!career || !inCareer) return null;
  if (cm && !cm.home) {
    const t = career.teams[cm.opp], k = t.colours ?? KITS[t.kit ?? 0];
    return { name: t.name, shirt: k.shirt, trim: k.trim, level: Math.max(1, Math.min(5, Math.round((t.str - 0.3) / 0.13))) };
  }
  const k = myColours();
  return { name: career.teams[0].name, shirt: k.shirt, trim: k.trim, level: upLevel(career, 'club.stadium') };
}
const MENU_PAGES_CAREER = ['menu'];
const clubStarText = (n) => `${'★'.repeat(Math.floor(n))}${n % 1 ? '½' : ''}`;
// X on the card: the next chance (or the second half / full time)
function careerContinue() {
  const n = cm.next;
  if (n.event === 'half') { secondHalf(cm, career); if (!simulating) showToast('SECOND HALF', `${cm.us}-${cm.them} · X when you're ready`, 1600); return; }
  // (user: "playable pens"): a level European tie goes to a shootout you play - your kicks at their keeper,
  // theirs with you in goal; 5 each, then sudden death (penStep / penResult)
  if (n.event === 'full' && cm.euro && cm.us === cm.them && !cm.pens?.done) {
    if (!cm.pens) { cm.pens = { us: [], them: [], turn: 'us', done: false, won: null }; if (!simulating) showToast('PENALTIES', 'level after 90 - five each, then sudden death · X to take the first', 2400); return; }
    playPen(); return;
  }
  if (n.event === 'full') {
    const starsBefore = starsNow(0);
    const fr = finishRound(career, cm.us, cm.them, cm.pens?.won), euro = fr?.euro ? fr : null;
    // (money for upgrades: by the result, goals, clean sheets, wonder goals; prize money at the end of the season - more with a bigger stadium)
    const stadium = upLevel(career, 'club.stadium');
    // (fans: the result, goals, your celebrations, the fan zone - then the money goes by how happy they are)
    const fansBefore = career.fans ?? FANS.start, fd = fanChange(career, cm);
    career.fans = Math.round((fansBefore + fd) * 10) / 10;
    const earned = matchMoney(cm.us, cm.them, cm.wonders ?? 0, stadium, career.fans);
    careerFullTimeAchievements(fansBefore);
    career.money = (career.money ?? 0) + earned;
    let prize = 0;
    if (euro) { prize = euro.prize; career.money += prize; if (euro.won && euro.stage === EURO_ROUNDS.length - 1) earn('euroWin'); if (euro.won) earn('euroWin1'); }
    else if (seasonOver(career)) { prize = seasonPrize(career.history.at(-1).pos, leagueCount(career), stadium); career.money += prize; }
    const starsAfter = starsNow(0);
    if (!simulating && starsAfter !== starsBefore) setTimeout(() => showToast(starsAfter > starsBefore ? 'YOUR RATING IS UP' : 'YOUR RATING HAS DROPPED', `${clubStarText(starsBefore)} → ${clubStarText(starsAfter)} - from your results`, 2600), 3300);
    saveCareer(career);
    const res = cm.us > cm.them ? 'WON' : cm.us < cm.them ? 'LOST' : 'DREW';
    const euroTxt = euro ? ` · ${euro.pens ? euro.pens + ' - ' : ''}${euro.won ? (euro.stage === EURO_ROUNDS.length - 1 ? 'CHAMPIONS OF EUROPE!' : `through to the ${EURO_ROUNDS[euro.stage + 1]}`) : `out of Europe in the ${EURO_ROUNDS[euro.stage]}`}` : '';
    if (!simulating) { showToast(`FULL TIME - ${res} ${cm.us}-${cm.them}`, `vs ${career.teams[cm.opp].name}${euroTxt} · +£${earned}m${prize ? ` · ${euro ? 'European' : 'season'} prize +£${prize}m` : ''} to spend on upgrades · fans ${Math.round(career.fans)}% (${fd >= 0 ? '+' : ''}${fd.toFixed(1)})`, 3200); if (cm.us > cm.them) sound.cheer(); }
    cm = null; gameMode = 'careerhub'; careerShown = ''; careerSel = 0;
    return;
  }
  playCareerChance();
}
// the opposition's kit (never the same as yours)
// (the nickname clubs carry their own colours, their change kit if it clashes with yours)
const oppKit = () => {
  const t = career.teams[cm.opp], mine = myColours();
  if (!t.colours) { const k = t.kit ?? 0; return { ...PLAYER_KIT, ...pickKit(KITS[k], KITS[(k + 1) % KITS.length], mine) }; }
  // (home, else their change kit, else a third kit - whichever doesn't clash: career.js kitClashScore)
  return { ...PLAYER_KIT, ...pickKit(t.colours, t.away, mine) };
};
// their real (AI) defenders in their colours too
const dressDefenders = () => { const k = oppKit(), c = { shirt: k.shirt, pattern: k.pattern ?? 'plain', pattern2: k.pattern2, sleeves: k.sleeves ?? k.shirt, shorts: k.shorts, socks: k.socks, trim: k.trim }; defender.dress({ ...defender.kit, ...c }); defender2.dress({ ...defender2.kit, ...c }); };
// "Test FC 7/4 · draw 12/5 · London Red 6/4"
const oddsText = (f = cm) => { const o = matchOdds(career, f); return `${career.teams[0].name} ${fracOdds(o.win)} · draw ${fracOdds(o.draw)} · ${career.teams[f.opp].name} ${fracOdds(o.lose)}`; };
// your score as it stands (a goal in the chance being played counts at once)
const careerUs = () => cm.us + (cm.phase === 'attack' ? (cm.ball ? (deliveries.attempt?.scored ? 1 : 0) : Math.min(1, scramble.goals)) : 0);
function playCareerChance() {
  const ch = cm.next;
  cm.goalQ = null; cm.ball = null;
  boxAtt.show(false); boxDef.show(false);
  // (user: "accidentally falling over straight away as an attacker because I'm still pressing
  // L2 and R2 from catching"): buttons still held from the last chance count as let go until
  // they've been released (careerTrigLock, the input branch)
  careerTrigLock = true;
  careerAttrs(ch.side === 'us' ? 'att' : 'gk');
  if (ch.side === 'us') {
    cm.phase = 'attack';
    if (ch.kind === 'scramble') startScramble({ career: true, time: ch.time, diff: ch.diff, oneDef: ch.diff === 0 });
    else startCareerBall(ch);
  } else {
    cm.phase = 'defend';
    gameMode = 'career';
    wingers.dress(oppKit());   // (their crosser / striker)
    goInGoal();
    // (user: "facing a lot of knuckle shots... normal shots with big diving saves are more fun"):
    // no knucklers, a mild curler now and then, mostly shots you can dive for
    // (batch 4, user: "still finding it very hard to save... knuckle or curve or visibility
    // blocked - you might be underestimating the difficulty"): no swerve at all, slower shots
    keeperBox.level = ch.kind === 'cross' ? { cross: ch.cross, ...KEEPER_CROSS[ch.cross], xgot: ch.band, ready: 0.8 }
      : ch.kind === 'rebound' ? { d: [6, 9.5], ang: [-0.6, 0.6], speed: [13, 18], xgot: ch.band, ready: 0.6, kind: 'rebound' }
      : { d: [12, 24], ang: [-0.55, 0.55], speed: [14, ch.band[1] > 0.5 ? 28 : 23], y: [0.25, 2.0], xgot: ch.band, curve: null, kind: 'shot' };   // (a worldie: up to 28 m/s)
    keeperBox.base = (Math.random() * 1e9) >>> 0;
    keeperBox.setup(0);
    cm.def = { done: false, wait: 0, rebound: false, cleared: false, since: 0 };
    placeBoxMen(keeperBox.s);
  }
}
// your chance, level-style (user: "proper headers and longer shots more like the levels, they
// don't all need two defenders and lots of rebounds"): a real level's delivery now and then (by
// how hard the chance is), else a practice one (practice.js) - one defender at most, played out
// until it's in or dead (careerBallStep)
const CAREER_LEVELS = [[0, 10], [3, 20], [8, 30]];   // level index ranges by chance difficulty (keeper levels skipped)
const CAREER_DEF = [0.2, 0.45, 0.7];                 // practice balls: chance of a defender
function startCareerBall(ch) {
  if (controller.keeperMode) stopKeeper();
  gameMode = 'career';
  levelResult = null; applyDifficulty(); ball.mesh.visible = true;
  wearKit(teamKit());
  const { sit, r } = pickCareerSit(ch);
  deliveries.custom = sit;
  cm.ball = { dead: 0, still: 0, end: -1, inside: false, desc: sit.desc, win: CAREER_WINDOW[ch.diff] * (ch.kind === 'counter' ? 1.3 : 1), closing: null };
  crossIn(LEVEL_READY + 0.6);
  keeper.setLevel(1 + ch.diff);
  dressDefenders();
  defender.setup(sit.defender ?? null, ch.diff);
  const how = placeAttackMen(sit, r, ch);
  if (!simulating) showToast(ch.kind === 'counter' ? 'COUNTER-ATTACK' : 'YOUR CHANCE', `${sit.desc} · xG ${ch.xg.toFixed(2)}` + (how ? ` · ${how}` : ''), 1800, true);
}
// the ball for one of your chances - picked once (the card shows its xG before you play it)
function pickCareerSit(ch) {
  if (ch.sit) return { sit: ch.sit, r: ch.r };
  const r = rng(ch.seed ?? (Math.random() * 1e9) >>> 0);
  const [lo, hi] = CAREER_LEVELS[ch.diff];
  const pool = SITUATIONS.filter((s, i) => !s.keeper && i >= lo && i < hi);
  // (user: "quite a few chances go in with no touch from me... we don't want too many crosses
  // heading in anyway"): a ball whose flight would go in by itself is picked again
  let sit;
  for (let i = 0; i < 10; i++) {
    if (ch.kind !== 'counter' && r() < 0.4 && pool.length) {
      const p = pool[Math.floor(r() * pool.length)];
      sit = { ...p, name: 'Career', desc: p.name.toLowerCase(), window: 99, must: undefined };
    } else sit = { ...practiceSituation(Math.floor(r() * 1e9), { defender: ch.kind === 'counter' ? 0 : CAREER_DEF[ch.diff] }), name: 'Career' };
    deliveries.custom = sit;
    deliveries.preview();
    if (!pathGoesIn(deliveries.path)) break;
  }
  deliveries.clear(); deliveries.attempt = null; deliveries.custom = null;
  ch.sit = sit; ch.r = r; ch.xg = sitXg(sit);
  return { sit, r };
}
// the xG of a delivery taken first time where it arrives: header above 1.3 m, a volley off the grass,
// else a foot shot; a defender in it costs about what one in the way does (chanceXg's own terms)
function sitXg(sit) {
  const T = sit.target, y = T.y ?? 0;
  const t = { part: y > 1.3 ? 'head' : 'foot', air: !sit.ground && y > 0.3, feetY: 0 };
  let x = chanceXg(T, t);
  if (sit.defender) { const lg = Math.log(x / (1 - x)) + XG.block * 0.6; x = Math.max(XG.min, 1 / (1 + Math.exp(-lg))); }
  return x;
}
// (user: "feel a bit unrealistic with no defenders... the odd defender or other attacker around
// mostly for visuals... the defender behind you running back... as if you've been played
// through on goal... lots of variance"): your teammates (boxAtt, your kit) and their defenders
// (boxDef, their kit) round the chance - off the ball's path in, ball-only colliders
const CAREER_WINDOW = [3.6, 3.0, 2.5];   // s after the ball arrives before a defender closes you down
const RUN_BACK = 5.3, TEAM_RUN = 4;      // m/s: a defender chasing back, a teammate's run
function placeAttackMen(sit, r, ch) {
  boxAtt.dress(teamKit()); boxDef.dress(oppKit());
  boxAtt.ghost = true;   // (your teammates never block your shot - and they move out of its way, teammatesOutOfLane)
  boxAtt.show(true); boxDef.show(true);
  const T = sit.target, S = sit.start, P = sit.player, G = { x: 0, z: GOAL_Z };
  const segD = (p, a, b) => {
    const vx = b.x - a.x, vz = b.z - a.z, l2 = vx * vx + vz * vz || 1;
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / l2));
    return Math.hypot(a.x + vx * u - p.x, a.z + vz * u - p.z);
  };
  const taken = [P, T];
  const clear = (p, gap = 1.3) => segD(p, S, T) > 0.9 && taken.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > gap) && Math.abs(p.x) < 12 && p.z > GOAL_Z + 1.5 && p.z < 14;
  // (the shooting lane: from the arrival spot to the goal mouth)
  const inLane = (p) => segD(p, T, { x: -GOAL_HALF_W, z: GOAL_Z }) < 1 || segD(p, T, { x: GOAL_HALF_W, z: GOAL_Z }) < 1 || segD(p, T, G) < 1;
  const find = (gen, ok) => { for (let k = 0; k < 40; k++) { const p = gen(); if (ok(p)) return p; } return null; };
  const hide = (w) => { w.off = true; for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = false; };
  const put = (w, p, to = null, speed) => {
    // (visible again: they were all hidden first - forgetting this left "invisible defenders", user)
    w.off = false; for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = true;
    w.x = p.x; w.z = p.z; w.stand = to ?? p; w.home = { ...w.home, ...(to ?? p) }; w.speed = to ? speed : undefined;
    w.kick = -1; w.hit = -1; w.act = null; w.look = { x: T.x, z: T.z }; w.yaw = Math.atan2(T.x - p.x, T.z - p.z); taken.push(to ?? p);
  };
  boxAtt.men.forEach(hide); boxDef.men.forEach(hide);
  const u = (a, b) => a + (b - a) * r();
  const how = [];
  let di = 0;
  // played through: a defender chasing back from behind you (towards goal, goal-side of the ball)
  const through = ch.kind === 'counter' || r() < 0.35;
  if (through) {
    const back = find(() => ({ x: P.x + u(-2, 2), z: P.z + u(2.5, 4.5) }), (p) => clear(p, 1.6));
    if (back) {
      const d = Math.hypot(G.x - T.x, G.z - T.z) || 1, k = Math.min(2.2, d * 0.4);
      const to = { x: T.x + (G.x - T.x) / d * k + u(-0.8, 0.8), z: T.z + (G.z - T.z) / d * k };
      put(boxDef.men[di++], back, to, RUN_BACK * (0.9 + 0.1 * ch.diff));
      how.push('a defender chasing back');
    }
  }
  // a covering defender or two round the box, now and then one in the lane further back
  const nDef = Math.min(boxDef.men.length - di, (ch.diff >= 1 ? 1 : 0) + (r() < 0.6 ? 1 : 0));
  for (let i = 0; i < nDef; i++) {
    const lane = i === 0 && r() < 0.3;
    const p = find(() => ({ x: u(-7, 7), z: GOAL_Z + u(2.5, 11) }), (q) => clear(q) && (lane ? inLane(q) && Math.hypot(q.x - T.x, q.z - T.z) > 3.5 : !inLane(q)));
    if (p) { put(boxDef.men[di++], p); if (lane) how.push('a defender covering'); }
  }
  // teammates making runs into the box (away from the ball, so they don't get in your way)
  const nAtt = r() < 0.25 ? 0 : r() < 0.6 ? 1 : 2;
  for (let i = 0; i < nAtt; i++) {
    const p = find(() => ({ x: u(-8, 8), z: GOAL_Z + u(5, 14) }), (q) => clear(q) && !inLane(q));
    const to = p && find(() => ({ x: u(-4, 4), z: GOAL_Z + u(2.5, 7) }), (q) => clear(q, 2) && !inLane(q) && segD(q, p, p) > 1);
    if (p && to) put(boxAtt.men[i], p, to, TEAM_RUN * u(0.8, 1.1));
  }
  // (always someone to close you down if you dawdle)
  if (!boxDef.men.some((w) => !w.off)) {
    const p = find(() => ({ x: u(-7, 7), z: GOAL_Z + u(2.5, 11) }), (q) => clear(q) && !inLane(q));
    if (p) put(boxDef.men[0], p);
  }
  return how.join(', ');
}
function careerBallStep(dt) {
  const cb = cm.ball;
  if (launchIn > 0) { holdBall(); if ((launchIn -= dt) <= 0) launchNow(); return; }
  const at = deliveries.attempt;
  if (!at) return;
  if (cb.end >= 0) { if ((cb.end -= dt) <= 0) careerChanceOver({ side: 'us', goals: at.scored ? 1 : 0, quality: cm.goalQ }); return; }
  if (at.scored) { cb.end = FINAL_GOAL_WAIT; return; }
  if (defender.won) { cb.end = DEAD_WAIT_CAREER; return; }
  const sit = deliveries.situation, b = ball.pos, pp = player.pelvisPos, away = Math.hypot(b.x - pp.x, b.z - pp.z);
  const arrived = at.t > sit.T;
  // (out: the scramble's lines, but a ball out at the edge of the box is still in play)
  const out = ballOut(b) && !(b.z > 4 && b.z < 9 && Math.abs(b.x) < 10.5);
  if (!out) cb.inside = true;
  cb.dead = out && (cb.inside || at.t > 2.5) ? cb.dead + dt : 0;
  cb.still = arrived && ball.speed < 0.5 && away > 2.5 ? cb.still + dt : 0;
  if (cb.dead > 0.3 || cb.still > 1.2 || (arrived && away > 7 && at.t > sit.T + 2) || at.t > sit.T + 9) { cb.end = 0.5; return; }
  // (user: "the ones with no defenders and unlimited time are a little too easy and unrealistic"):
  // CAREER_WINDOW s after it arrives, the nearest of their men comes and takes it off you -
  // unless your shot is already on its way
  const shotLive = sinceTouch < 1.2 && ball.speed > 5;
  const left = sit.T + cb.win - at.t;
  if (left < 1.1 && !shotLive && b.z > GOAL_Z) {
    if (!cb.closing) {
      let best = null, bd = 1e9;
      for (const w of boxDef.men) if (!w.off) { const d = Math.hypot(w.x - b.x, w.z - b.z); if (d < bd) { bd = d; best = w; } }
      cb.closing = best ?? 'none';
    }
    const w = cb.closing;
    if (w !== 'none') {
      w.home = { ...w.home, x: b.x, z: b.z }; w.speed = 6.5;
      if (Math.hypot(w.x - b.x, w.z - b.z) < 0.6 && b.y < 1.2 && w.hit < 0) {
        w.hit = 0;
        const sx = Math.sign(b.x) || 1;
        ball.body.setLinvel({ x: sx * (4 + Math.random() * 3), y: 4, z: 9 + Math.random() * 3 }, true);
        cb.end = 0.8;
        if (!simulating) showToast('Closed down', 'the defender got to it - be quicker next time');
        return;
      }
    }
    if (left < -0.8) { cb.end = 0.3; if (!simulating) showToast('Closed down', 'you took too long'); }
  }
}
const DEAD_WAIT_CAREER = 0.8;
// their attackers + your defenders in the box for a shot / cross at you: just off the ball's
// lines (the ball can hit them - Wingers.addBodies), round the penalty spot
// (user: "your defender always seems to clear it away and their attackers never seem to rebound
// it"): attackers read it first (wider range, quicker), defenders react `defWait` s later
const BOX_CHASE = { range: 5, attRange: 7.5, att: 6.2, def: 4.6, defWait: 0.35, reach: 0.55, maxY: 1.35, maxSpeed: 16 };
function placeBoxMen(s) {
  if (!s) return;
  boxAtt.ghost = false;   // (in goal they're their attackers: real to the ball)
  boxAtt.dress(oppKit()); boxDef.dress(teamKit());
  // (kept well off the ball's lines and the line from where it's struck to the middle of the
  // goal - they blocked your view of the shot too often, user)
  const lines = [[s.spot, s.cross ? s.cross.at : s.target]];
  if (s.cross) lines.push([s.cross.at, s.target]);
  const from = s.cross ? s.cross.at : s.spot;
  lines.push([from, { x: 0, z: GOAL_Z }]);
  const segD = (p, [a, b]) => {
    const vx = b.x - a.x, vz = b.z - a.z, l2 = vx * vx + vz * vz || 1;
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / l2));
    return Math.hypot(a.x + vx * u - p.x, a.z + vz * u - p.z);
  };
  const taken = [];
  // (user: "okay if they sometimes block the line of sight, that's just realistic": they may stand
  // between you and the shooter, just not right on the ball's path - it would hit them)
  const ok = (p) => lines.every((L) => segD(p, L) > 1.4) && Math.hypot(p.x - s.spot.x, p.z - s.spot.z) > 2.5
    && p.z > GOAL_Z + 3 && taken.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 1.2);
  const look = s.cross ? s.cross.at : s.spot;
  const put = (w, p) => { w.home = { ...w.home, x: p.x, z: p.z }; w.stand = { x: p.x, z: p.z }; w.x = p.x; w.z = p.z; w.speed = undefined; w.kick = -1; w.hit = -1; w.act = null; w.look = { x: look.x, z: look.z }; w.yaw = Math.atan2(look.x - p.x, look.z - p.z); taken.push(p); };
  const n = 2 + (Math.random() < 0.6 ? 1 : 0);
  boxAtt.show(true); boxDef.show(true);
  boxAtt.men.forEach((w, i) => {
    let p = null;
    for (let k = 0; k < 40 && !p; k++) { const c = { x: (Math.random() * 2 - 1) * 6, z: GOAL_Z + 4 + Math.random() * 8 }; if (ok(c)) p = c; }
    if (!p || i >= n) { for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = false; w.off = true; return; }
    w.off = false; put(w, p);
    // a defender marking him (goal-side), if there's room
    const d = boxDef.men[i];
    let q = null;
    for (let k = 0; k < 20 && !q; k++) { const c = { x: p.x * 0.85 + (Math.random() - 0.5) * 0.8, z: p.z - 0.8 - Math.random() * 0.6 }; if (ok(c)) q = c; }
    if (q) { d.off = false; put(d, q); } else { d.off = true; for (const m of [d.body, ...d.legs, ...d.arms]) m.visible = false; }
  });
  boxDef.men.forEach((d, i) => { if (i >= n) { d.off = true; for (const m of [d.body, ...d.legs, ...d.arms]) m.visible = false; } });
  // (user: "occasionally there's no defenders at all so they have infinite time on rebounds"): there's
  // always one of yours - if no marker found room, one goes wherever fits, the rules loosened step by step
  if (!boxDef.men.some((w) => !w.off)) {
    const d = boxDef.men[0];
    for (const gap of [1.2, 0.9, 0.6, 0]) {
      let q = null;
      for (let k = 0; k < 40 && !q; k++) {
        const c = { x: (Math.random() * 2 - 1) * 6, z: GOAL_Z + 3 + Math.random() * 7 };
        if (lines.every((L) => segD(c, L) > gap) && taken.every((t) => Math.hypot(t.x - c.x, t.z - c.z) > 1.2) && Math.hypot(c.x - s.spot.x, c.z - s.spot.z) > 2.5) q = c;
      }
      if (q) { d.off = false; for (const m of [d.body, ...d.legs, ...d.arms]) m.visible = true; put(d, q); break; }
    }
  }
}
// a loose ball after you've got a hand to it: the nearest men go for it; an attacker who gets
// there first shoots (once a chance), a defender clears it
function careerBoxStep(dt, s, d) {
  if (!boxAtt.on || !s?.launched) return;
  const b = ball.pos, bv = ball.body.linvel();
  const loose = s.touched && !keeperBox.holding && s.result !== 'GOAL' && s.result !== 'CAUGHT!' && !d.cleared
    && b.z > GOAL_Z + 0.3 && b.y < 2.5 && ball.speed < BOX_CHASE.maxSpeed;
  d.looseT = loose ? (d.looseT ?? 0) + dt : 0;
  const men = [...boxAtt.men.filter((w) => !w.off).map((w) => [w, 'att']), ...boxDef.men.filter((w) => !w.off).map((w) => [w, 'def'])];
  // (the nearest of yours always goes for a loose ball, however far: one 5 m+ away used to leave it there for ever)
  let nearDef = null, nd = 1e9;
  for (const [w, side] of men) if (side === 'def') { const dd = Math.hypot(b.x - w.x, b.z - w.z); if (dd < nd) { nd = dd; nearDef = w; } }
  for (const [w, side] of men) {
    const aim = { x: b.x + bv.x * 0.25, z: b.z + bv.z * 0.25 }, dist = Math.hypot(b.x - w.x, b.z - w.z);
    const goes = side === 'att' ? !d.rebound && dist < BOX_CHASE.attRange : (dist < BOX_CHASE.range || w === nearDef) && d.looseT > BOX_CHASE.defWait;
    if (loose && goes) { w.home = { ...w.home, ...aim }; w.speed = BOX_CHASE[side]; }
    else { w.home = { ...w.home, ...w.stand }; w.speed = undefined; w.look = { x: b.x, z: b.z }; }
    if (!loose || dist > BOX_CHASE.reach || b.y > BOX_CHASE.maxY || w.hit >= 0 || (side === 'def' && d.looseT < BOX_CHASE.defWait)) continue;
    w.hit = 0;
    if (side === 'att' && !d.rebound) {
      // the rebound: at goal, somewhere between the posts (he's off balance: not always on target)
      d.rebound = true; d.since = 0;
      const G = keeperBox.goal, tx = (Math.random() * 2 - 1) * (G.halfW + 0.4), ty = 0.2 + Math.random() * 1.5;
      const head = b.y > 0.9, sp = head ? 9 + Math.random() * 4 : 13 + Math.random() * 6;
      const dx = tx - b.x, dz = G.z - b.z, dist2 = Math.hypot(dx, dz), T = dist2 / sp;
      ball.body.setLinvel({ x: dx / T, y: (ty - b.y) / T + 4.9 * T, z: dz / T }, true);
      if (s.result === 'SAVED!' && s.safe == null) s.safe = false;   // (it was in danger after all)
      s.resultT = 0;
      if (!simulating) { sound.kick?.(sp); showToast('REBOUND!', head ? 'he heads it back at goal' : 'he follows it in'); }
    } else if (side === 'def') {
      d.cleared = true;
      const sx = Math.sign(b.x) || 1;
      ball.body.setLinvel({ x: sx * (5 + Math.random() * 4), y: 7 + Math.random() * 2, z: 12 + Math.random() * 4 }, true);
      if (s.result === 'SAVED!' && s.safe == null) { s.safe = true; keeperBox.tally.safe++; }
      if (!simulating) showToast('Cleared!', 'your defender hacks it away');
    }
  }
  boxSeparate(men.map(([w]) => w));
}
// (user: "our defender and their attacker sort of glitch inside each other and flash lots when they're in
// the same spot"): two men chasing the same ball ran into the same spot - they're kept BOX_SEP apart
const BOX_SEP = 0.7;
function boxSeparate(men) {
  for (let i = 0; i < men.length; i++) for (let j = i + 1; j < men.length; j++) {
    const a = men[i], c = men[j], dx = c.x - a.x, dz = c.z - a.z, dd = Math.hypot(dx, dz);
    if (dd >= BOX_SEP) continue;
    const ux = dd > 1e-3 ? dx / dd : 1, uz = dd > 1e-3 ? dz / dd : 0, push = (BOX_SEP - dd) / 2;
    a.x -= ux * push; a.z -= uz * push; c.x += ux * push; c.z += uz * push;
  }
}
// (user: "my own players keep blocking my shots... make them a bit smarter so they get out the way"):
// on your chances, a teammate in the lane from where you'll shoot (the ball once it's near you, else
// you) to the goal mouth - the posts' wedge + LANE_CLEAR - side-steps out of it at LANE_RUN m/s.
// (His body no longer stops the ball either: boxAtt.ghost.)
const LANE_CLEAR = 1.3, LANE_RUN = 5.5;
function teammatesOutOfLane() {
  const pp = player.pelvisPos, b = ball.pos;
  const from = Math.hypot(b.x - pp.x, b.z - pp.z) < 3 ? { x: b.x, z: b.z } : { x: pp.x, z: pp.z };
  const gx = 0 - from.x, gz = GOAL_Z - from.z, L = Math.hypot(gx, gz) || 1, ux = gx / L, uz = gz / L;
  for (const w of boxAtt.men) {
    if (w.off || w.act || !w.body.visible) continue;
    const rx = w.x - from.x, rz = w.z - from.z, along = rx * ux + rz * uz, side = rx * -uz + rz * ux;
    if (along < -0.5 || along > L + 0.5) continue;   // behind you / past the goal line
    const need = GOAL_HALF_W * Math.max(0, Math.min(1, along / L)) + LANE_CLEAR;
    if (Math.abs(side) >= need) continue;
    const sg = Math.sign(side) || (w.x >= from.x ? 1 : -1), to = need + 0.4;
    const p = { x: from.x + ux * along - uz * sg * to, z: from.z + uz * along + ux * sg * to };
    w.home = { ...w.home, x: p.x, z: p.z }; w.stand = p; w.speed = LANE_RUN;
  }
}
function careerStep(dt) {
  if (!cm) return;
  if (celeb) { celebStep(dt); return; }
  if (cm.phase === 'attack' && boxAtt.on) teammatesOutOfLane();
  if (cm.phase === 'attack') { if (cm.ball) careerBallStep(dt); else scrambleStep(dt); }
  else if (cm.phase === 'defend') {
    keeperBox.step(dt);
    const s = keeperBox.s, d = cm.def;
    if (!s) return;
    careerBoxStep(dt, s, d);
    d.since += dt;
    // (after a rebound: give it time to go in / be saved before calling it)
    const settled = keeperSettled(s) && (!d.rebound || s.result === 'GOAL' || d.since > 1.8);
    if (s.result && !s.recDone && settled) keeperRecords(s);
    if (!d.done && s.result && settled) { d.done = true; d.wait = RESULT_DELAY; }
    if (d.done && (d.wait -= dt) <= 0) careerChanceOver({ side: 'them', result: s.result, xg: s.xg ?? 0, safe: s.safe || d.cleared, claimed: !!s.cross?.claimed, reboundDone: d.rebound || d.cleared, reboundShot: d.rebound, reboundGoal: d.rebound && s.result === 'GOAL' });
  }
}
// a chance is over: the score and momentum move on; a follow-up (a counter after a catch, a
// rebound off a parry into danger, the second late shot) is played straight away
// ---- celebrations (career, user: "a chance to celebrate especially after important goals, and maybe a
// good celebration could improve fan happiness") ----
// CELEB_TIME game seconds after your goal (□ ends it early), judged from what you do: a run to the
// fans, leaps, a flip, a knee slide / dive, a spin, even a tumble. The score (0..100) × how much the
// goal mattered (an equaliser / one that puts you ahead, late on, a wonder goal) -> fan happiness
// (career.js celebFans), added up for the match in cm.fanCeleb.
const CELEB_TIME = 4.5;   // game s (at 50% game speed that is 9 real s - running about takes game time)
// (user: "landing the flips should be better than falling over for points"): a flip / half flip counts in
// full only if you're still on your feet `landedAfter` s after touching down (fell = `fellK` of it), and
// falling over on its own scores nothing
const CELEB = { run: 2.5, runMax: 25, runFrom: 4, leap: 8, leapMax: 3, leapAir: 0.25, flip: 50, flipRot: 5.2, half: 20, halfRot: 2.6, fellK: 0.3, landedAfter: 1.0, slide: 20, dive: 15, spin: 10, tumble: 0 };
let celeb = null;
// (user: "celebrating should be for big goals near the end, not all goals"): only from CELEB_FROM'
// (or the last chance before the whistle), and only a goal that matters - an equaliser, one that puts
// you ahead, or a wonder goal
const CELEB_FROM = 75;
function bigLateGoal() {
  const before = cm.us - cm.them, minute = cm.next?.minute ?? cm.minute;
  const late = minute >= CELEB_FROM || (cm.next?.late && cm.half === 2);
  return !!cm.lastWonder || (late && (before === -1 || before === 0));   // (a wonder goal any time - user: "and wonder goals too")
}
function startCeleb(o) {
  const before = cm.us - cm.them;   // (cm.us doesn't have this goal yet)
  const minute = cm.next?.minute ?? cm.minute;
  let weight = 1;
  if (before === -1 || before === 0) weight += 0.5;   // an equaliser / puts you ahead
  if (minute >= 80) weight += 0.5;                    // late on
  if (cm.lastWonder) weight += 0.3;
  const pp = player.pelvisPos;
  celeb = { o, t: CELEB_TIME, weight, minute, run: 0, px: pp.x, pz: pp.z, airT: 0, rot: 0, bestRot: 0, leaps: 0, slide: false, dive: false, spin: 0, yaw: controller.heading, tumble: false, what: [] };
  goalCooldown = 99;   // (the ball sits in the net meanwhile)
  // your teammates come and mob you (the box players, in your kit; any not on the pitch run in from further off)
  const wasOn = boxAtt.on;
  boxAtt.dress(teamKit()); boxAtt.ghost = true; boxAtt.show(true);
  boxAtt.men.forEach((w, i) => {
    if (!wasOn || w.off || Math.hypot(w.x - pp.x, w.z - pp.z) > 25) { const a = (i - 1) * 0.9; w.x = pp.x + Math.sin(a) * 10; w.z = pp.z + 9 + Math.cos(a) * 3; w.yaw = Math.PI; }
    w.off = false; for (const m of [w.body, ...w.legs, ...w.arms]) m.visible = true;
    w.kick = -1; w.hit = -1; w.act = null;
    w.mob = { x: w.x, z: w.z, look: { x: pp.x, z: pp.z }, speed: 7 + 0.4 * i, wait: 0.15 + 0.3 * i, t: 0 };
  });
  showToast('CELEBRATE!', `${weight >= 1.5 ? 'a big goal - ' : ''}run to the fans, leap, flip, knee slide · □ done`, 2400);
}
function celebStep(dt) {
  const c = celeb, P = player, pp = P.pelvisPos;
  c.t -= dt;
  const air = P.airborne;
  if (air) {
    c.airT += dt;
    const w = P.parts.pelvis.body.angvel(); c.rot += Math.hypot(w.x, w.z) * dt;   // tumbling over (not twisting)
  } else {
    if (c.airT > CELEB.leapAir) c.leaps++;
    // a flip just came down: judged once you've stayed up (or not) for landedAfter
    if (c.rot >= CELEB.halfRot && !c.flipT) { c.flipT = { rot: c.rot, t: 0 }; }
    c.airT = 0; c.rot = 0;
    c.run += Math.hypot(pp.x - c.px, pp.z - c.pz);
    let d = controller.heading - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); c.spin += Math.abs(d);
  }
  c.px = pp.x; c.pz = pp.z; c.yaw = controller.heading;
  if (c.flipT) {
    const f = c.flipT; f.t += dt;
    const fell = controller.down || P.parts.head.body.translation().y < 0.9;
    if (fell || f.t >= CELEB.landedAfter || c.t <= dt) {
      const k = (f.rot >= CELEB.flipRot ? 2 : 1) + (fell ? 0 : 0.5);   // (full > half, landed > fell)
      if (k > (c.bestFlip ?? 0)) c.bestFlip = k;
      c.flipT = null;
    }
  }
  if (controller.slide) c.slide = true;
  if (controller.dive) c.dive = true;
  if (controller.down) c.tumble = true;
  c.what = celebScore(c).what;
  // teammates: a ring round you, the side away from where you're heading (so they chase you down)
  const v = P.parts.pelvis.body.linvel(), sp = Math.hypot(v.x, v.z);
  boxAtt.men.forEach((w, i) => {
    if (!w.mob) return;
    const a = (i - 1) * 1.1 + (sp > 1.5 ? Math.atan2(-v.x, -v.z) : Math.atan2(w.x - pp.x, w.z - pp.z) - (i - 1) * 1.1), r = sp > 1.5 ? 1.1 : 0.75;
    w.mob.x = pp.x + Math.sin(a) * r; w.mob.z = pp.z + Math.cos(a) * r; w.mob.look = { x: pp.x, z: pp.z };
  });
  if (c.t <= 0) endCeleb();
}
function celebScore(c) {
  const what = []; let s = 0;
  const run = Math.min(CELEB.runMax, c.run * CELEB.run); s += run; if (c.run >= CELEB.runFrom) what.push(`a ${Math.round(c.run)} m run`);
  const leaps = Math.min(CELEB.leapMax, c.leaps); s += leaps * CELEB.leap; if (leaps) what.push(leaps > 1 ? `${leaps} leaps` : 'a leap');
  const bf = c.bestFlip ?? 0, full = bf >= 2, landed = bf % 1 > 0;
  if (bf) { s += (full ? CELEB.flip : CELEB.half) * (landed ? 1 : CELEB.fellK); what.push(full ? (landed ? 'a flip, landed!' : 'a flip (fell over)') : landed ? 'half a flip, landed' : 'half a flip (fell over)'); }
  if (c.slide) { s += CELEB.slide; what.push('a knee slide'); } else if (c.dive) { s += CELEB.dive; what.push('a dive'); }
  if (c.spin >= Math.PI * 2) { s += CELEB.spin; what.push('a spin'); }
  if (c.tumble && CELEB.tumble) { s += CELEB.tumble; what.push('a tumble'); }
  return { score: Math.round(Math.min(100, s)), what };
}
function endCeleb() {
  const c = celeb; celeb = null; goalCooldown = 0;
  for (const w of boxAtt.men) { w.mob = null; w.cheer = 0; }
  const { score, what } = celebScore(c), fans = celebFans(score, c.weight);
  cm.fanCeleb = (cm.fanCeleb ?? 0) + fans;
  if (score >= 80) earn('showman');
  showToast(`CELEBRATION ${score}`, `${what.length ? what.join(', ') : 'a quiet one'} · fans +${fans.toFixed(1)}${c.weight >= 1.5 ? ' (a big goal)' : ''}`, 2600);
  careerChanceOver({ ...c.o, celebrated: true });
}
// career achievements at full time (fansBefore: the fans before this match's change)
function careerFullTimeAchievements(fansBefore) {
  if (simulating) return;
  const won = cm.us > cm.them;
  earn('careerDebut');
  if (won) earn('careerWin');
  if (cm.them === 0) earn('cleanSheet');
  if (won && (cm.pWin ?? 1) < 0.25) earn('giantKiller');
  if (won && cm.wasBehind) earn('comeback');
  if (cm.us - cm.them >= 4) earn('thrashing');
  if ((career.fans ?? 0) >= 90) earn('fanFavourite');
  if (starsNow(0) >= 5) earn('fiveStars');
  if (seasonOver(career)) {
    const pos = career.history.at(-1)?.pos;
    earn('seasonDone');
    if (pos <= 4) earn('topFour');
    if (pos === 1) earn('champions');
  }
}
function careerChanceOver(o) {
  if (!cm) return;
  if (cm.penOn) { penResult(o.side, o.side === 'us' ? o.goals > 0 : o.result === 'GOAL'); return; }
  // (user: "a chance to celebrate especially after important goals"): a goal of yours first gets
  // CELEB_TIME to celebrate in, judged for the fans, then the match goes on
  if (o.side === 'us' && o.goals && !o.celebrated && !simulating && !celeb && bigLateGoal()) { startCeleb(o); return; }
  // (match stats, user: "total shots, shots on target, xG, xGOT, saves, chances")
  const st = matchStats();
  if (o.side === 'us') st.us.chances++;
  else {
    st.them.chances++;
    if (!o.claimed) {
      st.them.shots++;
      if ((o.xg ?? 0) > 0 || o.result === 'GOAL') { st.them.onT++; st.them.xgot += o.xg ?? 0; }
      if (o.result === 'SAVED!' || o.result === 'CAUGHT!') st.them.saved++;
    } else st.us.claims++;
  }
  if (o.side === 'them' && !simulating) {   // (keeper achievements)
    if (o.result === 'CAUGHT!') earn('safeHands');
    if ((o.result === 'SAVED!' || o.result === 'CAUGHT!') && (o.xg ?? 0) >= 0.5) earn('worldieSave');
    if ((o.result === 'SAVED!' || o.result === 'CAUGHT!') && (cm.next?.kind === 'rebound' || o.reboundShot)) earn('secondSave');
  }
  const n = applyOutcome(cm, career, o);
  if (cm.them > cm.us) cm.wasBehind = true;
  if (n.follow && !n.event) {
    if (!simulating) showToast(n.kind === 'counter' ? 'COUNTER-ATTACK!' : n.kind === 'rebound' ? 'REBOUND!' : 'THEY GO AGAIN', n.kind === 'counter' ? 'you caught it - quick, up the other end' : n.kind === 'rebound' ? 'still in front of goal - get up!' : 'another one before the whistle', 1400);
    playCareerChance();
    return;
  }
  cm.phase = 'card';
  careerPark();
}
// this match's stats: us = your shots (xG of each), them = theirs at you (xGOT, your saves)
function matchStats() {
  return (cm.st ??= { us: { chances: 0, shots: 0, onT: 0, xg: 0, big: 0, saved: 0, claims: 0 }, them: { chances: 0, shots: 0, onT: 0, xgot: 0, saved: 0 } });
}
function matchStatsHtml() {
  const s = matchStats(), u = s.us, t = s.them, f1 = (x) => x.toFixed(2);
  const row = (name, a, b) => `<tr><td>${a}</td><th>${name}</th><td>${b}</td></tr>`;
  return `<table class="mstats"><tr><td><b>${esc(career.teams[0].name)}</b></td><th></th><td><b>${esc(career.teams[cm.opp].name)}</b></td></tr>`
    + row('goals', cm.us, cm.them) + row('chances', u.chances, t.chances) + row('shots', u.shots, t.shots)
    + row('on target', u.onT, t.onT) + row('big chances (xG 0.3+)', u.big, '–')
    + row('xG / xGOT faced', `xG ${f1(u.xg)}`, `xGOT ${f1(t.xgot)}`)
    + row('keeper saves', t.saved + (u.claims ? ` <small>+${u.claims} claimed</small>` : ''), u.saved)
    + (cm.fanGoals ? row('great goals', `fans +${cm.fanGoals.toFixed(1)}`, '–') : '')
    + (cm.fanCeleb ? row('celebrations', `fans +${cm.fanCeleb.toFixed(1)}`, '–') : '')
    + row('goals − expected', (u.shots ? (cm.us - u.xg >= 0 ? '+' : '') + f1(cm.us - u.xg) : '–'), (t.onT ? (cm.them - t.xgot >= 0 ? '+' : '') + f1(cm.them - t.xgot) : '–')) + '</table>';
}
// ---- the penalty shootout ----
const PEN_SPOT_Z = GOAL_Z + 11;
function playPen() {
  const p = cm.pens, opp = career.teams[cm.opp];
  cm.penOn = true; cm.goalQ = null; cm.ball = null; careerTrigLock = true;
  boxAtt.show(false); boxDef.show(false);
  if (p.turn === 'us') {
    careerAttrs('att');
    cm.phase = 'attack';
    if (controller.keeperMode) stopKeeper();
    gameMode = 'career'; levelResult = null; applyDifficulty(); ball.mesh.visible = true; wearKit(teamKit());
    // the ball rolled the last few cm onto the spot, you a step and a half behind it
    const sit = { name: 'Career', desc: 'a penalty', ground: true, window: 99, defender: null,
      player: { x: 0.35, z: PEN_SPOT_Z + 1.6 }, start: { x: 0, y: BALL_R, z: PEN_SPOT_Z + 0.25 }, target: { x: 0, y: BALL_R, z: PEN_SPOT_Z }, T: 0.6 };
    deliveries.custom = sit;
    cm.ball = { dead: 0, still: 0, end: -1, inside: false, desc: sit.desc, win: 7, closing: 'none' };
    crossIn(LEVEL_READY + 0.4);
    keeper.setLevel(1 + (opp.str >= 0.88 ? 2 : opp.str >= 0.78 ? 1 : 0));
    defender.setup(null);
    if (!simulating) showToast(`PENALTY ${p.us.length + 1}`, `your kick · ${penTally()}`, 1600, true);
  } else {
    careerAttrs('gk');
    cm.phase = 'defend'; gameMode = 'career';
    wingers.dress(oppKit());
    goInGoal();
    keeperBox.level = { d: [11, 11], ang: [0, 0], speed: [19, 26], xgot: [0.45, 0.8], ready: 0.8, kind: 'shot', curve: null };
    keeperBox.base = (Math.random() * 1e9) >>> 0;
    keeperBox.setup(0);
    cm.def = { done: false, wait: 0, rebound: false, cleared: false, since: 0 };   // (no follow-ups: careerChanceOver hands it to penResult)
    if (!simulating) showToast(`THEIR PENALTY ${p.them.length + 1}`, `you're in goal · ${penTally()}`, 1600, true);
  }
}
const penDots = (a, n) => [...a.map((s) => (s ? '●' : '✕')), ...Array(Math.max(0, n - a.length)).fill('○')].join(' ');
function penTally() { const p = cm.pens, n = Math.max(5, p.us.length, p.them.length); return `${career.teams[0].name} ${penDots(p.us, n)} · ${career.teams[cm.opp].name} ${penDots(p.them, n)}`; }
// one kick taken: who's ahead, is it over?
function penResult(side, scored) {
  const p = cm.pens;
  cm.penOn = false;
  (side === 'us' ? p.us : p.them).push(scored);
  p.turn = side === 'us' ? 'them' : 'us';
  const su = p.us.filter(Boolean).length, st = p.them.filter(Boolean).length, nu = p.us.length, nt = p.them.length;
  let won = null;
  if (nu <= 5 && nt <= 5) {   // (the first five: over once one side can't catch up)
    if (su > st + (5 - nt)) won = true; else if (st > su + (5 - nu)) won = false;
  } else if (nu === nt && su !== st) won = su > st;   // (sudden death: after each pair)
  if (won == null && nu === 5 && nt === 5 && su !== st) won = su > st;
  if (!simulating) showToast(scored ? (side === 'us' ? 'SCORED!' : 'THEY SCORED') : (side === 'us' ? 'MISSED!' : 'SAVED!'), penTally(), 1800);
  if (won != null) { p.done = true; p.won = won; if (!simulating) { showToast(won ? 'YOU WIN ON PENALTIES!' : 'OUT ON PENALTIES', `${su}-${st} · ${penTally()}`, 3000); if (won) sound.cheer(); } }
  cm.phase = 'card';
  careerPark();
}
// the card between chances (shown on the level panel)
function careerCard() {
  if (!cm || cm.phase !== 'card') return null;
  if (cm.pens) {
    const p = cm.pens, su = p.us.filter(Boolean).length, st = p.them.filter(Boolean).length;
    const title = p.done ? (p.won ? 'THROUGH ON PENALTIES!' : 'OUT ON PENALTIES') : `PENALTIES ${su}-${st}`;
    const html = `<div class="req had"><span class="rs">${esc(career.teams[0].name)}</span><span>${penDots(p.us, Math.max(5, p.us.length, p.them.length))}</span></div><div class="req had"><span class="rs">${esc(career.teams[cm.opp].name)}</span><span>${penDots(p.them, Math.max(5, p.us.length, p.them.length))}</span></div>`;
    return { scored: p.done ? p.won : su >= st, stars: 0, title, sub: `${cm.us}-${cm.them} after 90 · ${p.done ? 'shootout over' : p.us.length + p.them.length >= 10 ? 'sudden death' : 'five each'}`, html,
      keys: p.done ? 'X to the table' : p.turn === 'us' ? 'X take your penalty - L2 / R2 to shoot' : 'X get in goal - dive with L1 + X' };
  }
  const me = career.teams[0], opp = career.teams[cm.opp], n = cm.next;
  const [H, A, hs, as] = cm.home ? [me, opp, cm.us, cm.them] : [opp, me, cm.them, cm.us];
  const score = `${H.name} ${hs} - ${as} ${A.name}`;
  let title, sub;
  if (n.event === 'half') { title = 'HALF TIME'; sub = score; }
  else if (n.event === 'full') { title = `FULL TIME - ${cm.us > cm.them ? 'YOU WON' : cm.us < cm.them ? 'YOU LOST' : cm.euro ? 'A DRAW - PENALTIES' : 'A DRAW'}`; sub = score; }
  else {
    title = `${n.minute}' · ${n.side === 'us' ? 'YOUR CHANCE' : 'THEIR CHANCE'}`;
    const DIFF = ['easy', 'tricky', 'hard'];
    const what = n.side === 'us'
      ? (n.kind === 'scramble' ? `a goalmouth scramble - ${n.time} s, one goal ends it${n.late ? ' (before the whistle)' : ''}` : `${pickCareerSit(n).sit.desc} - play it out · xG ${n.xg.toFixed(2)}`) + ` · ${DIFF[n.diff]}`
      : (n.kind === 'cross' ? `a cross, ${n.cross === 'Header' ? 'headed' : 'volleyed'} at goal - claim it or save it` : 'a shot at you - you\'re in goal') + ` · xGOT about ${((n.band[0] + n.band[1]) / 2).toFixed(2)}${n.shots > 1 ? ' · two shots before the whistle' : ''}`;
    sub = `${score} · ${what}`;
  }
  const pct = Math.round((cm.mom + 1) * 50);
  const log = cm.log.slice(-4).reverse().map((l) => `<div class="req ${l.good ? 'ok' : l.bad ? 'no' : 'had'}"><span class="rs">${l.minute}'</span><span>${esc(l.text)}</span></div>`).join('');
  // (before kick-off: the bookies' odds frame where the momentum starts)
  const odds = !cm.log.length && cm.half === 1 ? `<div class="req had"><span class="rs">rating</span><span>${esc(me.name)} ${clubStars(starsNow(0))} · ${esc(opp.name)} ${clubStars(starsNow(cm.opp))}</span></div><div class="req had"><span class="rs">odds</span><span>${esc(oddsText())}</span></div>` : '';
  const html = `<div class="mom"><span>${esc(me.name)}</span><div class="bar"><i style="width:${pct}%"></i></div><span>${esc(opp.name)}</span></div>` + odds
    + (n.event === 'full' || n.event === 'half' ? matchStatsHtml() : log);
  return { scored: n.event === 'full' ? cm.us > cm.them : cm.mom > 0, stars: 0, title, sub, html, keys: n.event === 'full' ? 'X to the table' : n.event === 'half' ? 'X second half' : `X ${n.side === 'us' ? 'play your chance' : 'get in goal'} · Options menu` };
}
// the CAREER page: make your club, then the season - table, next match
const careerEl = document.getElementById('career');
const clubName = () => careerNew.custom || CLUB_NAMES[careerNew.name];
function careerHubInput(P) {
  if (renaming) {   // (typing the club's name: keys go to the box, the controller saves / cancels)
    if (P.confirm) closeRename(true); else if (P.ballFeet || P.reset) closeRename(false);
    return;
  }
  // the club page's kit maker: ↑↓ a part, ←→ its colour (worn as you go), X save, ○ put it back
  if (career && careerKitEd) {
    const e = careerKitEd, n = KIT_PARTS.length + 1;
    if (P.reset || P.ballFeet) { careerKitEd = null; wearKit(teamKit()); careerShown = ''; return; }
    if (P.dUp || P.dDown) { e.row = (e.row + (P.dDown ? 1 : n - 1)) % n; careerShown = ''; sound.blip?.(); return; }
    if ((P.dLeft || P.dRight) && e.row < KIT_PARTS.length) {
      kitStep(e.col, KIT_PARTS[e.row][0], P.dRight ? 1 : -1);
      wearKit({ ...PLAYER_KIT, ...e.col }); careerShown = ''; return;
    }
    if (P.confirm) {
      career.teams[0].custom = { ...e.col }; saveCareer(career); careerKitEd = null; wearKit(teamKit()); careerShown = '';
      sound.select(); showToast('NEW KIT', 'your players wear it from the next match'); return;
    }
    return;
  }
  if (P.reset || P.ballFeet) { gameMode = 'menu'; menuSel = MENU.indexOf('career'); return; }
  if (!career) {
    // rows: 0 name, 1 kit (a ready-made one), 2.. its colours one by one, then start
    const c = careerNew, nRows = 3 + KIT_PARTS.length, start = nRows - 1;
    c.col ??= presetColours(c.kit);
    if (P.dUp || P.dDown) c.row = (c.row + (P.dDown ? 1 : nRows - 1)) % nRows;
    if (P.dLeft || P.dRight) {
      const k = P.dRight ? 1 : -1;
      if (c.row === 0) { c.custom = ''; c.name = (c.name + k + CLUB_NAMES.length) % CLUB_NAMES.length; }
      if (c.row === 1) { c.kit = (c.kit + k + KITS.length) % KITS.length; c.col = presetColours(c.kit); }
      if (c.row >= 2 && c.row < start) kitStep(c.col, KIT_PARTS[c.row - 2][0], k);
      wearKit({ ...PLAYER_KIT, ...c.col });
    }
    // (user: "you should be able to free text your team name"): X on the name row = type it
    if ((P.confirm || P.cross) && c.row === 0) {
      openRename({ name: clubName(), title: CLUB_NAMES[c.name], heading: 'NAME YOUR CLUB',
        hint: 'type your club\'s name · Enter / X save · Esc / ○ cancel · empty = back to the suggestions',
        onSave: (n) => { c.custom = n.slice(0, 28); careerShown = ''; } });
      return;
    }
    if ((P.confirm || P.cross) && c.row !== start) { c.row = start; careerShown = ''; return; }   // (X on a kit row: on to start)
    if (P.confirm || P.cross) {
      career = newCareer(clubName(), c.kit);
      const pre = presetColours(c.kit);
      if (KIT_PARTS.some(([p]) => c.col[p] !== pre[p])) career.teams[0].custom = { ...c.col };   // (changed: your own)
      saveCareer(career); careerShown = '';
      wearKit(teamKit());
      sound.select();
    }
    return;
  }
  if (P.getUp) {
    if (careerResetArm) { career = null; saveCareer(null); careerResetArm = false; careerShown = ''; showToast('Career deleted', 'make a new club'); }
    else { careerResetArm = true; showToast('Start a new career?', '△ again deletes this one'); }
    return;
  }
  // rows: 0 play / next season, 1.. the upgrades
  if (P.dUp || P.dDown) { careerSel = (careerSel + (P.dDown ? 1 : UPGRADES.length + 1)) % (UPGRADES.length + 2); careerResetArm = false; sound.blip?.(); return; }
  // (the last row: your kit - X opens the kit maker)
  if (P.confirm && careerSel === UPGRADES.length + 1) { careerKitEd = { col: { ...presetColours(0), ...myColours() }, row: 0 }; careerKitEd.col.sleeves ??= careerKitEd.col.shirt; careerShown = ''; sound.select(); return; }
  // (user: "make the go to next game button more obvious, I couldn't find what I was doing"):
  // □ plays the next match from anywhere on the page; X plays on the top row, buys on the others
  if (P.confirm || P.cross) {
    careerResetArm = false;
    if (careerSel > 0 && !P.cross) {
      const u = UPGRADES[careerSel - 1], lvl = upLevel(career, u.key);
      if (buyUpgrade(career, u.key)) { saveCareer(career); sound.select(); if (upLevel(career, u.key) >= upMaxOf(u.key)) earn(u.key === 'club.stadium' ? 'bigStadium' : 'maxedOut'); showToast(`${u.area} · ${u.name} ${lvl + 1}`, `£${career.money}m left · your club ${clubStarText(starsNow(0))}${u.key === 'club.stadium' ? ' · the ground has grown' : ''}`); }
      else showToast(lvl >= upMaxOf(u.key) ? 'Maxed out' : 'Not enough money', lvl >= upMaxOf(u.key) ? `${u.name} is as good as it gets` : `£${upgradeCost(lvl, u.key)}m needed, you have £${career.money}m - win matches to earn more`);
      careerShown = '';
      return;
    }
    if (seasonOver(career)) { career.season++; newSeason(career); saveCareer(career); careerShown = ''; sound.select(); }
    else { sound.select(); startCareerMatch(); }
  }
}
function drawCareerHub() {
  const on = gameMode === 'careerhub';
  careerEl.classList.toggle('off', !on);
  document.body.classList.toggle('careerhub', on);
  if (!on) return;
  const key = JSON.stringify([careerNew, career?.round, career?.season, !!career, careerSel, career?.money, career?.up, career?.fans, careerKitEd, career?.teams[0].custom]);
  if (key === careerShown) return;
  careerShown = key;
  if (!career) {
    const c = careerNew, row = (i, label, val) => `<div class="opt${c.row === i ? ' sel' : ''}">${label} <b>${i < 2 ? '◂ ' : ''}${val}${i < 2 ? ' ▸' : ''}</b></div>`;
    c.col ??= presetColours(c.kit);
    const start = 2 + KIT_PARTS.length;
    careerEl.innerHTML = `<h1>CAREER <small>make your club</small></h1>${row(0, 'Club name <small>(X = type your own)</small>', esc(clubName()))}${row(1, 'Kit <small>(a ready-made one - then change any colour below)</small>', esc(KITS[c.kit].name))}`
      + `<div class="kitmaker">${kitRowsHtml(c.col, c.row - 2)}</div>${row(start, 'Start the season', '')}`
      + `<div class="k">↑↓ pick · ←→ change (he wears it as you go) · X type the name / start · ○ back</div><div class="small">a league of 20 clubs, home and away - you start as one of the weaker sides. Win money, spend it on upgrades. Each match is a run of chances - yours up front, theirs with you in goal. Take them and the momentum swings your way.</div>`;
    return;
  }
  const st = standings(career), f = yourFixture(career), over = seasonOver(career);
  // (user: "show form for each team as red and green dots for the last few games"): the last FORM_GAMES
  // results, oldest first - green won, grey drew, red lost
  const formOf = (ti) => {
    const out = [];
    for (let k = career.results.length - 1; k >= 0 && out.length < FORM_GAMES; k--) {
      const r = career.results[k].find((x) => x.h === ti || x.a === ti);
      if (!r) continue;
      const f = r.h === ti ? r.hg : r.ag, a = r.h === ti ? r.ag : r.hg;
      out.unshift(`<i class="${f > a ? 'w' : f < a ? 'l' : 'd'}" title="${esc(career.teams[r.h].name)} ${r.hg}-${r.ag} ${esc(career.teams[r.a].name)}"></i>`);
    }
    return out.join('');
  };
  const rows = st.map((t, i) => `<tr class="${t.team.you ? 'you' : ''}"><td>${i + 1}</td><td class="n">${esc(t.team.name)}</td><td class="rt">${clubStars(starsNow(t.i))}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}-${t.ga}</td><td><b>${t.pts}</b></td><td class="form">${formOf(t.i)}</td></tr>`).join('');
  const last = career.results.at(-1);
  const lastHtml = last ? `<h3>MATCHDAY ${career.results.length} RESULTS</h3>` + last.map((r) => `<div class="res${r.h === 0 || r.a === 0 ? ' you' : ''}">${esc(career.teams[r.h].name)} <b>${r.hg} - ${r.ag}</b> ${esc(career.teams[r.a].name)}</div>`).join('') : '';
  // the big PLAY button (row 0): X on it, or □ from anywhere
  const sel = careerSel === 0 ? ' sel' : '';
  const press = careerSel === 0 ? 'press X or □' : 'press □ (or ↑ back to here + X)';
  const next = over
    ? `<div class="go${sel}"><div class="btn">▶ START SEASON ${career.season + 1}</div><div class="what">season ${career.season} over - you finished <b>${ordinal(st.findIndex((t) => t.team.you) + 1)}</b> · ${press}</div></div>`
    : `<div class="go${sel}"><div class="btn">▶ PLAY NEXT MATCH <span>${f.euro ? `EUROPE · ${EURO_ROUNDS[f.stage]}` : `matchday ${career.round + 1} of ${career.fixtures.length}`}</span></div>`
      + `<div class="what">${f.neutral ? 'the final against' : f.home ? 'home to' : 'away at'} <b>${esc(career.teams[f.opp].name)}</b> ${clubStars(starsNow(f.opp))} (${oppLevel(career.teams[f.opp])}) · ${press}</div>`
      + `<div class="small">the bookies: ${esc(oddsText(f))}</div></div>`;
  const hist = career.history.length ? `<div class="small">past seasons: ${career.history.map((h) => `${h.season}: ${ordinal(h.pos)}${h.euro ? ` (Europe: ${h.euro === 'won' ? 'WON' : h.euro})` : ''}`).join(' · ')}</div>` : '';
  // Europe this season: where you are
  const e = career.euro;
  const euroHtml = e ? `<h3>EUROPE</h3><div class="small">${e.log.map((x) => `${EURO_ROUNDS[x.stage]}: ${esc(career.teams[x.opp].name)} ${x.us}-${x.them}${x.pens ? ` (${x.pens})` : ''}`).join(' · ') || 'the round of 16 comes after matchday 9'}${e.won ? ' · <b>CHAMPIONS OF EUROPE</b>' : e.out ? ' · out' : ''}</div>` : (career.season === 1 ? '<div class="small">finish in the top four to play in Europe next season</div>' : '');
  // the upgrades: level pips, the next level's price
  let area = '';
  const ups = UPGRADES.map((u, i) => {
    const umax = upMaxOf(u.key), lvl = upLevel(career, u.key), max = lvl >= umax, cost = upgradeCost(lvl, u.key), head = u.area !== area ? `<h3>${u.area}</h3>` : '';
    area = u.area;
    const pips = '●'.repeat(lvl) + '○'.repeat(Math.max(0, umax - lvl));
    return `${head}<div class="up${careerSel === i + 1 ? ' sel' : ''}${!max && career.money < cost ? ' dear' : ''}"><span>${u.name} <i>${pips}</i></span><b>${max ? 'MAX' : `£${cost}m`}</b>${careerSel === i + 1 ? `<div class="small">${esc(u.desc)}</div>` : ''}</div>`;
  }).join('');
  const kitSel = careerSel === UPGRADES.length + 1;
  const kitHtml = `<h3>YOUR KIT</h3><div class="up${kitSel ? ' sel' : ''}"><span>Change your colours ${kitSwatches({ ...presetColours(0), ...myColours() })}</span><b>X</b>${kitSel ? '<div class="small">shirt, stripes / hoops / halves / sash, sleeves, shorts, socks and trim - free</div>' : ''}</div>`;
  const kitEdHtml = careerKitEd && `<h3>YOUR KIT <small>↑↓ a part · ←→ its colour · X save · ○ cancel</small></h3><div class="kitmaker">${kitRowsHtml(careerKitEd.col, careerKitEd.row)}</div><div class="opt${careerKitEd.row === KIT_PARTS.length ? ' sel' : ''}">Save the kit</div>`;
  const fans = Math.round(career.fans ?? FANS.start);
  const fansHtml = `<div class="fans" title="fan happiness: wins, goals and celebrations lift it, defeats drop it - happier fans pay more"><span>FANS</span><div class="bar"><i style="width:${fans}%"></i></div><b>${fans}%</b><small>match money ×${fansMoney(fans).toFixed(2)}</small></div>`;
  careerEl.innerHTML = `<h1>${esc(career.teams[0].name)} <small>season ${career.season} · ${clubStars(starsNow(0))} · £${career.money ?? 0}m</small></h1>${fansHtml}${next}`
    + `<div class="cols"><div class="left">${kitEdHtml || `<h3>UPGRADES <small>£${career.money ?? 0}m to spend</small></h3>${ups}${kitHtml}${euroHtml}${lastHtml}${hist}`}</div>`
    + `<div class="right"><table><tr><th>#</th><th class="n">club</th><th title="how good they are right now - their strength and their results">rating</th><th>P</th><th>W</th><th>D</th><th>L</th><th>goals</th><th>pts</th><th class="form">form</th></tr>${rows}</table></div></div>`
    + `<div class="k">□ ${over ? 'next season' : 'play the next match'} · ↑↓ pick an upgrade · X buy · △ new career (twice) · ○ back</div>`;
  careerEl.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}
const FORM_GAMES = 5;
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

// a keeper level's go (null outfield): { done, result } - the shot is keeperBox.s
let keeperGo = null, keeperNudged = false;
function keeperLevelStep(dt) {
  keeperBox.step(dt);
  const s = keeperBox.s, k = keeperGo;
  // over once there's a verdict - a save waits for where the parry goes (away from danger?)
  // and until the ball is dead (SAVE_SURE / out / well away), as it can still creep in:
  // the goal overturns it (keeperBox.conceded)
  if (!k.done && s?.result && keeperSettled(s)) { k.done = true; resultIn = RESULT_DELAY; }
  if (k.done && !levelResult) k.result = s?.result ?? k.result;
  if (k.done && !levelResult && resultIn > 0 && resultIn - dt <= 0 && !k.counted) {
    k.counted = true;
    keeperRecords(s);
    if (counting()) {
      const a = keeperAt(), d = stats.delivery(deliveries.situation.name);
      d.played++; d.kept = (d.kept ?? 0) + (a.scored ? 1 : 0); d.caught = (d.caught ?? 0) + (a.caught ? 1 : 0);
      d.safe = (d.safe ?? 0) + (a.safe ? 1 : 0); d.xgot = (d.xgot ?? 0) + (s.xg ?? 0); d.conceded = (d.conceded ?? 0) + (a.scored ? 0 : 1);
      stats.dirty = true;
    }
  }
  if (k.done && !levelResult && resultIn > 0 && (resultIn -= dt) <= 0) showResult();
}
// a keeper go's result is final: a goal / catch at once; a save or stop once the ball is
// dead - out of play, well away from goal, or SAVE_SURE s after the call
const SAVE_SURE = 2.2;
function keeperSettled(s) {
  if (s.result === 'GOAL' || s.result === 'CAUGHT!') return true;
  if (s.result === 'SAVED!' && s.safe == null) return false;
  const b = ball.pos, G = keeperBox.goal;
  const out = b.z < G.z - BALL_R || Math.abs(b.x) > 20 || b.z > G.z + 14;
  return out || s.resultT > SAVE_SURE;
}
// how a keeper go went, shaped like an attempt (scored = kept out) for the level / sudden-death results
function keeperAt() {
  const r = keeperGo?.result ?? '', s = keeperBox.s ?? {};
  const scored = r !== 'GOAL' && r !== '', caught = r === 'CAUGHT!';
  const safe = caught || (r === 'SAVED!' && !!s.safe) || r === 'Wide' || r === 'Missed' || r === 'Stopped';
  const n = scored ? 1 + (safe ? 1 : 0) + (safe && caught ? 1 : 0) : 0;
  return { scored, caught, safe, xgot: s.xg, kmh: (s.speed ?? 0) * 3.6,
    got: { n, kmh: (s.speed ?? 0) * 3.6, whyA: safe ? '' : 'parried back in front of goal', whyB: caught ? '' : s.spilled ? 'spilled it' : 'not held' },
    keeperMiss: r === 'GOAL' ? (s.touched ? 'Beaten - you got a touch, not enough' : 'Beaten') : '' };
}
// keeper records (records.js kSave / kCatch / kFast), once a go's result is final - keeper
// levels and PRACTICE · IN GOAL only, and not a shot you've had before (□ same shot / ←:
// you know where it's going, user). now = cut the replay at once (the next shot is being set up)
let keeperClipStart = 0;
function keeperRecords(s, now = false) {
  if (!s || s.recDone || !s.launched || !s.result) return;
  s.recDone = true;
  if (s.repeat || keeperBox.level?.shot || (simulating && !window.game?.statsInSim)) return;
  if (!(inLevels() || gameMode === 'keeper' || gameMode === 'career')) return;
  const k = { result: s.result, xg: s.xg ?? 0, speed: s.speed ?? 0 };
  const where = gameMode === 'career' && cm ? `Career · vs ${career.teams[cm.opp].name}` : inLevels() ? `${levelNo()}. ${deliveries.situation.name}` : 'Practice · in goal';
  const sub = `${s.result} · ${Math.round(k.speed * 3.6)} km/h ${s.kind.toLowerCase()} · xGOT ${k.xg.toFixed(2)}`;
  const broken = stats.checkRecords(k, where, sub, true);
  if (!broken.length) return;
  earn('record');
  recordSave = { broken, start: keeperClipStart, floor: keeperClipStart, t: now ? 0 : 0.5, title: where, sub };
  if (now) saveRecordReplays();
  const b0 = broken[0];
  if (!simulating) setTimeout(() => showToast(`NEW RECORD! ${b0.rec.name}`, b0.rec.fmt(b0.value) + (broken.length > 1 ? ` + ${broken.length - 1} more` : '') + ' · Options → RECORDS'), 900);
}
// Levels: decide when an attempt is over, and how it went
function levelStep(dt) {
  if (keeperGo) return keeperLevelStep(dt);
  if (launchIn > 0) { holdBall(); if ((launchIn -= dt) <= 0) launchNow(); }
  const at = deliveries.attempt;
  if (!at || levelResult || at.done) {
    // (an instant replay coming: the result waits for it - it flashed up, went
    // away for the replay and came back, user: "a bit disjointed")
    // (...and once it's over the result comes up straight away - the rest of
    // the countdown after the replay was a pointless ~1 s pause, user)
    if (resultIn > 0 && instant) resultAfterInstant = true;
    else if (resultIn > 0 && resultAfterInstant) { resultAfterInstant = false; resultIn = -1; showResult(); }
    else if (resultIn > 0 && !instant && (resultIn -= dt) <= 0) showResult();
    return;
  }
  if (at.scored) { at.done = true; resultIn = RESULT_DELAY; return; }
  if (at.expired) { at.done = true; resultIn = 0.3; return; } // (at.t stops counting once expired)
  if (at.disallowed) { at.done = true; resultIn = RESULT_DELAY; return; }   // (in the net, but not the level's way)
  // (user: sudden death needs a quicker restart) - a go that's clearly over ends
  // there: the defender has cleared it, the keeper saved it, or it's gone wide /
  // over - no waiting out the clock
  const dead = deadReason(at);
  at.deadFor = dead ? (at.deadFor ?? 0) + dt : 0;
  if (at.deadFor > DEAD_WAIT) { at.done = true; at.why = dead; resultIn = 0.3; }
}
const DEAD_WAIT = 0.7;   // s a go has been clearly over before it ends
function deadReason(at) {
  if (at.defended === 'tackled' || at.defended === 'headed') return at.defended;
  if (at.saved) return 'saved';
  const b = ball.pos;
  if (b.z < GOAL_Z - 0.3 && goalCooldown === 0 && (Math.abs(b.x) > GOAL_HALF_W || b.y > GOAL_H)) return b.y > GOAL_H && Math.abs(b.x) < GOAL_HALF_W + 1 ? 'over' : 'wide';
  return '';
}
const isHard = () => settings.difficulty === DIFFICULTIES.length - 1;
// a goal in a level (also in sudden death): unlock the next, keep the best stars
function levelScored(n, got) {
  const was = progress.stars[n - 1] || 0;
  progress.stars[n - 1] = Math.max(was, got.n);
  progress.unlocked = Math.max(progress.unlocked, Math.min(SITUATIONS.length, n + 1));
  if (n === SITUATIONS.length) progress.allDone = true;
  saveProgress();
  if (progress.stars.every((x) => x > 0)) earn('allLevels');
  earn({ 'Overhead kick': 'overhead', 'Jumping header': 'jumpingHeader', 'Scissor kick': 'scissor', 'Flying volley': 'flyingVolley' }[SITUATIONS[n - 1].name]);
  if (SITUATIONS[n - 1].name === 'Take a touch' && got.n >= 2) earn('skinned');
  if (isHard()) earn('hardLevel');
  if (got.n === 3) earn('threeStars');
  if (progress.stars.every((x) => x === 3)) earn('allStars');
  return was;
}
function missWhy(at) {
  return at?.keeperMiss ? at.keeperMiss
    : at?.disallowed ? `No goal - ${at.whyNot}`
    : at?.late ? 'Too late - it has to go in first time'
    : at?.saved ? 'Saved by the keeper'
    : at?.defended === 'blocked' ? (at.touched ? 'Blocked by the defender' : 'The defender got there first')
    : at?.defended === 'tackled' ? 'The defender won the ball'
    : at?.defended === 'headed' ? 'The defender headed it away'
    : at?.why === 'wide' && at.touched ? 'Wide'
    : at?.why === 'over' && at.touched ? 'Over the bar'
    : at && !at.touched ? 'Missed it' : 'No goal';
}
function showResult() {
  const at = keeperGo ? keeperAt() : deliveries.attempt, n = levelNo();
  const sit = SITUATIONS[n - 1];
  if (gameMode === 'sudden') return showSuddenResult(at, n);
  if (at?.scored) {
    const got = at.got ?? { n: 1 };
    const was = levelScored(n, got), best = Math.max(was, got.n);
    levelResult = { scored: true, stars: got.n,
      title: got.n > was && was > 0 ? 'NEW BEST!' : n === SITUATIONS.length && was === 0 ? 'ALL LEVELS DONE!' : keeperGo ? (at.caught ? 'CAUGHT!' : 'SAVED!') : 'GOAL!',
      sub: `${got.kmh > 1 ? `${Math.round(got.kmh)} km/h · ` : ''}${at.xg != null ? `${xgText(at.xg)} · ` : ''}${at.xgot != null ? `xGOT ${at.xgot.toFixed(2)} · ` : ''}${best === 3 ? 'all three stars on this level ✓' : `next: ${'★'.repeat(best + 1)} ${nextStar(sit, best)}`}`,
      html: starRows(sit, best, got) };
  } else {
    const best = progress.stars[n - 1] || 0;
    levelResult = { scored: false, title: `LEVEL ${n}`, sub: missWhy(at) + (at?.xg != null ? ` · ${xgText(at.xg)} chance` : '') + (at?.xgot != null ? ` · ${Math.round(at.kmh)} km/h · xGOT ${at.xgot.toFixed(2)}` : ''), html: starRows(sit, best, { n: 0 }) };
  }
}
function showSuddenResult(at, n) {
  const d = settings.difficulty;
  if (at?.scored) {
    levelScored(n, at.got ?? { n: 1 });
    progress.sudden[d] = Math.max(progress.sudden[d] || 0, n); saveProgress();
    // achievements: levels in a row
    if (n >= 3) earn('hatTrick');
    if (n >= 5) earn('fiveFirst');
    if (n >= 3 && isHard()) earn('hardHatTrick');
    if (n === SITUATIONS.length) { earn('perfectRun'); sudden.over = true; }
    levelResult = { scored: true, stars: 0,
      title: n === SITUATIONS.length ? `ALL ${SITUATIONS.length}! SUDDEN DEATH BEATEN` : `${n} IN A ROW`,
      sub: n === SITUATIONS.length ? `you scored every level first time · ${DIFFICULTIES[d].name}` : `${keeperGo ? 'KEPT OUT!' : 'GOAL!'} next: level ${n + 1}, ${SITUATIONS[n].name} · best ${progress.sudden[d]}` };
  } else {
    sudden.over = true;
    levelResult = { scored: false, stars: 0, title: 'OUT!',
      sub: `${missWhy(at)} · you scored ${n - 1} in a row · best ${progress.sudden[d] || 0} (${DIFFICULTIES[d].name})` };
  }
}
const canNext = () => progress.level < SITUATIONS.length && progress.unlocked > progress.level;
// Free play: the ball comes back to your feet after a goal, once it's far
// away, or when it has stopped somewhere away from you
function freePlayStep(dt) {
  if (launchIn > 0) { holdBall(); if ((launchIn -= dt) <= 0) launchNow(); }
  if (deliveries.live || launchIn > 0) { freeStill = 0; return; }
  const b = ball.pos, pp = player.pelvisPos;
  const away = Math.hypot(b.x - pp.x, b.z - pp.z);
  // (not while the instant replay waits for you to finish celebrating)
  if (freeGoalAt >= 0) { freeGoalAt += dt; if (freeGoalAt > FREE_RETURN.afterGoal && !instant) { freeGoalAt = -1; ballToFeet(); } return; }
  freeStill = ball.speed < 0.4 && away > 2.5 ? freeStill + dt : 0;
  if (away > FREE_RETURN.far || freeStill > FREE_RETURN.still || b.y < -1) { freeStill = 0; ballToFeet(); }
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
// KEEPER SANDBOX (keepersandbox.js, keeperplayer.js): you in goal - only on the dev server for now
const keeperBox = new KeeperSandbox({ world, ball, player, controller, wingers, goal: { z: GOAL_Z, halfW: GOAL_HALF_W, h: GOAL_H },
  toast: (a, b) => { if (!simulating) showToast(a, b, 2200); }, onShot: () => { keeperToLine(); goalCooldown = 0; keeperClipStart = recorder.count; },
  onFinal: (s) => keeperRecords(s, true) });
const deliveries = new Deliveries(scene, ball, player, { z: GOAL_Z, halfWidth: GOAL_HALF_W, height: GOAL_H });
controller.isEasy = () => deliveries.easy; // (easy mode: R1 / L1 kick timing help)
hints.deliveries = deliveries;

// ---------- replays (replay.js): every goal is saved ----------
// (object 0 must be the pelvis - the TV camera follows it)
// (the defender's last: older replays without him still play - see watchReplay)
// (v1 replays recorded only these: still played back with them)
const replayObjects = [...Object.values(player.parts).map((p) => p.mesh), ball.mesh, ...keeper.meshes, ...defender.meshes];
// (user: "save all the defenders too... the kit and stadium and everything else"): everyone else
// on the pitch is recorded as well, with whether he's shown - the second defender, the wingers,
// the career box players. Rebuilt each frame: a winger's new kit makes new meshes
const recordedObjects = () => [...replayObjects, ...defender2.meshes, ...wingers.meshes, ...boxAtt.meshes, ...boxDef.meshes];
const BALL_INDEX = Object.keys(player.parts).length;
const recorder = new Recorder(recordedObjects, camera);
// what everyone's wearing and where: saved with a replay, put back on to watch it
let playerKitNow = PLAYER_KIT, replayVenue = null, playbackSaved = null;
function wearKit(kit) { playerKitNow = kit; player.setOutfit(playerParts(kit)); }
const kitOf = (x) => (x.kitKey ? JSON.parse(x.kitKey) : PLAYER_KIT);
const lookNow = () => ({ player: playerKitNow, def: kitOf(defender), def2: kitOf(defender2), wingers: kitOf(wingers), boxAtt: kitOf(boxAtt), boxDef: kitOf(boxDef), venue: venueShown });
function applyLook(l) {
  if (JSON.stringify(l.player) !== JSON.stringify(playerKitNow)) wearKit(l.player);
  defender.dress(l.def); defender2.dress(l.def2);
  wingers.dress(l.wingers); boxAtt.dress(l.boxAtt); boxDef.dress(l.boxDef);
}
// watching starts: remember how things are now, dress as the replay was; returns its objects
function beginPlayback(meta) {
  const list = recordedObjects();
  playbackSaved = { look: lookNow(), xf: list.map((o) => [o.position.clone(), o.quaternion.clone(), o.visible]) };
  if ((meta.v ?? 1) < 2) return meta.objects <= replayObjects.length && meta.objects >= replayObjects.length - defender.meshes.length ? replayObjects.slice(0, meta.objects) : null;
  if (meta.look) { applyLook(meta.look); replayVenue = meta.look.venue || null; }
  const now = recordedObjects();
  return meta.objects === now.length ? now : null;
}
// and ends: back as it was
function endPlayback() {
  const s = playbackSaved;
  playbackSaved = null; replayVenue = null;
  if (!s) return;
  applyLook(s.look);
  recordedObjects().forEach((o, i) => { const x = s.xf[i]; if (x) { o.position.copy(x[0]); o.quaternion.copy(x[1]); o.visible = x[2]; } });
}
const REPLAY_LEAD = 0.8;    // s before the ball is played in
const REPLAY_MAX = 12;      // s at most
let recStep = 0, clipStart = 0;
let shotMax = 0, shotFrom = 0, sinceTouch = 9; // ball speed off your last touch, and how far out it was
function trackShot() {
  // (a new touch resets it - the speed that counts is the one off your last
  // touch; the steps the boot stays on the ball are the same touch)
  const b = ball.pos, pp = player.pelvisPos;
  sinceTouch += STEP; handAgo += STEP;
  const near = Math.hypot(b.x - pp.x, b.y - 1, b.z - pp.z) < 1.8;
  const part = near && ballTouchesPlayer();
  // (Hand of God: the ball's last touch off you was a hand / arm - those never count as touches)
  if (part) handAgo = 99; else if (near && ballTouchesArm()) handAgo = 0;
  if (part) {
    if (sinceTouch > 0.3) {
      // a new touch: what it was (records), and it may become a shot (stats)
      shotMax = 0;
      const q = player.parts.torso.body.rotation();
      if (deliveries.attempt) deliveries.attempt.touches++;
      lastTouch = { part, ballY: b.y, air: b.y > 0.25 && !deliveries.live?.bounced, bounced: grassSince,
        feetY: Math.min(player.parts.footL.body.translation().y, player.parts.footR.body.translation().y) - 0.05,
        slide: !!(controller.slide || controller.dive), upside: 1 - 2 * (q.x * q.x + q.z * q.z) < -0.2 };
      if (counting()) stats.bump('touches');
      curShot = { t: 0, counted: false, onTarget: false, xg: chanceXg(b, lastTouch) };
    }
    else if (lastTouch && TOUCH_RANK(part) > TOUCH_RANK(lastTouch.part)) lastTouch.part = part;   // (same touch: the foot came onto it after the knee)
    sinceTouch = 0; shotFrom = Math.hypot(b.x, b.z - GOAL_Z); grassSince = false;
  }
  shotMax = Math.max(shotMax, ball.speed);
  if (b.y < BALL_R + 0.02 && !part) grassSince = true;
  // the crossbar (achievements): a ball off you bouncing off the bar
  const bv = ball.body.linvel();
  if (curShot && !curShot.bar && sinceTouch < 4 && prevBallV && Math.abs(b.z - GOAL_Z) < 0.35 && Math.abs(b.y - GOAL_H) < 0.3
    && Math.abs(b.x) < GOAL_HALF_W + 0.1 && Math.hypot(bv.x - prevBallV.x, bv.y - prevBallV.y, bv.z - prevBallV.z) > 2) {
    curShot.bar = true;
    earn('crossbar');
    if (shotFrom >= CROSSBAR_CHALLENGE) earn('crossbarChallenge');
  }
  prevBallV = { x: bv.x, y: bv.y, z: bv.z };
  // stats: a touch that sends the ball goalwards is a shot; one that reaches
  // the goal mouth (or the keeper saves) is on target
  if (curShot && counting()) {
    const v = ball.body.linvel();
    curShot.t += STEP;
    if (!curShot.counted && curShot.t < 0.6 && v.z < -3 && ball.speed > 5) countShot();
    if (curShot.counted && !curShot.onTarget && b.z < GOAL_Z + 0.15 && b.z > GOAL_Z - 1 && Math.abs(b.x) < GOAL_HALF_W && b.y < GOAL_H) shotOnTarget();
  }
}
let lastTouch = null, curShot = null, prevBallV = null, handAgo = 99;
// (has the ball touched the grass since it was played in / last touched? - the
// stars' 'before it bounces'. The delivery's own bounce flag is only a guess
// from the predicted path, and a volley that bounced AFTER the strike was
// judged as bounced - user)
let grassSince = false;
let cueState = null;   // the release cue this step (tests: game.cue)
const CROSSBAR_CHALLENGE = 16.5;   // m out (the edge of the box) for the crossbar challenge
const counting = () => (!simulating || window.game?.statsInSim) && inPlay();
function shotOnTarget() {
  if (!curShot || !counting()) return;
  if (!curShot.counted) countShot();
  if (!curShot.onTarget) { curShot.onTarget = true; stats.bump('onTarget'); if (gameMode === 'career' && cm) matchStats().us.onT++; }
}
function countShot() {
  curShot.counted = true; stats.bump('shots');
  if (gameMode === 'career' && cm) { const m = matchStats().us; m.shots++; m.xg += curShot.xg ?? 0; if ((curShot.xg ?? 0) >= 0.3) m.big++; }
  stats.bump('xg', curShot.xg); stats.bump('xgShots');
  if (deliveries.attempt) deliveries.attempt.xg = curShot.xg;   // (shown on the result)
}
// ---------- outfield xG (user: "give every chance an xg based on the difficulty") ----------
// A pre-shot chance value from where the ball was when you hit it: the angle the
// goal mouth makes from there and the distance (the usual xG model shape), less
// for a header / a volley / anything acrobatic / off your body, and less again
// with a defender in the way or on top of you. Calibrated by hand: 2 m out
// central ~0.9, six-yard line ~0.5, penalty spot ~0.16, edge of the box ~0.07.
const XG = { base: -2.2, angle: 2.2, dist: 0.08, header: -0.8, volley: -0.3, acrobatic: -0.6, body: -0.6, slide: -0.3,
  block: -0.8, blockNear: 0.4, blockFar: 1.3, press: -0.3, pressR: 1.5, min: 0.01, max: 0.95 };
function chanceXg(b, t) {
  const dz = b.z - GOAL_Z;
  if (dz < 0.05) return XG.min;   // (on / behind the line)
  const th = Math.atan2(GOAL_HALF_W - b.x, dz) - Math.atan2(-GOAL_HALF_W - b.x, dz), d = Math.hypot(b.x, dz);
  let lg = XG.base + XG.angle * th - XG.dist * d;
  const foot = /^(foot|shin)/.test(t.part);
  if (t.part === 'head') lg += XG.header;
  else if (!foot) lg += XG.body;
  else if (t.air) lg += XG.volley;
  if (t.upside || t.feetY >= 0.5) lg += XG.acrobatic;
  if (t.slide) lg += XG.slide;
  // defenders: between the ball and the goal (fading out XG.blockNear..blockFar off
  // the line), or right on you
  for (const df of [defender, defender2]) {
    if (!df.on || df.s.slide?.knocked) continue;
    const ux = -b.x / d, uz = -dz / d, rx = df.s.x - b.x, rz = df.s.z - b.z;
    const along = rx * ux + rz * uz, lat = Math.abs(rx * uz - rz * ux);
    if (along > 0.3 && along < d) lg += XG.block * Math.min(1, Math.max(0, (XG.blockFar - lat) / (XG.blockFar - XG.blockNear)));
    if (Math.hypot(rx, rz) < XG.pressR) lg += XG.press;
  }
  return Math.min(XG.max, Math.max(XG.min, 1 / (1 + Math.exp(-lg))));
}
function xgText(x) { return `xG ${x.toFixed(2)}`; }
function fmtPlus(x) { return `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`; }
// ---------- stats + records (records.js) ----------
const stats = new Stats();
stats.curName = () => (deliveries.attempt ? deliveries.situation.name : null);   // (per-level stats: the delivery in play)
let recordSave = null;      // records broken by a goal: their replay is saved REPLAY_AFTER later
const REPLAY_AFTER = 1.5;   // s of game time kept after a record goal
function goalStats() {
  if (!counting()) return;
  shotOnTarget();
  if (curShot?.counted && sinceTouch < 3) stats.bump('xgGoals');
  const at = deliveries.attempt, name = at ? deliveries.situation.name : 'Ball at your feet';
  stats.goal(name, lastTouch, !!at);
  const g = { speed: shotMax, from: shotFrom, touch: sinceTouch < 3 ? lastTouch : null, xg: curShot && sinceTouch < 3 ? curShot.xg : null };
  const sub = [g.touch && `${Math.round(g.speed * 3.6)} km/h · ${g.from.toFixed(1)} m out`].filter(Boolean).join('');
  const broken = stats.checkRecords(g, seqTitle(), sub);
  // achievements for how it went in
  const t = g.touch;
  earn('firstGoal');
  if (t?.part === 'head') earn('header');
  if (t && /^(foot|shin)/.test(t.part) && t.air) earn('volley');
  if (t && g.speed >= 100 / 3.6) earn('rocket');
  if (t && g.from >= 20) earn('longRange');
  if (t && t.feetY >= 0.5) earn('highFlyer');
  if (t?.slide) earn('sliding');
  if (t?.upside) earn('upsideDown');
  if (stats.s.streak >= 5) earn('streak5');
  if (broken.length) earn('record');
  if (!broken.length) return;
  recordSave = { broken, start: clipStart, floor: seqFloor, t: REPLAY_AFTER, title: seqTitle(), sub };
  const b0 = broken[0];
  setTimeout(() => showToast(`NEW RECORD! ${b0.rec.name}`, b0.rec.fmt(b0.value) + (broken.length > 1 ? ` + ${broken.length - 1} more` : '') + ' · Options → RECORDS'), 1300);
}
// (a moment after the goal: cut the clip and keep it with each record it broke)
function saveRecordReplays() {
  const r = recordSave; recordSave = null;
  const clip = makeClip(r.start, recorder.count, r.floor ?? -1);
  if (!clip) return;
  for (const { rec, value } of r.broken) {
    const meta = { ...clip.meta, id: Date.now(), title: `${rec.name}: ${rec.fmt(value)}`, sub: [r.title, r.sub].filter(Boolean).join(' · '), record: rec.key };
    saveRecordReplay(rec.key, meta, clip.data).catch((e) => console.warn('record replay not saved', e));
  }
}
// frames start..end (recorder counts) + the lead-in, as a stand-alone clip
function makeClip(start, end, floor = -1) {
  const back = recorder.count - end;
  const lead = floor >= 0 ? Math.max(0, Math.min(REPLAY_LEAD * REPLAY_FPS, start - floor)) : REPLAY_LEAD * REPLAY_FPS;
  const frames = Math.min(REPLAY_MAX * REPLAY_FPS, end - start + lead, recorder.n - back);
  if (start < 0 || end - start < REPLAY_FPS || frames < REPLAY_FPS) return null;
  const clip = recorder.clip(frames + back);
  const data = clip.data.subarray(0, (clip.frames - back) * recorder.stride).slice();
  return { data, meta: { date: new Date().toISOString(), frames: clip.frames - back, stride: recorder.stride, objects: recorder.size, v: REPLAY_V, look: lookNow(),
    ballIndex: BALL_INDEX, keeperOn: keeper.on, defenderOn: defender.on, goalZ: GOAL_Z } };
}
// ---------- WARM-UP (warmup.js): guided training on the training ground ----------
const warmCone = makeCone(scene), warmHurdle = makeHurdle(scene);
const warm = new WarmUp({
  player, controller, ball, deliveries, raw: null,
  goals: () => goals,
  touchPart: () => ballTouchesPlayer(),
  cue: () => cueState,
  showCone: (at) => { warmCone.position.set(at.x, 0, at.z); warmCone.visible = true; },
  hideCone: () => { warmCone.visible = false; },
  showHurdle: (at, h) => warmHurdle.show(at, h),
  hideHurdle: () => { warmHurdle.visible = false; },
  parkBall: () => { deliveries.clear(); deliveries.attempt = null; launchIn = -1; ball.place(-30, BALL_R, 12); ball.mesh.visible = false; },
  ballToFeet: () => { ball.mesh.visible = true; ballToFeet(); },
  playIn: (name, at) => { ball.mesh.visible = true; deliveries.custom = null; deliveries.index = Math.max(0, SITUATIONS.findIndex((x) => x.name === name)); crossIn(0.8, at); },
  // IN GOAL (the keeper part, once the keeper levels are open)
  keeperOpen: () => progress.unlocked >= KEEPER_FIRST,
  inGoal: (on) => {
    if (on && !controller.keeperMode) goInGoal();
    else if (!on && controller.keeperMode) { stopKeeper(); keeper.setLevel(0); deliveries.easy = true; }   // (back to the training-ground warm-up: no keeper, all the help)
  },
  keeperSetup: (shot) => {
    keeperBox.noShots = !shot;
    keeperBox.level = shot ? { shot: { ...shot, T: Math.hypot(shot.target.x - shot.spot.x, shot.target.z - shot.spot.z) / shot.speed }, ready: 1.2, kind: 'shot' } : null;
    keeperBox.setup(0);
  },
  keeperShot: () => keeperBox.s,
  holding: () => keeperBox.holding,
  hands: () => handPoints(player),
  onFinish: (total) => { if (total === STEPS.length) localStorage.setItem(KEEPER_WARMUP_KEY, '1'); },
});
// (user: "you don't really unlock the goalkeeper until level 20, so that part of the
// warm-up isn't available until then, at which point it takes you back to it to do and
// then you continue with the levels"): heading into a keeper level before the IN GOAL
// warm-up is done takes you there first; when it's done, → carries on with that level
function keeperWarmupFirst(n) {
  if (n < KEEPER_FIRST || localStorage.getItem(KEEPER_WARMUP_KEY) || simulating) return false;
  progress.level = n; saveProgress();
  startWarmup(warm.keeperFrom);
  showToast('You\'re going in goal!', `level ${KEEPER_FIRST - 1} done - the keeper levels are open. Warm up in goal first, then it's on to level ${n}`, 4500);
  return true;
}
// the first keeper level (warm-up: the IN GOAL part shows from here on)
const KEEPER_FIRST = SITUATIONS.findIndex((s) => s.keeper) + 1;
const CROSS_KEEPER_FIRST = SITUATIONS.findIndex((s) => s.keeper?.cross) + 1;   // (31-35: crosses, headed / volleyed at you)
const KEEPER_WARMUP_KEY = 'ragdollFootball.keeperWarmupDone';
function startWarmup(i = null) {
  // (done the warm-up, the keeper levels open and the IN GOAL part not done yet: start there)
  i ??= warmDone && warm.ctx.keeperOpen() && !localStorage.getItem(KEEPER_WARMUP_KEY) ? warm.keeperFrom : 0;
  gameMode = 'warmup';
  levelResult = null; deliveries.custom = null;
  player.reset(); controller.reset(); keeper.reset();
  controller.heading = 0; movement.momentum = 0; movement.amp = 0;
  keeper.setLevel(0);           // (no keeper, and all the help, in training)
  defender.setup(null);
  deliveries.easy = true;
  warm.start(i);
}
const warmEl = document.getElementById('warmup'), [warmPartEl, warmTitleEl, warmCoachEl, warmHowEl, warmTrackEl, warmKeysEl] = warmEl.children;
const warmFillEl = warmTrackEl.firstElementChild;
let warmShown = '';
function drawWarmup() {
  warmEl.classList.toggle('off', gameMode !== 'warmup');
  if (gameMode !== 'warmup') return;
  if (warm.finished) {
    if (!localStorage.getItem(WARMUP_KEY)) localStorage.setItem(WARMUP_KEY, '1');
    warmDone = true; newHereEl.classList.add('off');
    earn('warmup');
    const inGoalToo = warm.total === STEPS.length;
    if (inGoalToo && !localStorage.getItem(KEEPER_WARMUP_KEY)) localStorage.setItem(KEEPER_WARMUP_KEY, '1');
    setText(warmPartEl, `WARM-UP · ${warm.total} / ${warm.total}`); setText(warmTitleEl, 'Warmed up!');
    setText(warmCoachEl, inGoalToo ? `That's the lot - in goal too. The keeper levels (${KEEPER_FIRST}-${KEEPER_FIRST + 4}, then crosses at ${CROSS_KEEPER_FIRST}-${CROSS_KEEPER_FIRST + 4}) are waiting.` : "That's the lot. You're ready for the real thing - the LEVELS."); setText(warmHowEl, 'Share shows the controls any time · Options → Settings → How to play has everything');
    warmFillEl.style.width = '100%'; setText(warmKeysEl, `→ ${inGoalToo && progress.level >= KEEPER_FIRST ? `on to level ${progress.level}` : 'go to the LEVELS'} · ← warm up again · Options menu`);
    warmEl.classList.add('done');
    return;
  }
  warmEl.classList.remove('done');
  const st = warm.step, v = warm.v, ok = warm.doneT >= 0;
  setText(warmPartEl, `WARM-UP ${warm.i + 1} / ${warm.total} · ${st.part}`);
  setText(warmTitleEl, ok ? `✓ ${st.title}` : st.title + (v.count ? `  ${v.count}` : ''));
  setText(warmCoachEl, ok ? ['Lovely.', 'Nice one.', 'Good.', 'Spot on.', 'Great stuff.'][warm.i % 5] : v.msg ?? st.coach);
  warmCoachEl.classList.toggle('note', !ok && !!v.msg);
  setText(warmHowEl, st.how);
  warmFillEl.style.width = `${Math.round((ok ? 1 : v.prog ?? 0) * 100)}%`;
  warmEl.classList.toggle('ok', ok);
  setText(warmKeysEl, '→ skip · ← start again · ↑ back one · Share hides the controls');
}

// ---------- instant replay (user: show it after a goal, but if he's still
// moving give him time to celebrate; and let you skip it) ----------
const INSTANT_MIN = 1.4;     // real s after the goal at the earliest
const INSTANT_QUIET = 0.6;   // real s of no input and a still body = done celebrating
const INSTANT_MAX = 7;       // real s: plays then anyway
const INSTANT_BEFORE = 3;    // s of game time before the goal it starts at most (+ the usual lead-in)
const INSTANT_AFTER = 1.2;   // s of game time after the goal it goes on for
// (full speed for the build-up, then slow motion from just before the strike
// to just after it goes in - at 100% the shot is over in a blink)
const INSTANT_SLOW = 0.45, INSTANT_SLOW_FROM = 1.1, INSTANT_SLOW_TO = 0.5;   // speed, s before / after the goal
function queueInstantReplay() {
  if (simulating || settings.instant === false || !inPlay() || gameMode === 'scramble' || gameMode === 'career') return;   // (the scramble doesn't stop for replays)
  instant = { start: Math.max(clipStart, recorder.count - INSTANT_BEFORE * REPLAY_FPS), goalAt: recorder.count, t: 0, quiet: 0 };
}
function instantWait(s, dt) {
  if (!instant || instant.rp) return;
  if (!inPlay()) { instant = null; return; }
  instant.t += dt;
  const v = player.parts.pelvis.body.linvel();
  const busy = Math.hypot(s.lx, s.ly) > 0.2 || Math.hypot(s.rx, s.ry) > 0.2 || s.l2 > 0.1 || s.r2 > 0.1 || s.jump || s.body || s.legs || Math.hypot(v.x, v.y, v.z) > 0.8;
  instant.quiet = busy ? 0 : instant.quiet + dt;
  // (still filling in the moment after the goal)
  const filled = recorder.count - instant.goalAt >= INSTANT_AFTER * REPLAY_FPS;
  if (filled && ((instant.t > INSTANT_MIN && instant.quiet > INSTANT_QUIET) || instant.t > INSTANT_MAX)) startInstant();
}
function startInstant() {
  const end = Math.min(recorder.count, instant.goalAt + INSTANT_AFTER * REPLAY_FPS);
  const clip = makeClip(instant.start, end, seqFloor);
  if (!clip) { instant = null; return; }
  instant.goalF = clip.meta.frames - 1 - (end - instant.goalAt);   // the goal's frame in the clip
  const objs = beginPlayback(clip.meta);
  if (!objs) { endPlayback(); instant = null; return; }
  const rp = new ReplayPlayer({ meta: { ...clip.meta, title: 'INSTANT REPLAY' }, data: clip.data }, objs, camera);
  rp.setView(1);
  instant.rp = rp; instant.tail = 0;
  instant.markers = deliveries.markers.map((m) => m.visible);
  deliveries.showMarkers(false);
}
function endInstant() {
  if (instant?.markers) deliveries.markers.forEach((m, i) => { m.visible = instant.markers[i]; });
  if (instant?.rp) { camSnap = true; endPlayback(); }   // (straight back to your camera, no swoop from the TV camera)
  instant = null;
}
// X / ○ skip it, △ changes the camera, ←→↑↓ skip it and then do what they do
function instantInput(P) {
  const rp = instant.rp;
  if (P.getUp) { rp.setView(rp.view === 1 ? 2 : rp.view === 2 ? 0 : 1); return false; }
  if (P.confirm || P.ballFeet || P.cross) { endInstant(); return false; }
  if (P.dLeft || P.dRight || P.dUp || P.dDown) { endInstant(); return true; }
  return false;
}

// ---------- achievements (shown one at a time, after the GOAL / record pop-ups) ----------
const achQueue = [];
let achWait = 0;
function earn(key) {
  if (!key || (simulating && !window.game?.achInSim)) return;
  const a = ach.unlock(key);
  if (a) { achQueue.push(a); achWait = Math.max(achWait, 2.2); }
}
function showAchievements(dt) {
  if ((achWait -= dt) > 0 || !achQueue.length || instant?.rp) return;
  const a = achQueue.shift();
  showToast(`🏆 ${a.name}`, `${a.desc} · achievement ${ach.count} / ${ACHIEVEMENTS.length}`, 2400);
  sound.achievement();
  achWait = 2.6;
}

// (user: nothing is stored unless you ask - "a save replay button after a
// sequence, score or miss, that saves the most recent thing that happened")
function goalForReplay() { lastResult = 'GOAL'; }
// The sequence = from the ball being played in / put at your feet to now. If
// that only just restarted (free play's ball comes back 1.5 s after a goal),
// it's the one before.
function saveLastReplay() {
  if (simulating) return;
  if (!inPlay()) return;
  // (waiting for a ball to be played in, or the ball only just came back to
  // your feet: you mean the go before. Once a ball is played in it's this one)
  const fresh = seqWaiting || (seqFeet && recorder.count - clipStart < REPLAY_FRESH * REPLAY_FPS);
  const start = fresh ? prevClip.start : clipStart, end = fresh ? prevClip.end : recorder.count;
  const floor = fresh ? prevClip.floor ?? -1 : seqFloor;
  if (start === savedClip) { showToast('Already saved', 'Options → REPLAYS to watch it'); return; }
  // (the previous sequence: leave off what came after it)
  const clip = makeClip(start, end, floor);
  if (!clip) { showToast('Nothing to save yet', 'play a ball in first'); return; }
  const seq = fresh ? prevClip : { title: seqTitle(), result: seqResult(), speed: shotMax, from: shotFrom };
  const meta = {
    ...clip.meta, id: Date.now(), title: seq.title,
    sub: [seq.result, seq.from > 0 && seq.speed > 3 && `${Math.round(seq.speed * 3.6)} km/h · ${seq.from.toFixed(1)} m out`].filter(Boolean).join(' · '),
  };
  savedClip = start;
  saveReplay(meta, clip.data)
    .then(() => { keptCount++; showToast('Replay saved', 'Options → REPLAYS to watch it or make a video'); earn('director'); })
    .catch((e) => { console.warn('replay not saved', e); showToast("Couldn't save it", 'the browser refused to store it'); });
}
const seqTitle = () => inLevels() ? `Level ${levelNo()}: ${deliveries.situation.name}${gameMode === 'sudden' ? ' (sudden death)' : ''}`
  : gameMode === 'scramble' ? 'Goalmouth scramble'
  : gameMode === 'career' && cm ? `Career: ${career.teams[0].name} v ${career.teams[cm.opp].name}, ${cm.next?.minute ?? cm.minute}'`
  : gameMode === 'practice' ? `Practice ${practice.n + 1}: ${deliveries.situation.desc}`
  : deliveries.attempt ? `Free play: ${deliveries.situation.name}` : 'Free play';
function seqResult() {
  const at = deliveries.attempt;
  if (lastResult) return lastResult;
  if (!at) return '';
  return at.disallowed ? 'No goal' : at.late ? 'Too late' : at.saved ? 'Saved' : at.touched ? 'Missed' : 'No touch';
}
// a new sequence starts: remember the one that just ended
function newSequence() {
  // (only a go that happened - not a wait for the ball cut short by ← again)
  if (!seqWaiting) prevClip = { start: clipStart, floor: seqFloor, end: recorder.count, title: seqTitle(), result: seqResult(), speed: shotMax, from: shotFrom };
  clipStart = recorder.count; seqFloor = recorder.count; lastResult = ''; shotMax = 0; shotFrom = 0; wideOoh = false;
  seqWaiting = true; seqFeet = false;
}
let seqWaiting = false, seqFeet = false;
// (user: replays always had a bit of the end of the go before) the lead-in before
// the ball is played in never reaches back past the reset that started this go
let seqFloor = 0;
const REPLAY_FRESH = 2;     // s: a sequence younger than this saves the one before
let prevClip = { start: -1, end: -1 }, savedClip = -1, lastResult = '';
let keptCount = 0;
listReplays().then((l) => { keptCount = l.length; }).catch(() => {});

// REPLAYS menu: ↑↓ pick · X watch · □ make a video · △ delete (twice) · ○ / Options back.
// Watching: X pause / play · ←→ skip (hold = scrub) · ↑↓ speed · △ camera · □ make a video · ○ / Options back.
let replayList = [], replaySel = 0, replayDelArm = null, replayPlayer = null;
let videoRec = null, videoName = '', videoTail = 0, markersVis = null;
const REPLAY_SPEEDS = [2, 1, 0.5, 0.25, 0.1];
const SKIP_PLAYING = 1, SKIP_PAUSED = 0.1;  // s of game time per ←→ press
const SCRUB_AFTER = 0.35, SCRUB_RATE = 2;    // holding ←→: after this long (real s), scrub at this many game s per real s
let scrubHeld = 0;
// holding ← / → scrubs through the replay
function replayScrub(dt) {
  const held = input.prevButtons, dir = (held.dRight ? 1 : 0) - (held.dLeft ? 1 : 0);
  if (!dir || videoRec) { scrubHeld = 0; return; }
  scrubHeld += dt;
  if (scrubHeld > SCRUB_AFTER) replayPlayer.seek(dir * SCRUB_RATE * dt * REPLAY_FPS);
}
function refreshReplays() {
  return listReplays().then((l) => { replayList = l; keptCount = l.length; replaySel = Math.max(0, Math.min(replaySel, l.length - 1)); })
    .catch((e) => console.warn('replays unavailable', e));
}
function openReplays() { gameMode = 'replays'; replayDelArm = null; refreshReplays(); }
async function watchReplay(meta, makeVideo, data = null, back = 'replays') {
  data ??= await loadReplay(meta.id);
  replayBack = back;
  // (v1, saved before everyone was recorded: the player, ball, keeper and maybe the defender -
  // a prefix of replayObjects; v2: everyone, with who was shown, the kits and the ground)
  const objs = data ? beginPlayback(meta) : null;
  if (!data || !objs) { endPlayback(); showToast("Can't play that one", 'it was saved by an older version'); return; }
  replayPlayer = new ReplayPlayer({ meta, data }, objs, camera);
  gameMode = 'replay';
  markersVis = deliveries.markers.map((m) => m.visible);
  deliveries.showMarkers(false);
  if ((meta.v ?? 1) < 2) {   // (v2 records who's shown)
    for (const m of keeper.meshes) m.visible = meta.keeperOn;
    for (const m of defender.meshes) m.visible = !!meta.defenderOn;
    for (const m of [...defender2.meshes, ...wingers.meshes, ...boxAtt.meshes, ...boxDef.meshes]) m.visible = false;   // (not recorded)
  }
  if (makeVideo) makeReplayVideo();
}
let replayBack = 'replays';   // where ○ goes from watching (My Replays or Records)
function stopWatching() {
  gameMode = replayBack;
  replayPlayer = null;
  endPlayback();
  if (markersVis) deliveries.markers.forEach((m, i) => { m.visible = markersVis[i]; });
  for (const m of keeper.meshes) m.visible = keeper.on;
  for (const m of defender.meshes) m.visible = defender.on;
  for (const m of defender2.meshes) m.visible = defender2.on;
  if (defender2.on) defender2.pose(false);
  wingers.show(wingers.on);
  if (defender.on) defender.pose(false);   // (his meshes were posed by the replay)
}
function makeReplayVideo() {
  if (!videoType()) { showToast("Can't make videos here", 'this browser has no video recorder'); return; }
  const rp = replayPlayer, m = rp.meta;
  rp.restart();
  videoTail = 0;
  const d = new Date(m.date), pad = (x) => String(x).padStart(2, '0');
  const slug = (m.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  videoName = slug ? `ragdoll-${slug}` : `ragdoll-goal-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  videoRec = startVideo(renderer.domElement);
}
// Naming a replay (user: "so we can remember which one's which"): R1 in the
// list opens a box you type the name into (keyboard); Enter / X saves,
// Esc / ○ cancels, an empty name goes back to the automatic title.
const renameBoxEl = document.getElementById('renameBox'), renameInputEl = document.getElementById('renameInput');
let renaming = null;
// (also the career's club name: m = { name, title, heading, hint, onSave(name) })
function openRename(m) {
  renaming = m;
  renameInputEl.value = m.name ?? m.title;
  renameBoxEl.querySelector('h1').textContent = m.heading ?? 'NAME THIS REPLAY';
  renameBoxEl.querySelector('.small').textContent = m.hint ?? 'type a name · Enter / X save · Esc / ○ cancel · empty = automatic name';
  renameBoxEl.classList.remove('off');
  input.keys.clear();
  renameInputEl.focus(); renameInputEl.select();
}
function closeRename(save) {
  const m = renaming;
  renaming = null;
  renameBoxEl.classList.add('off');
  renameInputEl.blur();
  if (!save || !m) return;
  const name = renameInputEl.value.trim();
  if (m.onSave) { m.onSave(name); return; }
  renameReplay(m.id, name === m.title ? '' : name).then(refreshReplays).then(() => showToast('Renamed', name || m.title))
    .catch((e) => console.warn('rename failed', e));
}
renameInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); closeRename(true); }
  else if (e.key === 'Escape') { e.preventDefault(); closeRename(false); }
});
const replayName = (m) => m.name || m.title;

// RECORDS page (menu): each record with its replay (overwritten when you beat
// it) + all-time stats. ↑↓ pick · X watch · □ make a video · △ copy to My
// Replays · ○ back.
let recordSel = 0, recordMetas = {};
function openRecords() {
  gameMode = 'records';
  listRecordReplays().then((m) => { recordMetas = m; }).catch((e) => console.warn('records unavailable', e));
}
async function recordsInput(P) {
  if (P.reset || P.ballFeet) { gameMode = 'menu'; menuSel = MENU.indexOf('records'); return; }
  // (user: the stats on the right ran off the bottom and couldn't be scrolled to -
  // ←→ scroll the page, and ↓ past the last row does too)
  const last = RECORDS.length;   // (the row after the records: ACHIEVEMENTS - moved here from Settings, user)
  if (P.dLeft || P.dRight) recordsEl.scrollTop += P.dRight ? 160 : -160;
  if (P.dDown) { if (recordSel < last) recordSel++; else recordsEl.scrollTop += 160; }
  if (P.dUp) { if (recordSel === last && recordsEl.scrollTop > 0) recordsEl.scrollTop -= 160; else recordSel = Math.max(0, recordSel - 1); }
  if (recordSel === last) {
    if (P.confirm || P.cross) { gameMode = 'achievements'; achSel = 0; sound.select(); }
    return;
  }
  const rec = RECORDS[recordSel];
  if (!(P.confirm || P.cross || P.getUp)) return;
  if (!recordMetas[rec.key]) { showToast('No replay yet', `${rec.how ?? 'score a goal'} to set the ${rec.name.toLowerCase()} record`); return; }
  const r = await loadRecordReplay(rec.key);
  if (!r) return;
  if (P.getUp) {
    // (a copy for good: My Replays keeps it even after the record is beaten)
    const meta = { ...r.meta, id: Date.now(), name: undefined, record: undefined };
    delete meta.name; delete meta.record;
    saveReplay(meta, r.data).then(() => { keptCount++; showToast('Copied to My Replays', meta.title); })
      .catch((e) => { console.warn(e); showToast("Couldn't copy it", 'the browser refused to store it'); });
    return;
  }
  watchReplay(r.meta, !!P.cross, r.data, 'records');
}
function replaysInput(P) {
  if (renaming) {   // (keyboard keys go to the box; the controller can save / cancel)
    if (P.confirm) closeRename(true); else if (P.ballFeet || P.reset) closeRename(false);
    return;
  }
  if (gameMode === 'replays') {
    if (P.reset || P.ballFeet) { gameMode = 'menu'; menuSel = MENU.indexOf('replays'); return; }
    if (P.rename && replayList[replaySel]) { openRename(replayList[replaySel]); return; }
    if (P.dUp || P.dDown) { replaySel = Math.max(0, Math.min(replayList.length - 1, replaySel + (P.dDown ? 1 : -1))); replayDelArm = null; }
    const m = replayList[replaySel];
    if (!m) return;
    if (P.getUp) {
      if (replayDelArm === m.id) { replayDelArm = null; deleteReplay(m.id).then(refreshReplays); showToast('Replay deleted', replayName(m)); }
      else { replayDelArm = m.id; showToast('Delete this replay?', '△ again to delete it'); }
    }
    if (P.confirm) watchReplay(m, false);
    else if (P.cross) watchReplay(m, true);
    return;
  }
  const rp = replayPlayer;
  if (!rp || videoRec) return; // (making a video: hands off until it's done)
  if (P.reset || P.ballFeet) { stopWatching(); return; }
  if (P.confirm) { if (rp.ended) rp.restart(); else rp.paused = !rp.paused; }
  // (user: ←→ skip back / on, ↑↓ speed - to watch a bit again and again)
  if (P.dUp || P.dDown) {
    const i = Math.max(0, Math.min(REPLAY_SPEEDS.length - 1, REPLAY_SPEEDS.indexOf(rp.speed) + (P.dDown ? 1 : -1)));
    rp.speed = REPLAY_SPEEDS[i];
    showToast(`Replay speed ${Math.round(rp.speed * 100)}%`, 'D-pad ↑ faster · ↓ slower');
  }
  // a press skips SKIP_PLAYING (paused: SKIP_PAUSED, to step through a moment);
  // holding it scrubs (replayScrub)
  if (P.dLeft || P.dRight) { rp.seek((P.dLeft ? -1 : 1) * (rp.paused ? SKIP_PAUSED : SKIP_PLAYING) * REPLAY_FPS); scrubHeld = 0; }
  if (P.getUp) { rp.setView((rp.view + 1) % VIEW_NAMES.length); showToast(VIEW_NAMES[rp.view], rp.view === 3 ? 'sticks move it - also while making a video' : '△ to change camera'); }
  if (P.cross) makeReplayVideo();
}

// Is the ball in contact with any part of the player right now?
// (returns the part touching it - 'head', 'footL'... - or null)
const playerColliders = new Map(Object.entries(player.parts).map(([name, p]) => [p.collider.handle, name]));
// (hands and arms don't count - user: "I don't want handballs to count since
// you have no control over them": a header that brushes the hand first is
// still a header, and a ball touched only by an arm wasn't touched)
const isArm = (part) => /Arm/.test(part);
// (the top of the chest - neck, collar - counts as the head: a ball that came
// off his neck said "Not a header" - user: make a header a bit wider)
const HEADER_REACH = 0.4; // m from the head's centre to the ball's centre (touching the head = ~0.23)
// any arm / hand touching the ball right now (Hand of God - arms never count as a touch)
function ballTouchesArm() {
  let hit = false;
  world.contactPairsWith(ball.collider, (other) => {
    if (hit || !playerColliders.has(other.handle) || !isArm(playerColliders.get(other.handle))) return;
    world.contactPair(ball.collider, other, (m) => { if (m.numSolverContacts() > 0) hit = true; });
  });
  return hit;
}
// (with several parts on the ball at once the one that matters wins - head,
// then foot / shin: a volley also brushing the knee came back as 'thighR' and
// didn't count as a volley)
const TOUCH_RANK = (part) => (part === 'head' ? 3 : /^(foot|shin)/.test(part) ? 2 : 1);
function ballTouchesPlayer() {
  let hit = null;
  world.contactPairsWith(ball.collider, (other) => {
    if (!playerColliders.has(other.handle)) return;
    const part = playerColliders.get(other.handle);
    if (isArm(part) || (hit && TOUCH_RANK(hit) >= TOUCH_RANK(part))) return;
    world.contactPair(ball.collider, other, (m) => { if (m.numSolverContacts() > 0) hit = part; });
  });
  if (hit === 'torso') {
    const b = ball.body.translation(), h = player.parts.head.body.translation();
    if (Math.hypot(b.x - h.x, b.y - h.y, b.z - h.z) < HEADER_REACH) hit = 'head';
  }
  return hit;
}
// (stars: 'feet off the grass' = both feet at least this high at the touch)
const AIR_FOOT_Y = 0.15; // m

// ---------- sounds from the physics: what the ball hit, footsteps, thuds ----------
// (velocities before the step; after it a sudden change = an impact, and where
// the ball is / what it touches says what it hit)
const sv = { ball: { x: 0, y: 0, z: 0 }, parts: {}, skip: 0 };
const STEP_PARTS = ['footL', 'footR'], THUD_PARTS = ['pelvis', 'torso', 'head'];
let ballHit = null;     // a touch by the player: sounded a few steps on, at the speed it leaves with
let wideOoh = false;    // (one "ooh" per near miss)
function soundBefore() {
  const v = ball.body.linvel(); sv.ball = { x: v.x, y: v.y, z: v.z };
  for (const n of [...STEP_PARTS, ...THUD_PARTS]) { const b = player.parts[n].body; sv.parts[n] = { vy: b.linvel().y, y: b.translation().y }; }
}
function soundAfter() {
  const v = ball.body.linvel(), b = ball.pos, o = sv.ball;
  // (the ball being put somewhere / played in is not an impact)
  const dv = sv.skip > 0 ? (sv.skip--, 0) : Math.hypot(v.x - o.x, v.y - o.y + 9.81 * STEP, v.z - o.z);
  if (ballHit && --ballHit.steps <= 0) {
    const sp = ball.speed, p = ballHit.part;
    if (p === 'head') sound.header(sp); else if (/^(foot|shin)/.test(p)) sound.kick(sp); else sound.body(sp);
    ballHit = null;
  }
  if (dv > 0.7 && !ballHit) {
    const part = ballTouchesPlayer() || (() => { let h = null; world.contactPairsWith(ball.collider, (c) => { if (!h && playerColliders.has(c.handle)) h = playerColliders.get(c.handle); }); return h; })();
    const nearPost = Math.abs(b.z - GOAL_Z) < 0.3 && ((Math.abs(Math.abs(b.x) - GOAL_HALF_W) < 0.3 && b.y < GOAL_H + 0.2) || (Math.abs(b.y - GOAL_H) < 0.3 && Math.abs(b.x) < GOAL_HALF_W + 0.2));
    const kp = keeper.on ? keeper.torso.translation() : null;
    if (part) ballHit = { part, steps: 3 };
    else if (nearPost) sound.post(dv);
    else if (b.z < GOAL_Z - 0.1 && b.z > GOAL_Z - 2.3 && Math.abs(b.x) < GOAL_HALF_W + 0.3 && b.y < GOAL_H + 0.3) sound.net(dv);
    else if (kp && Math.hypot(b.x - kp.x, b.y - kp.y, b.z - kp.z) < 1.6) sound.glove(dv);
    else if (b.y < BALL_R + 0.08) sound.bounce(Math.abs(v.y - o.y));
  }
  // a near miss: past the post / over the bar, close, off a shot of yours
  if (!wideOoh && curShot?.counted && b.z < GOAL_Z && b.z > GOAL_Z - 1 && !(Math.abs(b.x) < GOAL_HALF_W && b.y < GOAL_H)
    && Math.abs(b.x) < GOAL_HALF_W + 2 && b.y < GOAL_H + 1.5) { wideOoh = true; sound.ooh(); }
  // feet landing on the grass, the body hitting it
  for (const n of STEP_PARTS) {
    const was = sv.parts[n], now = player.parts[n].body.translation().y;
    if (was.y > 0.1 && now <= 0.1 && was.vy < -0.3) { if (was.vy < -2.5) sound.thud(-was.vy / 6); else sound.step(Math.min(1, -was.vy / 2)); }
  }
  for (const n of THUD_PARTS) {
    const was = sv.parts[n], vy = player.parts[n].body.linvel().y;
    if (was.y < 0.35 && was.vy < -1.5 && vy - was.vy > 1.5) sound.thud((vy - was.vy) / 4);
  }
}

// ---------- kicks that connected (stats, user: "how often I actually connected with the ball") ----------
// A kick = a strike (controller.snap) let go with the ball within KICK_NEAR of
// you; it connected if that leg's foot / shin is on the ball within KICK_HIT_TIME.
const KICK_NEAR = 2.5, KICK_HIT_TIME = 0.5;
const kickSeen = { L: null, R: null }, kickWatch = { L: null, R: null };
function partOnBall(n) {
  let on = false;
  world.contactPair(ball.collider, player.parts[n].collider, (m) => { if (m.numSolverContacts() > 0) on = true; });
  return on;
}
function trackKicks() {
  for (const leg of ['L', 'R']) {
    const sn = controller.snap?.[leg];
    if (sn && sn !== kickSeen[leg]) {
      kickSeen[leg] = sn;
      const b = ball.pos, pp = player.pelvisPos;
      if (counting() && Math.hypot(b.x - pp.x, b.y - 1, b.z - pp.z) < KICK_NEAR) { stats.bump('kicks'); kickWatch[leg] = { t: 0 }; }
    }
    const w = kickWatch[leg];
    if (!w) continue;
    w.t += STEP;
    if (partOnBall('foot' + leg) || partOnBall('shin' + leg)) { stats.bump('kicksHit'); kickWatch[leg] = null; }
    else if (w.t > KICK_HIT_TIME) kickWatch[leg] = null;
  }
}
// One physics step: controls -> pose -> physics -> goal check -> delivery tracking
// (Tried and reverted: holding a release made in the green on until the best
// moment. User: "no kicks waiting, no delay… they should get the timing right
// themselves". A kick always fires the moment the trigger is let go.)
function physicsStep(s) {
  controller.step(s, STEP, assistLevel); // pose targets + balance assist
  player.applyPose();
  // (career too: an untouched cross heading in is his - user: "on target with no intervention generally the keeper should save")
  keeper.ignoreBall = !!(deliveries.live && !deliveries.live.touched) && !scrambling() && gameMode !== 'career';   // (scramble: he deals with anything)
  keeper.step(STEP);
  const dat = deliveries.attempt;
  const dl = deliveries.live;   // (he reads the pass until it arrives, then goes for the ball itself)
  const dctx = { t: dat ? dat.t : -1, touched: !!dat?.touched, aim: dl && dl.t < dl.T ? dl.target : null };
  defender.step(STEP, dctx);
  defender2.step(STEP, { ...dctx });
  wingers.step(STEP);
  if (boxAtt.on && gameMode !== 'career') { boxAtt.show(false); boxDef.show(false); }
  if (gameMode !== 'career') for (const df of [defender, defender2]) if (df.dressed) df.dress(df.kit);   // (back in their own kit)
  if (gameMode !== 'career' && careerAttrsOn) careerAttrs(null);   // (the standard player everywhere else)
  boxAtt.step(STEP); boxDef.step(STEP);
  const hear = !simulating && sound.ready;
  if (hear) soundBefore();
  world.step(stepEvents, defenderHooks);   // (defenders vs you: found, not solved - defender.pushPlayer)
  stepEvents.clear();
  if (hear) soundAfter();
  // (the defender blocked / won it: the result panel says so, and it costs a star where a level asks)
  if (defender.afterStep() && hear && ball.speed > 2) sound.body(ball.speed);
  if (defender2.afterStep() && hear && ball.speed > 2) sound.body(ball.speed);
  defender.pushPlayer(player); defender2.pushPlayer(player);   // (you and them: equal weights, equal and opposite)
  const dwon = defender.won || defender2.won;
  if (dat && dwon && !dat.defended) { dat.defended = dwon; if (counting()) stats.bump('defended'); }
  controller.postStep(); // (air kicks: keep the trunk steady)
  if (deliveries.attempt && !deliveries.attempt.touched) {
    const part = ballTouchesPlayer();
    if (part) { deliveries.attempt.touched = true; if (counting()) { stats.bump('touched'); stats.touchedOn(deliveries.situation.name); } }
  }
  trackShot();
  trackKicks();
  checkGoal(STEP);
  if (recordSave && (recordSave.t -= STEP) <= 0) saveRecordReplays();
  deliveries.step(STEP);
  // easy mode: the release cue for the leg whose trigger is held (see deliveries.updateCue)
  const cueLeg = Math.max(s.l2 ?? 0, s.r2 ?? 0) > 0.1 ? ((s.r2 ?? 0) >= (s.l2 ?? 0) ? 'R' : 'L') : null;
  cueState = deliveries.updateCue(cueLeg ? controller.strikePlan(cueLeg) : null, camera);
  // replays: 60 frames a second of game time, and save a goal a moment after it
  if (!simulating && ++recStep % 2 === 0) { player.syncMeshes(); ball.sync(); recorder.capture(); }
  // the keeper got a hand to a shot: a save, unless it still goes in shortly
  if (keeper.justTouched) { keeper.justTouched = false; if (keeper.shotOnTarget && goalCooldown === 0) pendingSave = 0.8; }
  if (pendingSave > 0 && (pendingSave -= STEP) <= 0) {
    keeper.saves++;
    if (deliveries.attempt) deliveries.attempt.saved = true;
    if (counting()) { stats.bump('saved'); shotOnTarget(); if (gameMode === 'career' && cm) matchStats().us.saved++; }
    if (!simulating) { showToast('SAVED!', `the keeper got to it (${keeper.saves})`); sound.ooh(); }
  }
  if (inLevels()) levelStep(STEP);
  else if (gameMode === 'practice') practiceStep(STEP);
  else if (gameMode === 'scramble') scrambleStep(STEP);
  else if (gameMode === 'career') careerStep(STEP);
  else if (gameMode === 'keeper') {
    keeperBox.step(STEP);
    const ks = keeperBox.s;   // (a result that can't change now: records - else at the next shot, onFinal)
    if (ks?.result && !ks.recDone && keeperSettled(ks)) keeperRecords(ks);
  } else if (gameMode === 'warmup') {
    if (launchIn > 0) { holdBall(); if ((launchIn -= STEP) <= 0) launchNow(); }
    if (controller.keeperMode) keeperBox.step(STEP);   // (IN GOAL)
    warm.ctx.raw = s; warm.update(STEP);
  }
}

// ---------- HUD ----------
const hud = document.getElementById('hud');
const hintEl = document.getElementById('hint');
const modeEl = document.getElementById('mode');
const controlsShown = { warmup: true, play: false };   // Share toggles (per warm-up / play)
// ---------- settings (menu → SETTINGS; user: no difficulty / speed buttons in
// play - they got changed by accident). Difficulty sets the help (easy-mode
// flight line, slow-mo, aim help), the keeper and the game speed; each
// difficulty keeps its own speed.
const SETTINGS_KEY = 'ragdollFootball.settings';
const DIFFICULTIES = [
  // (the game speed comes with the difficulty - not a separate setting any more, user)
  { name: 'Easy', help: true, keeper: 1, speed: 0.5, desc: 'game at 50% speed · flight line · slow motion · aim help · easy keeper' },
  { name: 'Medium', help: true, keeper: 2, speed: 0.75, desc: 'game at 75% speed · flight line · slow motion · aim help · medium keeper' },
  { name: 'Hard', help: false, keeper: 3, speed: 1, desc: 'full speed · pure physics · no help · hard keeper' },
];
let settings = { difficulty: 0, volume: 0.8, instant: true };
try { settings = { ...settings, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { /* defaults */ }
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode */ } };
// (the warm-up's ball steps run slower - warmup.js STEPS[].speed)
const gameSpeed = () => (gameMode === 'warmup' && !warm.finished && warm.step?.speed) || DIFFICULTIES[settings.difficulty].speed;
function applyDifficulty() {
  const d = DIFFICULTIES[settings.difficulty];
  deliveries.easy = d.help;
  keeper.setLevel(d.keeper);
}
applyDifficulty();
sound.setVolume(settings.volume);
// rows: 0 difficulty, 1 sound, 2 instant replays, 3 how to play (achievements moved to RECORDS & STATS - user)
const SETTINGS_ROWS = 4, VOLUMES = [0, 0.25, 0.5, 0.8, 1];
let settingsSel = 0;
function settingsInput(P) {
  if (P.reset || P.ballFeet) { gameMode = 'menu'; menuSel = MENU.indexOf('settings'); return; }
  if (P.dUp || P.dDown) { settingsSel = (settingsSel + (P.dDown ? 1 : -1) + SETTINGS_ROWS) % SETTINGS_ROWS; sound.blip(P.dUp); }
  if (settingsSel === 3) { if (P.confirm || P.dRight) { gameMode = 'howto'; howtoEl.scrollTop = 0; sound.select(); } return; }   // HOW TO PLAY
  const step = (P.dRight || P.confirm ? 1 : 0) - (P.dLeft ? 1 : 0);
  if (!step) return;
  if (settingsSel === 1) {   // sound volume
    const i = VOLUMES.findIndex((v) => v >= settings.volume - 0.01);
    settings.volume = VOLUMES[Math.max(0, Math.min(VOLUMES.length - 1, (i < 0 ? 3 : i) + step))];
    sound.unlock(); sound.setVolume(settings.volume); saveSettings(); sound.select();
    return;
  }
  if (settingsSel === 2) { settings.instant = !settings.instant; saveSettings(); sound.select(); return; }   // instant replays
  settings.difficulty = (settings.difficulty + step + DIFFICULTIES.length) % DIFFICULTIES.length;
  applyDifficulty();
  delete settings.speeds; // (old saved per-difficulty speeds)
  saveSettings();
}
const padEl = document.getElementById('pad');
const speedEl = document.getElementById('speed');
const goalsEl = document.getElementById('goals');
const deliveryEl = document.getElementById('delivery');
const easyEl = document.getElementById('easy');
const howtoEl = document.getElementById('howto');
const settingsEl = document.getElementById('settings'), settingsOpts = [...settingsEl.querySelectorAll('.opt')];
const setDiffEl = document.getElementById('setDiff'), setDiffDescEl = document.getElementById('setDiffDesc');
const setVolEl = document.getElementById('setVol'), setVolDescEl = document.getElementById('setVolDesc'), setInstEl = document.getElementById('setInst');
const achEl = document.getElementById('achievements'), achListEl = document.getElementById('achList'), achCountEl = document.getElementById('achCount');
let achSel = 0, achShown = '';
// SETTINGS → ACHIEVEMENTS: every one, earned (with the date) or still to get
function drawAchievements() {
  const key = `${achSel}|${ach.count}`;
  if (key === achShown) return;
  achShown = key;
  setText(achCountEl, `${ach.count} / ${ACHIEVEMENTS.length}`);
  const from = Math.max(0, Math.min(achSel - 3, ACHIEVEMENTS.length - 7));
  achListEl.innerHTML = ACHIEVEMENTS.slice(from, from + 7).map((a, i) => {
    const got = ach.got[a.key];
    return `<div class="opt${from + i === achSel ? ' sel' : ''}${got ? ' got' : ''}">${got ? '🏆' : '🔒'} ${esc(a.name)}<small>${esc(a.desc)}${got ? ' · ' + new Date(got).toLocaleDateString() : ''}</small></div>`;
  }).join('');
}
const menuSettingsEl = document.getElementById('menuSettings');
const deliveryKeyEl = document.getElementById('deliveryKey');
const menuEl = document.getElementById('menu'), menuLevelEl = document.getElementById('menuLevel');
// PRACTICE in goal (user: "remove keeper sandbox and just add keeper mode to practice"):
// ← → on the PRACTICE row picks OUTFIELD / IN GOAL (in goal once the keeper levels are open)
let practiceInGoal = false;
const practiceOpen = () => import.meta.env.DEV || progress.unlocked >= KEEPER_FIRST;
// (user: "career mode should only get unlocked once you get to the keeper levels" - a career already
// under way stays open)
const careerOpen = () => practiceOpen() || !!career;
const menuCareerEl = document.getElementById('menuCareer'), menuCareerOpt = document.querySelector('#menu .opt[data-opt="2"]');
const menuPracticeEl = document.getElementById('menuPractice');
const menuOpts = [...menuEl.querySelectorAll('.opt')];
const levelEl = document.getElementById('level');
const [levelStar, levelT, levelS, levelRows, levelK] = levelEl.children;
let levelRowsShown = null;
const starsEl = document.getElementById('stars'), starRowEl = document.getElementById('starRow'), bestRunEl = document.getElementById('bestRun'), menuStarsEl = document.getElementById('menuStars');
let starsShown = '', levelselShown = '';
const menuSuddenEl = document.getElementById('menuSudden'), starNextEl = document.getElementById('starNext');
const levelselEl = document.getElementById('levelsel'), levelselListEl = document.getElementById('levelselList'), levelselStarsEl = document.getElementById('levelselStars');
const replaysEl = document.getElementById('replays'), replaysListEl = document.getElementById('replaysList'), replaysCountEl = document.getElementById('replaysCount');
const replayBarEl = document.getElementById('replayBar'), replayTitleEl = document.getElementById('replayTitle'), replayFillEl = document.getElementById('replayFill'), replayKeysEl = document.getElementById('replayKeys');
const menuReplaysEl = document.getElementById('menuReplays');
let replaysShown = '';
const sections = [...document.querySelectorAll('.sec[data-layer]')];
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
// Big pop-up when a setting changes
const toastEl = document.getElementById('toast');
let toastTimer = null;
function showToast(text, sub, ms = 1200, intro = false) {
  toastEl.classList.toggle('intro', intro);
  toastEl.innerHTML = '';
  toastEl.append(text);
  const small = document.createElement('small');
  small.textContent = sub;
  toastEl.append(small);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}
const recordsEl = document.getElementById('records'), recordsListEl = document.getElementById('recordsList'), statsBoxEl = document.getElementById('statsBox');
let recordsDrawIn = 0, recordsShown = '';
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
function drawRecords() {
  const S = stats.s, day = (iso) => new Date(iso).toLocaleDateString();
  recordsListEl.innerHTML = RECORDS.map((r, i) => {
    const v = S.records[r.key];
    const small = v ? `${esc(v.title)} · ${day(v.date)}${recordMetas[r.key] ? ' · ▶ replay' : ''}` : `not set yet - ${r.how ?? 'score one'}`;
    return `<div class="opt${i === recordSel ? ' sel' : ''}${v ? '' : ' none'}">${esc(r.name)} <b>${v ? esc(r.fmt(v.value)) : '-'}</b><small>${small}</small></div>`;
  }).join('') + `<div class="opt${recordSel === RECORDS.length ? ' sel' : ''}">🏆 Achievements <b>${ach.count} / ${ACHIEVEMENTS.length}</b><small>X to see them all</small></div>`
    + `<div class="opt none" style="opacity:0.8">Level stars <b style="color:#ffd23a">★ ${totalStars()} / ${SITUATIONS.length * 3}</b><small>up to ★★★ on each level</small></div>`
    + `<div class="opt none" style="opacity:0.8">Sudden death <b style="color:#ffd23a">${DIFFICULTIES.map((d, i) => `${d.name[0]} ${progress.sudden[i] || 0}`).join(' · ')}</b><small>most levels scored in a row - Easy · Medium · Hard</small></div>`
    + `<div class="opt none" style="opacity:0.8">Goalmouth scramble <b style="color:#ffd23a">${DIFFICULTIES.map((d, i) => `${d.name[0]} ${progress.scramble?.[i] || 0}`).join(' · ')}</b><small>most goals in one ${SCRAMBLE_TIME} s scramble - Easy · Medium · Hard</small></div>`;
  const row = (k, v) => `<div class="r"><span>${k}</span><b>${v}</b></div>`;
  const mins = Math.round(S.seconds / 60);
  let html = '<h3>ALL TIME</h3>'
    + row('Shots', S.shots) + row('On target', `${S.onTarget} · ${pct(S.onTarget, S.shots)} accuracy`)
    + row('Goals', `${S.goals} · ${pct(S.goals, S.shots)} conversion`)
    + (S.xgShots ? row('Expected goals (xG)', `${S.xg.toFixed(1)} from ${S.xgShots} shots · ${(S.xg / S.xgShots).toFixed(2)} a shot`)
      + row('Finishing (goals − xG)', `${S.xgGoals} scored vs ${S.xg.toFixed(1)} expected · ${fmtPlus(S.xgGoals - S.xg)}`) : '')
    + row('Headers / volleys / other', `${S.headers} / ${S.volleys} / ${S.others}`)
    + row('Balls played in', S.played) + row('Got a touch', `${S.touched} · ${pct(S.touched, S.played)}`)
    + row('Kicks that connected', `${S.kicksHit ?? 0} / ${S.kicks ?? 0} · ${pct(S.kicksHit ?? 0, S.kicks ?? 0)}`)
    + row('Saved by the keeper', S.saved) + row('Best scoring streak', `${S.bestStreak} in a row`)
    + row('Time played', mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`);
  const by = SITUATIONS.map((sit) => [sit.name, S.byDelivery[sit.name]]).filter(([, d]) => d?.played);
  if (by.length) html += '<h3>BY LEVEL (touched · on target · goals / goes)</h3><div class="small" style="opacity:0.7;text-align:left">more on each level: LEVELS page</div>' + by.map(([n, d]) => row(SITUATIONS.some((s) => s.name === n) ? `${SITUATIONS.findIndex((s) => s.name === n) + 1}. ${esc(n)}` : esc(n), SITUATIONS.find((s) => s.name === n)?.keeper ? `in goal · kept out ${d.kept ?? 0} / ${d.played} · caught ${d.caught ?? 0}` : `${pct(d.touched ?? 0, d.played)} · ${d.shots ? pct(d.onTarget ?? 0, d.shots) : '-'} · ${d.goals} / ${d.played}`)).join('');
  statsBoxEl.innerHTML = html;
}
function drawHud(s, dt) {
  setText(padEl, input.padName ? '' : '· press a controller button');
  setText(speedEl, `${Math.round(gameSpeed() * 100)}%`);
  setText(goalsEl, `${goals}`);
  drawScrambleClock();
  if (gameMode === 'scramble') {
    setText(deliveryEl, `Goalmouth scramble ${Math.ceil(scramble.time)} s · ${scramble.goals} goal${scramble.goals === 1 ? '' : 's'} · best ${Math.max(scrambleBest(), scramble.over ? 0 : scramble.goals)}`);
    setText(deliveryKeyEl, '□ restart');
  } else if (gameMode === 'career' && cm) {
    setText(deliveryEl, celeb ? `CELEBRATE! ${Math.ceil(celeb.t)} s · ${celebScore(celeb).score} pts${celeb.what.length ? ' · ' + celebScore(celeb).what.join(', ') : ''}` : `Career · ${career.teams[0].name} ${cm.us}-${cm.them} ${career.teams[cm.opp].name} · ${cm.next?.minute ?? cm.minute}'`);
    setText(deliveryKeyEl, celeb ? '□ done' : cm.phase === 'card' ? 'X play on' : '↑ save replay');
  } else if (gameMode === 'keeper') {
    const kt = keeperBox.tally;
    setText(deliveryEl, keeperBox.noShots ? 'In goal · shots off (↓ on) · □ back on your line' : `In goal · ${KEEPER_KINDS[keeperBox.kind]} · kept out ${kt.saves}/${kt.shots} · safe ${kt.safe} · caught ${kt.catches} · xGOT faced ${(kt.xg ?? 0).toFixed(1)} · prevented ${keeperBox.prevented >= 0 ? '+' : ''}${keeperBox.prevented.toFixed(1)}`);
    setText(deliveryKeyEl, '□ again · ○ next · ↑ shots');
  } else if (gameMode === 'practice') {
    setText(deliveryEl, `Practice ${practice.n + 1} · ${practice.scored}/${practice.played}`);
    setText(deliveryKeyEl, practice.feet ? '○ next ball · □ last ball' : '□ again · ○ next · ↓ ball');
  } else if (gameMode === 'sudden') {
    setText(deliveryEl, `${sudden.level}. ${SITUATIONS[sudden.level - 1].name}`);
    setText(deliveryKeyEl, 'one go · □ restart');
  } else {
    setText(deliveryEl, `${progress.level}. ${SITUATIONS[progress.level - 1].name}`);
    setText(deliveryKeyEl, canNext() ? '□ again · ○ next' : '□ go again');
  }
  // records + stats
  recordsEl.classList.toggle('off', gameMode !== 'records');
  document.body.classList.toggle('bigpanel', gameMode === 'records' || gameMode === 'achievements');
  if (gameMode === 'records' && ((recordsDrawIn -= dt) <= 0 || recordsShown !== `${recordSel}|${Object.keys(recordMetas)}`)) {
    recordsDrawIn = 0.5; recordsShown = `${recordSel}|${Object.keys(recordMetas)}`;
    drawRecords();
  }
  // settings
  settingsEl.classList.toggle('off', gameMode !== 'settings');
  howtoEl.classList.toggle('off', gameMode !== 'howto');
  document.body.classList.toggle('howto', gameMode === 'howto');
  achEl.classList.toggle('off', gameMode !== 'achievements');
  if (gameMode === 'achievements') drawAchievements();
  if (gameMode === 'settings') {
    const d = DIFFICULTIES[settings.difficulty];
    setText(setDiffEl, d.name); setText(setDiffDescEl, d.desc);
    setText(setVolEl, settings.volume ? `${Math.round(settings.volume * 100)}%` : 'Off');
    setText(setVolDescEl, settings.volume ? (sound.ready || !sound.ctx ? 'ball, crowd, menus · ←→ change' : 'press a key or click once to let the browser play sound') : 'no sound · ←→ change');
    setText(setInstEl, settings.instant ? 'On' : 'Off');
    settingsOpts.forEach((o, i) => o.classList.toggle('sel', i === settingsSel));
  }
  setText(menuSettingsEl, `${DIFFICULTIES[settings.difficulty].name} · speed ${Math.round(gameSpeed() * 100)}%`);
  // stars this run (a ★ for each level scored at the first try)
  // levels: this level's best stars; sudden death: how far you've got
  starRowEl.style.display = inLevels() ? '' : 'none';
  const sbest = progress.sudden[settings.difficulty] || 0;
  const sk = gameMode === 'sudden' ? `s${sudden.level}|${sudden.over}` : `l${progress.level}|${progress.stars[progress.level - 1]}`;
  if (sk !== starsShown) {
    starsShown = sk;
    starsEl.innerHTML = gameMode === 'sudden' ? `SUDDEN DEATH · ${sudden.level - 1} in a row` : starHtml(progress.stars[progress.level - 1] || 0);
  }
  setText(bestRunEl, gameMode === 'sudden' ? `best ${sbest}` : `★ ${totalStars()} / ${SITUATIONS.length * 3}`);
  // (levels: the next star to go for on this one, so you know what you're playing for)
  const ns = gameMode === 'levels' ? progress.stars[progress.level - 1] || 0 : -1;
  starNextEl.style.display = ns >= 0 ? '' : 'none';
  if (ns >= 0) setText(starNextEl, ns === 3 ? 'all three stars ✓' : `${'★'.repeat(ns + 1)} next: ${nextStar(SITUATIONS[progress.level - 1], ns)}`);
  setText(menuStarsEl, `★ ${totalStars()} / ${SITUATIONS.length * 3} · pick any level you've unlocked`);
  setText(menuSuddenEl, sbest ? `best: ${sbest} in a row (${DIFFICULTIES[settings.difficulty].name}) · miss once and you're out` : `every level in order, one go each - miss and you're out`);
  // the LEVELS page
  levelselEl.classList.toggle('off', gameMode !== 'levelsel');
  document.body.classList.toggle('levelsel', gameMode === 'levelsel');
  if (gameMode === 'levelsel') {
    const key = `${levelSel}|${progress.stars.join('')}|${progress.unlocked}`;
    if (key !== levelselShown) {
      levelselShown = key;
      setText(levelselStarsEl, `★ ${totalStars()} / ${SITUATIONS.length * 3}`);
      levelselListEl.innerHTML = SITUATIONS.map((sit, i) => {
        const open = i < progress.unlocked, st = progress.stars[i] || 0;
        const small = open ? `${esc(sit.desc)}<div class="rows">${starRows(sit, st)}</div>${i === levelSel ? levelStatsHtml(sit) : ''}` : `score level ${i} to unlock it`;
        const tag = !open ? '' : st === 3 ? '<span class="tag">COMPLETE</span>' : st ? `<span class="tag part">${st} / 3</span>` : '';
        return `<div class="opt${i === levelSel ? ' sel' : ''}${open ? '' : ' locked'}${st === 3 ? ' full' : ''}">${i + 1}. ${esc(sit.name)}${tag} <b>${open ? starHtml(st) : '🔒'}</b><small>${small}</small></div>`;
      }).join('');
      levelselListEl.children[levelSel]?.scrollIntoView({ block: 'nearest' });
    }
  } else levelselShown = '';
  // replays: the list, and the bar while watching
  document.body.classList.toggle('replaying', gameMode === 'replay' || !!instant?.rp);
  replaysEl.classList.toggle('off', gameMode !== 'replays');
  if (gameMode === 'replays') {
    const key = `${replaySel}|${replayDelArm}|${replayList.map((r) => r.id + (r.name ?? '')).join(',')}`;
    if (key !== replaysShown) {
      replaysShown = key;
      const from = Math.max(0, Math.min(replaySel - 3, replayList.length - 7));
      replaysListEl.innerHTML = '';
      if (!replayList.length) replaysListEl.textContent = 'No replays saved yet - press D-pad ↑ after a goal (or a miss) to save it.';
      replayList.slice(from, from + 7).forEach((r, i) => {
        const row = document.createElement('div');
        row.className = 'opt' + (from + i === replaySel ? ' sel' : '') + (r.id === replayDelArm ? ' del' : '');
        const d = new Date(r.date);
        row.append(replayName(r));
        const sm = document.createElement('small');
        sm.textContent = [r.name && r.title, r.sub, `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`].filter(Boolean).join(' · ');
        row.append(sm);
        replaysListEl.append(row);
      });
      setText(replaysCountEl, replayList.length ? `${replaySel + 1} of ${replayList.length}` : '');
    }
  } else replaysShown = '';
  replayBarEl.classList.toggle('off', gameMode !== 'replay' && !instant?.rp);
  if (instant?.rp) {
    const rp = instant.rp;
    setText(replayTitleEl, `INSTANT REPLAY · ${seqTitle()}`);
    replayFillEl.style.width = `${(rp.progress * 100).toFixed(1)}%`;
    setText(replayKeysEl, `X skip · △ ${VIEW_NAMES[rp.view]} · ↑ save it · Options → Settings to turn instant replays off`);
  } else if (gameMode === 'replay' && replayPlayer) {
    const rp = replayPlayer;
    setText(replayTitleEl, [replayName(rp.meta), rp.meta.sub].filter(Boolean).join(' · '));
    replayFillEl.style.width = `${(rp.progress * 100).toFixed(1)}%`;
    setText(replayKeysEl, videoRec ? (rp.view === 3 ? '● REC - making the video · sticks move the camera' : '● REC - making the video, hands off…')
      : `${rp.ended ? 'X again' : rp.paused ? 'X play' : 'X pause'} · ←→ skip · ↑↓ speed ${Math.round(rp.speed * 100)}% · △ ${VIEW_NAMES[rp.view]}${rp.view === 3 ? ' (sticks)' : ''} · □ make a video · ○ back`);
  }
  setText(menuReplaysEl, keptCount ? `${keptCount} saved · watch them · make a video` : 'D-pad ↑ saves the last go as a replay');
  // menu
  menuEl.classList.toggle('off', gameMode !== 'menu');
  document.body.classList.toggle('inmenu', gameMode === 'menu' || gameMode === 'settings'); // (no hint / layer badge over the menu)
  for (const o of menuOpts) o.classList.toggle('sel', +o.dataset.opt === menuSel);
  setText(menuPracticeEl, !practiceOpen() ? `endless random balls · ↓ ball at your feet · in goal from level ${KEEPER_FIRST}`
    : practiceInGoal ? '◂ IN GOAL ▸ shots at you · ↑ kind of shot · ↓ shots off' : '◂ OUTFIELD ▸ endless random balls · ↓ ball at your feet · ← → in goal');
  menuCareerOpt.classList.toggle('locked', !careerOpen());
  setText(menuCareerEl, careerOpen() ? 'your club through a 20-team league - matches are runs of chances, up front and in goal; earn money for upgrades'
    : `🔒 unlocks at level ${KEEPER_FIRST} (the keeper levels) - you play up front AND in goal`);
  setText(menuLevelEl, progress.allDone ? `all ${SITUATIONS.length} done · level ${progress.level}` : `level ${progress.level} of ${SITUATIONS.length}`);
  // levels: how the attempt went, and what next
  const lr = gameMode === 'career' ? careerCard() : inLevels() || gameMode === 'scramble' ? levelResult : null;
  levelEl.classList.toggle('off', !lr);
  drawCareerHub();
  if (lr) {
    levelEl.classList.toggle('win', lr.scored);
    const sh = lr.stars ? starHtml(lr.stars) : '';
    if (levelStar.innerHTML !== sh) levelStar.innerHTML = sh;
    setText(levelT, lr.title); setText(levelS, lr.sub);
    if (levelRowsShown !== (lr.html ?? '')) { levelRowsShown = lr.html ?? ''; levelRows.innerHTML = levelRowsShown; }
    setText(levelK, lr.keys ? lr.keys : gameMode === 'scramble' ? 'X / □ play again · ↑ save replay · Options menu' : gameMode === 'sudden'
      ? (sudden.over ? 'X / □ start again from level 1' : '○ next level') + ' · ↑ save replay · Options menu'
      : (canNext() ? '□ play again · ○ next level' : '□ try again') + ' · ↑ save replay · Options → LEVELS for the list');
  }
  setText(easyEl, DIFFICULTIES[settings.difficulty].name);
  hud.classList.toggle('hidden', !controlsShown[gameMode === 'warmup' ? 'warmup' : 'play']);
  document.body.classList.toggle('warmup', gameMode === 'warmup');
  drawWarmup();
  // (warm-up: the controls the current task needs are outlined)
  const want = gameMode === 'warmup' && !warm.finished ? warm.step.layer : null;
  for (const sec of sections) { sec.classList.toggle('active', sec.dataset.layer === controller.layer); sec.classList.toggle('want', sec.dataset.layer === want); }
  // (in goal, R1 is HANDS - the controller hands it over as MOVE with the arms set aside)
  const layerName = controller.hands ? 'HANDS' : { legs: 'LEGS', body: 'BODY', walk: 'MOVE' }[controller.layer];
  const layerCls = controller.hands ? 'legs' : controller.layer;
  if (modeEl.textContent !== layerName) { modeEl.textContent = layerName; modeEl.className = layerCls; }
  // (the warm-up card does the teaching; none over the result panel / instant replay - user: "You're down -
  // press △" showed through the GOAL panel)
  const hintOff = gameMode === 'warmup' || (inLevels() && levelResult) || instant?.rp || (gameMode === 'career' && cm?.phase === 'card');
  const hint = hintOff ? '' : hints.update(s, dt);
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
const stickYaw = { lx: null, rx: null };   // camera yaw each stick was pushed at (held = kept)
const RUSH_IN = 25, RUSH_OUT = 3;   // /s: how fast a kick lifts the slow-mo, and how fast it comes back
let kickRushK = 0;
const KEEPER_DIVE_SPEED = 0.25, DIVE_SLOW_IN = 8, DIVE_SLOW_OUT = 2;   // game speed mid-dive in goal; /s easing in / back out
let keeperDiveK = 1;
// (career in goal, user: "rebounds could get the slow mo too... they just fly in before you even have
// chance to think"): once your save leaves it loose for one of their attackers, through his
// follow-up, and the rebound chance's shot - × REBOUND_SLOW[difficulty] (no lifting it by pressing)
const REBOUND_SLOW = [0.4, 0.5, 0.65], REBOUND_IN = 5, REBOUND_OUT = 1.5, REBOUND_FOR = 1.5;   // easy / medium / hard; /s; s after the follow-up
let reboundK = 1;
function reboundDanger() {
  if (!cm || cm.phase !== 'defend' || !controller.keeperMode) return false;
  const s = keeperBox.s, d = cm.def;
  if (!s?.launched) return false;
  if (keeperBox.level?.kind === 'rebound' && !s.touched && !s.result) return true;   // the rebound chance's shot
  if (!d || d.cleared || d.done) return false;
  if (d.rebound) return d.since < REBOUND_FOR && ball.speed > 3 && ball.pos.z > GOAL_Z - 0.2;   // he's followed it in (till it's dead)
  return (d.looseT ?? 0) > 0 && boxAtt.on && boxAtt.men.some((w) => !w.off && Math.hypot(ball.pos.x - w.x, ball.pos.z - w.z) < BOX_CHASE.attRange);   // loose, one of theirs going for it
}
const INPUT_RUSH = 0.3, INPUT_RUSH_K = 0.7, FLICK_RATE = 6;   // real s it lasts, how much of the slow-mo it lifts, stick units / s that count as a flick
let inputRush = 0, prevIn = null;
function inputActivity(s, dt) {
  const p = prevIn;
  if (p) {
    const tr = (a, b) => (a > 0.3 && b <= 0.3) || (a < 0.15 && b >= 0.3);   // a trigger pressed or let go
    const press = (s.jump && !p.jump) || (s.legs && !p.legs) || (s.body && !p.body) || tr(s.l2, p.l2) || tr(s.r2, p.r2);
    const flick = Math.max(Math.hypot(s.lx - p.lx, s.ly - p.ly), Math.hypot(s.rx - p.rx, s.ry - p.ry)) / Math.max(dt, 1e-3) > FLICK_RATE;
    if (press || flick) inputRush = INPUT_RUSH;
  }
  prevIn = { jump: s.jump, legs: s.legs, body: s.body, l2: s.l2, r2: s.r2, lx: s.lx, ly: s.ly, rx: s.rx, ry: s.ry };
  inputRush = Math.max(0, inputRush - dt);
}
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  // slower game speed = fewer physics steps per real second (x automatic
  // slow motion as a delivery arrives, easy mode)
  // (a kick being struck lifts the slow-mo for that moment - the leg's whip
  // takes ~0.1 s of game time, which deep slow-mo stretched to ~0.5 s real:
  // a quick press has to be a quick kick, user)
  // (user: "a bit of lag when I'm in the air and flipping and quickly pressing
  // lots of buttons": any fresh press / quick flick of a stick also lifts most
  // of the slow-mo for a moment - INPUT_RUSH_K, not all: it's still there to
  // help you time things)
  const s = input.read();
  // (career: triggers / X still held from the catch or the card's X press are ignored until let go)
  if (careerTrigLock) {
    if (gameMode !== 'career' || !(s.l2 > 0.05 || s.r2 > 0.05 || s.jump)) careerTrigLock = false;
    else { s.l2 = 0; s.r2 = 0; s.jump = false; }
  }
  inputActivity(s, dt);
  const kicking = controller.kickRush;
  const rushTo = kicking ? 1 : inputRush > 0 ? INPUT_RUSH_K : 0;
  kickRushK = rushTo > kickRushK ? Math.min(rushTo, kickRushK + dt * RUSH_IN) : Math.max(rushTo, kickRushK - dt * RUSH_OUT);
  const slow = THREE.MathUtils.lerp(deliveries.slowmo, 1, kickRushK);
  // (the game speed itself is never lifted for a kick - user: time lurching faster
  // on every R2 release felt weird; game speed and ball speed stay as set)
  const speedNow = gameSpeed();
  // (in goal, user: "slow down a bit more when you're mid dive so you have time to get
  // the hands right") once a drop / spring is under way the whole game eases down to
  // KEEPER_DIVE_SPEED - a press mid-dive (the gloves) doesn't lift it
  const diving = controller.keeperMode && controller.ks?.fly > 0 && !controller.ks.push
    && player.parts.pelvis.body.translation().y > 0.35;   // (not once he's lying on the grass)
  const rbTo = reboundDanger() ? REBOUND_SLOW[settings.difficulty] ?? 0.5 : 1;
  reboundK = rbTo < reboundK ? Math.max(rbTo, reboundK - dt * REBOUND_IN) : Math.min(rbTo, reboundK + dt * REBOUND_OUT);
  const base = speedNow * slow * reboundK, diveTo = diving && base > KEEPER_DIVE_SPEED ? KEEPER_DIVE_SPEED / base : 1;
  keeperDiveK = diveTo < keeperDiveK ? Math.max(diveTo, keeperDiveK - dt * DIVE_SLOW_IN) : Math.min(diveTo, keeperDiveK + dt * DIVE_SLOW_OUT);
  acc += dt * base * keeperDiveK;
  controller.timeScale = base * keeperDiveK;

  // (replays: the free camera takes the sticks as they are - screen-relative)
  if (gameMode === 'replay' && replayPlayer) replayPlayer.steer(s, dt);
  // Camera orbit: hold R3 and move the right stick to swing the camera round
  // (the stick doesn't steer the player meanwhile); a plain click of R3 puts it
  // back to the default view.
  // (in goal there's no orbit: the keeper camera is fixed, and an orbit left over from
  // outfield play turned the sticks up to 2.6 rad while the view stayed put - user: "if you
  // ever move the default camera then his movement gets really weird", and dives going
  // the opposite way to the stick on level 23)
  if (controller.keeperMode) { if (s.cam) { s.rx = 0; s.ry = 0; } }
  else if (s.cam) {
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
  // (each stick keeps the camera angle it was pushed at until it's let go -
  // the camera swinging round for a cross used to bend a held run: "he's
  // started turning to the right... at the very start after I started moving",
  // user. Push the stick again and it follows the new view.)
  for (const [x, y] of [['lx', 'ly'], ['rx', 'ry']]) {
    const m = Math.hypot(s[x], s[y]);
    if (m < 0.15) stickYaw[x] = null;
    else if (stickYaw[x] == null) stickYaw[x] = camYawNow;
    const a = stickYaw[x] ?? camYawNow, c = Math.cos(a), sn = Math.sin(a);
    const vx = s[x], vy = s[y];
    s[x] = vx * c + vy * sn; s[y] = -vx * sn + vy * c;
  }
  // (sound: browsers start audio on a click / key; try a controller press too)
  if (Object.values(s.pressed).some(Boolean)) sound.unlock();
  // instant replay: waits for you to finish celebrating, then plays (the
  // player's input is ignored while it plays; X / ○ / Options skip it)
  instantWait(s, dt);
  if (instant?.rp) {
    const P = s.pressed, pass = P.reset ? (endInstant(), false) : instantInput(P);
    Object.assign(s, blankInput());
    if (pass) s.pressed = P;
  }
  showAchievements(dt);
  // Options: the menu (levels / free play / replays)
  const inReplays = gameMode === 'replays' || gameMode === 'replay';
  stats.tick(dt, inPlay());
  if (s.pressed.reset && !inReplays && gameMode !== 'settings' && gameMode !== 'records' && gameMode !== 'howto' && gameMode !== 'achievements' && gameMode !== 'levelsel' && gameMode !== 'careerhub') {
    if (gameMode !== 'menu') { lastMode = gameMode; gameMode = 'menu'; menuSel = Math.max(0, MENU.indexOf(lastMode === 'keeper' ? 'practice' : lastMode)); }
    else if (lastMode) gameMode = lastMode; // (Options again = back to where you were)
  }
  if (gameMode === 'menu') {
    // (the menu has the controls: the player just stands)
    if (s.pressed.dUp || s.pressed.dDown) { menuSel = (menuSel + (s.pressed.dDown ? 1 : -1) + MENU.length) % MENU.length; sound.blip(s.pressed.dUp); }
    if ((s.pressed.dLeft || s.pressed.dRight) && MENU[menuSel] === 'practice') {
      if (practiceOpen()) { practiceInGoal = !practiceInGoal; sound.blip(s.pressed.dLeft); }
      else showToast('In goal is locked', `pass level ${KEEPER_FIRST - 1} to open the keeper levels and practice in goal`);
    }
    if (s.pressed.confirm || s.pressed.cross) {
      sound.select();
      let opt = MENU[menuSel];
      if (opt === 'practice' && practiceInGoal && practiceOpen()) opt = 'keeper';
      if (controller.keeperMode && opt !== 'keeper' && opt !== 'career' && PLAY_MODES.includes(opt === 'levels' ? 'levels' : opt)) stopKeeper();
      // (career: back into the match you left, else the club page; any other mode abandons the match)
      if (cm && opt !== 'career' && PLAY_MODES.includes(opt === 'levels' ? 'levels' : opt)) { cm = null; deliveries.custom = null; if (controller.keeperMode) stopKeeper(); wearKit(PLAYER_KIT); }
      if (opt === 'career' && !careerOpen()) showToast('Career is locked', `reach level ${KEEPER_FIRST} - the keeper levels - to unlock it: in a match you're up front and in goal`);
      else if (opt === 'career') { if (cm && lastMode === 'career') gameMode = 'career'; else { cm = null; gameMode = 'careerhub'; careerShown = ''; careerSel = 0; careerResetArm = false; } }
      else if (opt === 'warmup') startWarmup();
      else if (opt === 'levels') { gameMode = 'levelsel'; levelSel = progress.level - 1; }
      else if (opt === 'sudden') startSudden();
      else if (opt === 'practice') startPractice();
      else if (opt === 'scramble') startScramble();
      else if (opt === 'keeper') startKeeper();
      else if (opt === 'replays') openReplays(); else if (opt === 'records') openRecords(); else { gameMode = 'settings'; settingsSel = 0; }
    }
    Object.assign(s, blankInput());
  } else if (gameMode === 'levelsel') {
    // the LEVELS page: every level, locked or not, with its stars - pick one
    if (s.pressed.reset || s.pressed.ballFeet) { gameMode = 'menu'; sound.blip(false); }
    if (s.pressed.dUp || s.pressed.dDown) { levelSel = Math.max(0, Math.min(SITUATIONS.length - 1, levelSel + (s.pressed.dDown ? 1 : -1))); sound.blip(s.pressed.dUp); }
    if (s.pressed.confirm || s.pressed.cross) {
      if (levelSel < progress.unlocked) { sound.select(); startLevel(levelSel + 1); }
      else showToast(`Level ${levelSel + 1} locked`, `score level ${levelSel} to unlock it`);
    }
    Object.assign(s, blankInput());
  } else if (gameMode === 'careerhub') {
    careerHubInput(s.pressed);
    Object.assign(s, blankInput());
  } else if (gameMode === 'achievements') {
    if (s.pressed.reset || s.pressed.ballFeet) gameMode = 'records';
    if (s.pressed.dUp || s.pressed.dDown) achSel = Math.max(0, Math.min(ACHIEVEMENTS.length - 1, achSel + (s.pressed.dDown ? 1 : -1)));
    Object.assign(s, blankInput());
  } else if (gameMode === 'howto') {
    if (s.pressed.reset || s.pressed.ballFeet) gameMode = 'settings';
    if (s.pressed.dUp || s.pressed.dDown) howtoEl.scrollTop += s.pressed.dDown ? 120 : -120;
    Object.assign(s, blankInput());
  } else if (gameMode === 'warmup') {
    // D-pad: → skip this one · ← start it again · ↑ back one (done: → LEVELS, ← again)
    if (warm.finished) {
      if (s.pressed.dRight) { gameMode = 'levels'; startLevel(progress.level); }
      if (s.pressed.dLeft) startWarmup();
    } else {
      if (s.pressed.dRight) warm.next();
      if (s.pressed.dLeft) warm.begin();
      if (s.pressed.dUp) warm.start(warm.i - 1);
    }
  } else if (inReplays) {
    replaysInput(s.pressed);
    Object.assign(s, blankInput());
  } else if (gameMode === 'settings') {
    settingsInput(s.pressed);
    Object.assign(s, blankInput());
  } else if (gameMode === 'records') {
    recordsInput(s.pressed);
    Object.assign(s, blankInput());
  } else if (gameMode === 'levels') {
    // (user: game / level controls are all on the D-pad, the buttons are for
    // the player - △ to get up used to save the replay on the result panel)
    // (save is ↑, further from the thumb - ↓ got pressed by accident - user)
    // (user: □ ○ aren't used by the player in levels, so they play again / go
    // on; ←→ step through the levels; ↓ does nothing, so no accidental saves)
    const goNext = () => {
      if (canNext()) startLevel(progress.level + 1);
      else if (progress.level < SITUATIONS.length) showToast(`Level ${progress.level + 1} locked`, `${SITUATIONS[progress.level - 1].keeper ? 'keep out' : 'score'} level ${progress.level} to unlock it`);
    };
    if (s.pressed.dUp) saveLastReplay();                                          // ↑ save replay
    if (s.pressed.cross) startLevel(progress.level);                              // □ play this level again
    if (s.pressed.ballFeet || s.pressed.dRight) goNext();                         // ○ / → next level
    if (s.pressed.dLeft && progress.level > 1) startLevel(progress.level - 1);    // ← previous level
  } else if (gameMode === 'sudden') {
    // one go at each: ○ / → on to the next after a goal, □ from the top once out
    if (s.pressed.dUp) saveLastReplay();
    if (levelResult && levelResult.scored && !sudden.over && (s.pressed.ballFeet || s.pressed.dRight)) { sudden.level++; playLevel(sudden.level); }
    // (user: "needs a quicker way to restart") □ starts again from level 1 any
    // time except straight after a goal; once out, X does too
    else if (s.pressed.cross && (sudden.over || !levelResult)) startSudden();
    else if (sudden.over && levelResult && s.pressed.confirm) startSudden();
  } else if (gameMode === 'scramble') {
    if (s.pressed.dUp) saveLastReplay();
    if (s.pressed.cross || (scramble.over && s.pressed.confirm)) startScramble();
  } else if (gameMode === 'career') {
    // the card between chances: X plays on (the player just stands meanwhile)
    if (s.pressed.dUp) saveLastReplay();
    if (celeb && s.pressed.cross) celeb.t = 0;   // (□: done celebrating)
    if (cm?.phase === 'card') {
      if (s.pressed.confirm) careerContinue();
      Object.assign(s, blankInput());
    }
  } else if (gameMode === 'practice') {
    // □ this ball again · ○ / → the next one now · ← the one before · ↑ save replay
    if (s.pressed.dUp) saveLastReplay();
    if (s.pressed.cross) playPractice(practice.n);
    if (s.pressed.ballFeet || s.pressed.dRight) playPractice(practice.n + 1);
    if (s.pressed.dLeft && practice.n > 0) playPractice(practice.n - 1);
    if (s.pressed.dDown) practiceFeet();                                          // ↓ ball at your feet (free play)
  } else if (gameMode === 'keeper') {
    // □ this shot again · ○ / → the next · ← the one before · ↑ kind of shot · ↓ shots on / off
    // (shots off: □ / ○ / → / ← just put you back on your line)
    if (s.pressed.dDown) {
      keeperBox.noShots = !keeperBox.noShots; keeperBox.setup(keeperBox.n + 1);
      showToast(keeperBox.noShots ? 'Shots OFF' : 'Shots ON', keeperBox.noShots ? 'practise your dives · □ back on your line · ↓ shots on' : '↓ to turn them off', 1800);
    }
    if (s.pressed.dUp) { keeperBox.kind = (keeperBox.kind + 1) % KEEPER_KINDS.length; keeperBox.setup(keeperBox.n + 1); showToast(`Shots: ${KEEPER_KINDS[keeperBox.kind]}`, '↑ to change', 1500); }
    if (s.pressed.cross) keeperBox.setup(keeperBox.n);
    if (s.pressed.ballFeet || s.pressed.dRight) keeperBox.setup(keeperBox.n + 1);
    if (s.pressed.dLeft && keeperBox.n > 0) keeperBox.setup(keeperBox.n - 1);
  }
  // Share: the controls panel (shown in the warm-up, hidden in levels / free
  // play unless you ask - user)
  if (s.pressed.toggleHelp) { const k = gameMode === 'warmup' ? 'warmup' : 'play'; controlsShown[k] = !controlsShown[k]; }
  // the warm-up is on the training ground, everything else in the stadium
  const training = gameMode === 'warmup' || (gameMode === 'menu' && lastMode === 'warmup');
  // (career: the club's own ground - yours at home and on the club page, theirs away)
  const ground = training ? null : careerGround();
  // (a replay: the ground it was played at)
  const venueKey = replayVenue ?? (training ? 'training' : ground ? JSON.stringify(ground) : 'stadium');
  if (venueKey !== venueShown) { venueShown = venueKey; const club = venueKey.startsWith('{'); venue.show(club ? 'club' : venueKey, club ? JSON.parse(venueKey) : null); }
  if (sound.crowdOn === training) sound.setCrowd(!training);   // (no crowd at the training ground)
  // (the warm-up's cone + ring and hurdle stayed up after going to the LEVELS - user)
  if (inPlay() && (warmCone.visible || warmHurdle.visible)) { warmCone.visible = false; warmHurdle.visible = false; }

  // (user: "pause should genuinely pause it when the options come up"): the menu
  // and its pages over a game in progress freeze it until you go back
  const suspended = lastMode && MENU_PAGES.includes(gameMode) && PLAY_MODES.includes(lastMode);
  if (simulating || window.game?.paused || gameMode === 'replay' || instant?.rp || suspended) acc = 0; // paused: physics frozen, camera still follows
  while (acc >= STEP) {
    physicsStep(s);
    acc -= STEP;
  }
  // watching a replay: the recorded poses and camera instead of the game's
  if (gameMode === 'replay' && replayPlayer) {
    replayScrub(dt);
    replayPlayer.update(dt);
    drawHud(s, dt);
    renderer.render(scene, camera);
    // (making a video: hold the last frame a moment, then save the file)
    if (videoRec && replayPlayer.ended && (videoTail += dt) > 0.6) {
      const v = videoRec, name = videoName; videoRec = null; replayPlayer.paused = true;
      v.stop(name).then(() => showToast('Video saved', `${name} - in your downloads`));
    }
    requestAnimationFrame(frame);
    return;
  }
  // the instant replay after a goal (back to the game a moment after it ends)
  if (instant?.rp) {
    const rp = instant.rp, toGoal = (rp.f - instant.goalF) / REPLAY_FPS;
    rp.speed = toGoal > -INSTANT_SLOW_FROM && toGoal < INSTANT_SLOW_TO ? INSTANT_SLOW : 1;
    rp.update(dt);
    if (instant.rp.ended && (instant.tail += dt) > 0.5) endInstant();
    drawHud(s, dt);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
    return;
  }
  player.syncMeshes();
  ball.sync();

  // Camera: behind and slightly above the player, looking towards goal. While
  // a delivery is coming in it pulls back, rises and swings away from the ball's
  // side, and looks partly towards the ball, so you can watch it arrive.
  const pp = player.pelvisPos;
  // (also while the ball waits to be played in: the camera is already in place)
  const frameOn = (b) => ({ ball: new THREE.Vector3(b.x, b.y, b.z), dist: Math.hypot(b.x - pp.x, b.z - pp.z) });
  // (scramble: between balls it stays framed - on the next crosser as soon as he's
  // known, then on his ball - instead of cutting back to the plain view, user)
  const scrambleNext = scrambling() && !scramble.over && scramble.endIn < 0 && scramble.next >= 0
    ? (scramble.prepared ? deliveries.situation.start : wingers.men[scramble.crosser].home) : null;
  // (...and a ball knocked about by the defenders / keeper stays framed until YOU touch it)
  const scrambleLoose = scrambling() && !scramble.over && scramble.next < 0 && deliveries.attempt && !deliveries.attempt.touched ? ball.pos : null;
  const fr = deliveries.framing() ?? (launchIn > 0 ? frameOn(deliveries.situation.start) : scrambleNext ? frameOn(scrambleNext) : scrambleLoose ? frameOn(scrambleLoose) : null);
  if (camRedecide) { camAutoSide = null; camRedecide = false; }
  const want = fr
    ? { back: Math.min(CAM_BACK_MAX, 3.6 + 0.35 * fr.dist), up: Math.min(3.4, 1.9 + 0.1 * fr.dist), side: 1.2, look: 0.3, fov: 70 }
    // (placed below, KEEPER_CAM; a narrow window widens the view so both posts stay in it)
    : controller.keeperMode ? { back: 4, up: 3.5, side: 0, look: 0, fov: Math.min(85, Math.max(KEEPER_CAM.fov, 2 * Math.atan(1 / camera.aspect) * 180 / Math.PI)) }
    : { back: 3.6, up: 1.9, side: 1.2, look: 0, fov: 55 };
  const snap = camSnap; camSnap = false;
  for (const k of ['back', 'up', 'side', 'look', 'fov']) camFrame[k] += (want[k] - camFrame[k]) * (snap ? 1 : Math.min(1, dt * 2.5));
  if (Math.abs(camera.fov - camFrame.fov) > 0.05) { camera.fov = camFrame.fov; camera.updateProjectionMatrix(); }  camTarget.lerp(new THREE.Vector3(pp.x, 1.0, pp.z), snap ? 1 : 0.1);
  // Crosses: the camera swings round a little towards the wing the ball comes
  // from, so its flight across you shows some depth (from straight behind it's
  // hard to tell whether it'll pass in front of or behind your head). Decided
  // once per delivery; a camera you've swung round yourself (R3) wins.
  // (the view turns TOWARDS the wing the ball comes from - the camera orbits
  // the other way round you - and only for crosses from wide: a ball dropping
  // over you from behind, the overhead kick, is best seen straight on)
  if (snap) camAutoSide = null; // (decided afresh for this delivery)
  if (fr && camAutoSide == null) {
    const dx = fr.ball.x - pp.x, dz = fr.ball.z - pp.z;
    camAutoSide = Math.abs(dx) > Math.max(CAM_AUTO_WIDE, Math.abs(dz) * 0.7) ? -Math.sign(dx) : 0;
  }
  if (!fr) camAutoSide = null;
  camAuto += ((camOrbit.manual ? 0 : CAM_AUTO_YAW * (camAutoSide ?? 0)) - camAuto) * (snap ? 1 : Math.min(1, dt * 2));
  // (in goal: the camera behind you, looking out - the sticks turn with it)
  const inGoal = controller.keeperMode && (!MENU_PAGES.includes(gameMode) || PLAY_MODES.includes(lastMode));
  camYawNow = inGoal ? Math.PI + keeperCamYaw : camOrbit.yaw + camAuto;
  {
    const c = Math.cos(camYawNow), sn = Math.sin(camYawNow);
    const ox = camFrame.side * c + camFrame.back * sn, oz = -camFrame.side * sn + camFrame.back * c;
    // (not in goal: there it's KEEPER_CAM alone - both pulling each frame left it halfway)
    if (!inGoal) camera.position.lerp(new THREE.Vector3(camTarget.x + ox, Math.max(0.4, camFrame.up + camOrbit.pitch * 2), camTarget.z + oz), snap ? 1 : 0.08);
  }
  const lookAt = new THREE.Vector3(camTarget.x - 2 * Math.sin(camYawNow), 1.0, camTarget.z - 2 * Math.cos(camYawNow));
  if (fr) camBall.copy(fr.ball);
  lookAt.lerp(camBall, camFrame.look);
  camera.lookAt(lookAt);
  // (tests / screenshots: game.camView = { pos: [x, y, z], look: [x, y, z] } holds the camera there)
  // In goal (user: "hard to get perspective of your goal and where the ball is… often
  // blocked by the keeper himself"): up behind the goal, above the bar, looking out
  // down the pitch - you, the posts and bar and the striker all in view, the net faded.
  // (user, v3: "closer to what the keeper sees and maybe angle slightly to match where the
  // ball is coming from to help judge the angle"): lower and nearer, just over his head, and
  // swung round his spot KEEPER_CAM.turn of the way towards the ball's bearing (≤ turnMax),
  // read only while the ball is out on the pitch, eased (turnRate / s) - the sticks turn with it
  if (inGoal) {
    const b = ball.pos, pz = GOAL_Z + KEEPER_SPOT;
    const wantX = Math.max(-KEEPER_CAM.slideMax, Math.min(KEEPER_CAM.slideMax, KEEPER_CAM.side * pp.x));
    keeperCamX = snap ? wantX : keeperCamX + (wantX - keeperCamX) * Math.min(1, KEEPER_CAM.slideRate * dt);
    const px = keeperCamX;
    if (b.z > GOAL_Z + 4) keeperCamWant = Math.max(-KEEPER_CAM.turnMax, Math.min(KEEPER_CAM.turnMax, KEEPER_CAM.turn * Math.atan2(b.x - px, b.z - pz)));
    keeperCamYaw = snap ? keeperCamWant : keeperCamYaw + (keeperCamWant - keeperCamYaw) * Math.min(1, KEEPER_CAM.turnRate * dt);
    const sx = Math.sin(keeperCamYaw), cz = Math.cos(keeperCamYaw), r = KEEPER_CAM.back + KEEPER_SPOT;
    camera.position.set(px - sx * r, KEEPER_CAM.up, pz - cz * r);
    camera.lookAt(px + sx * KEEPER_CAM.lookOut, KEEPER_CAM.lookY, pz + cz * KEEPER_CAM.lookOut);
  }
  if (netFaded !== inGoal) { netFaded = inGoal; venue.netSeeThrough?.(inGoal ? KEEPER_CAM.net : 1); }
  // the crossbar fades while it's between the camera and the ball, your head or gloves
  // (user: the lower camera looks past it)
  {
    const barM = scene.userData.goalBar?.material;
    let hide = false;
    if (inGoal && barM) {
      const c = camera.position;
      const pts = [ball.body.translation(), player.parts.head.body.translation(),
        player.parts.lowerArmL.body.translation(), player.parts.lowerArmR.body.translation()];
      for (const p of pts) {
        const dz = p.z - c.z; if (Math.abs(dz) < 1e-3) continue;
        const k = (GOAL_Z - c.z) / dz; if (k <= 0 || k >= 1) continue;   // the line of sight crosses the goal line
        const y = c.y + (p.y - c.y) * k, x = c.x + (p.x - c.x) * k;
        if (Math.abs(y - GOAL_H) < BAR_FADE_NEAR && Math.abs(x) < GOAL_HALF_W + BAR_FADE_NEAR) { hide = true; break; }
      }
    }
    if (barM) {
      const to = hide ? BAR_FADE : 1;
      barM.opacity += Math.sign(to - barM.opacity) * Math.min(Math.abs(to - barM.opacity), dt * 6);
      barM.depthWrite = barM.opacity > 0.95;
    }
  }
  // (user: "sometimes the ball gets obscured by the keeper's own body"): in goal, while the
  // line from the camera to the ball passes through him (any part within its own size +
  // BODY_FADE_NEAR of the line, between the camera and the ball), he goes see-through
  {
    let hide = false;
    if (inGoal && !keeperBox.holding) {
      const c = camera.position, b = ball.body.translation();
      const lx = b.x - c.x, ly = b.y - c.y, lz = b.z - c.z, l2 = lx * lx + ly * ly + lz * lz;
      for (const [name, part] of Object.entries(player.parts)) {
        const p = part.body.translation();
        const t = ((p.x - c.x) * lx + (p.y - c.y) * ly + (p.z - c.z) * lz) / (l2 || 1);
        if (t <= 0 || t >= 1) continue;
        const dx = c.x + lx * t - p.x, dy = c.y + ly * t - p.y, dz = c.z + lz * t - p.z;
        const r = (name === 'torso' ? 0.22 : name === 'pelvis' || name === 'head' ? 0.16 : 0.1) + BODY_FADE_NEAR;
        if (dx * dx + dy * dy + dz * dz < r * r) { hide = true; break; }
      }
    }
    bodyFade += Math.sign((hide ? BODY_FADE : 1) - bodyFade) * Math.min(Math.abs((hide ? BODY_FADE : 1) - bodyFade), dt * 8);
    player.setFade(bodyFade);
  }
  if (window.game.camView) { const v = window.game.camView; camera.position.set(...v.pos); camera.lookAt(...v.look); }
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
  camera, scene, camView: null,
  player, world, input, controller, movement, attributes: ATTRIBUTES, ball, ballToFeet, crossIn, deliveries, SITUATIONS, keeper, KEEPER_LEVELS, defender, stats, chanceXg,
  get goals() { return goals; },
  sound, achievements: ach, get instant() { return instant; }, settings,
  get mode() { return gameMode; }, set mode(m) { gameMode = m; },
  progress, startLevel, startSudden, frame, get cue() { return cueState; }, // (frame: one real frame by hand - tests in a hidden pane)
   get sudden() { return sudden; }, get levelResult() { return levelResult; }, get practice() { return practice; }, startPractice, get scramble() { return scramble; }, startScramble, keeperBox,
  get career() { return career; }, set career(c) { career = c; }, get cm() { return cm; }, get celeb() { return celeb; }, startCeleb, celebScore, startCareerMatch, careerContinue, careerChanceOver, newCareer, careerCard, boxAtt, boxDef, startKeeper, stopKeeper, defender2, wingers, playPractice, practiceSituation, warm, startWarmup, venue,
  replays: { recorder, list: listReplays, load: loadReplay, remove: deleteReplay, open: openReplays, watch: watchReplay, get player() { return replayPlayer; }, stop: stopWatching, video: makeReplayVideo,
    // (tests: game.sim doesn't record - capture yourself in onStep, then save the last `sec` s)
    saveLast: saveLastReplay, newSequence, records: { stats, open: openRecords, list: listRecordReplays, load: loadRecordReplay, draw: drawRecords, input: recordsInput }, openRename, closeRename, input: replaysInput, get kept() { return keptCount; },
    get listed() { return replayList; }, makeClip, watch: watchReplay, stopWatching, recorder, startScramble, get seq() { return { clipStart, seqFloor, count: recorder.count }; } },
  get assist() { return assistLevel; }, set assist(v) { assistLevel = v; }, get reboundK() { return reboundK; },
  reset() { player.reset(); controller.reset(); movement.momentum = 0; movement.amp = 0; },
  sim(seconds, inputs = {}, onStep = null) {
    simulating = true;
    controller.timeScale = this.simTimeScale ?? 1; // (tests run at normal pose timing; set simTimeScale to act like slow-mo / a slow game speed)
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

// Prepare every material's shader up front (both grounds, the flight line and
// ghost ball, everything hidden): three.js compiles a shader the first time
// something is drawn, and the game froze for ~1 s the first time a ball was
// played in (user: "the random big lag where he won't raise his leg"). The
// flight line is empty until a delivery, so one is set up (unseen) just for this.
{
  try { deliveries.launch(); } catch { /* not critical */ }
  const hidden = [];
  scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  try { renderer.compile(scene, camera); renderer.render(scene, camera); } catch { /* not critical */ }   // (the render does the shadow pass's shaders too)
  for (const o of hidden) o.visible = false;
  deliveries.clear(); deliveries.attempt = null;
}
ballToFeet();
requestAnimationFrame(frame);

// Deliveries: the balls played in for you to finish (milestone 4).
// Each situation launches the ball so it arrives at a chosen point after a
// chosen time, with the ball's air drag accounted for. In easy mode the
// predicted flight is drawn (a line, plus a ring where you should meet it and a
// mark where it would land), the camera frames the ball, the game eases into
// slow motion as it arrives, and headers are nudged towards the goal.
import * as THREE from 'three';
import { BALL_R, BALL_DRAG } from './ball.js';

const G = 9.81;

// Positions are relative to the player, in world directions: -z = towards the
// goal, +x = the right wing (as seen from behind, the default camera).
// Fixed, preset situations - exactly the same every time. All positions are
// in world metres: x = across the pitch (+ = right wing as seen from behind),
// z = towards the goal is negative (goal line at z = -11, spawn / penalty spot
// at 0). player: where you're put, facing the goal. start: where the ball is
// played from. target: where (and how high) it arrives - you have to move
// there (the spot on the grass shows it). T: seconds in the air.
export const SITUATIONS = [
  // (easiest first) stars (user): 1 = score it; 2 = score it with stars[0]; 3 =
  // with stars[0] AND stars[1]. Judged on the scoring touch (main.js starsFor):
  // part head / foot (or shin), air = both feet off the grass, noBounce = it
  // hadn't bounced, slide = sliding / diving, oneTouch = your only touch, kmh =
  // shot speed.
  // (user: "there should probably be one or two easy levels at the start" - two
  // rolled balls, plenty of time, before the first cross)
  {
    name: 'Tap-in', desc: 'rolled gently across the six-yard box - get to it and put it in',
    player: { x: -0.8, z: -4.5 }, start: { x: 7, y: BALL_R, z: -7 }, target: { x: 0.3, y: BALL_R, z: -6.2 }, T: 1.9, ground: true,
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 30, text: '30 km/h or more' }],
  },
  // (user: "new level batches on a multiple of 5 - a few more levels before the
  // defender, increasing difficulty": Cut-back, Chest and shoot, Back post volley)
  {
    name: 'Cut-back', desc: 'pulled back from the byline along the grass - meet it first time',
    player: { x: -0.8, z: -1.4 }, start: { x: 8, y: BALL_R, z: -10.3 }, target: { x: 0.3, y: BALL_R, z: -3.3 }, T: 1.6, ground: true,
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 45, text: '45 km/h or more' }],
  },
  {
    name: 'Penalty spot', desc: 'rolled across to the penalty spot - pick your corner',
    player: { x: 0, z: 0.8 }, start: { x: -7, y: BALL_R, z: 1.5 }, target: { x: 0, y: BALL_R, z: -0.2 }, T: 2.0, ground: true, window: 4,
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 60, text: '60 km/h or more' }],
  },
  {
    name: 'Low cross', desc: 'low across the six-yard box - run on and slide or dive onto it',
    player: { x: 0, z: -2.5 }, start: { x: 13, y: 0.15, z: -10 }, target: { x: 0, y: 0.3, z: -6.5 }, T: 1.45,
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { slide: true, text: 'sliding or diving' }],
  },
  {
    name: 'Header', desc: 'cross from the right wing - step across and meet it at head height',
    player: { x: 1, z: -5 }, start: { x: 15, y: 0.3, z: -8 }, target: { x: 0, y: 1.65, z: -6 }, T: 1.5,
    stars: [{ part: 'head', text: 'a header' }, { air: true, text: 'feet off the grass' }],
  },
  {
    name: 'Side volley', desc: 'cross from the left wing, waist high - open your hip to it',
    player: { x: -0.5, z: -4.8 }, start: { x: -15, y: 0.3, z: -8 }, target: { x: 0.5, y: 0.8, z: -6 }, T: 1.65,
    stars: [{ part: 'foot', noBounce: true, text: 'a volley - before it bounces' }, { kmh: 50, text: '50 km/h or more' }],
  },
  {
    name: 'Knock-down', desc: 'headed down to bounce in front of you - half-volley it',
    player: { x: 0, z: 0 }, start: { x: -0.7, y: 3.2, z: -6 }, target: { x: -1, y: BALL_R, z: -2.5 }, T: 1.3,
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 60, text: '60 km/h or more' }],
  },
  {
    name: 'Chest and shoot', desc: 'looped in at chest height - take it down, then shoot before the defence gets back',
    player: { x: 0, z: -0.9 }, start: { x: -6, y: 0.3, z: -9 }, target: { x: 0.2, y: 1.3, z: -2.1 }, T: 1.5, window: 5,
    stars: [{ minTouches: 2, text: 'control it first - two touches or more' }, { kmh: 50, text: '50 km/h or more' }],
  },
  {
    name: 'Diving header', desc: 'chest-high across the six-yard box - lean (L1) then jump (X) to dive at it',
    player: { x: 0, z: -2.5 }, start: { x: 13, y: 0.4, z: -10 }, target: { x: 0, y: 1.0, z: -6.5 }, T: 1.45,
    stars: [{ part: 'head', air: true, text: 'a header, feet off the grass' }, { kmh: 35, text: '35 km/h or more' }],
  },
  // (user: the old 'Edge of the box' was far too like the knock-down - this one
  // comes from BEHIND you, over your shoulder, and you meet it facing the goal)
  {
    name: 'Over the shoulder', desc: 'lofted from behind you, dropping over your shoulder - volley it before it lands',
    player: { x: 0.5, z: -3 }, start: { x: -5, y: 0.3, z: 14 }, target: { x: -0.4, y: 0.7, z: -5.5 }, T: 1.9,
    stars: [{ part: 'foot', noBounce: true, text: 'a volley - before it bounces' }, { kmh: 60, text: '60 km/h or more' }],
  },
  {
    name: 'Back post volley', desc: 'over-hit cross from the right, dropping at the back post at knee height - get across and volley it',
    player: { x: 1.2, z: -4.2 }, start: { x: 15, y: 0.3, z: -9 }, target: { x: -1.8, y: 0.55, z: -6.5 }, T: 1.5,
    stars: [{ part: 'foot', noBounce: true, text: 'a volley - before it bounces' }, { kmh: 50, text: '50 km/h or more' }],
  },
  // (user: level 4 was too early for the overhead kick)
  {
    name: 'Overhead kick', desc: 'back to goal, the ball drops towards you - over your head into the net',
    player: { x: 0, z: -6.2, yaw: Math.PI }, start: { x: 3, y: 0.3, z: 10 }, target: { x: 0.3, y: 1.35, z: -5.2 }, T: 1.9,
    stars: [{ part: 'foot', noBounce: true, text: 'kicked before it bounces' }, { air: true, text: 'feet off the grass' }],
  },
  // (the last three are high, flat crosses)
  {
    name: 'Jumping header', desc: 'high, flat cross from the left - jump (X) and head it in the air, before it bounces',
    player: { x: -1, z: -4.5 }, start: { x: -15, y: 0.3, z: -9 }, target: { x: 0.5, y: 2.15, z: -6.5 }, T: 1.35,
    stars: [{ part: 'head', noBounce: true, text: 'a header before it bounces' }, { air: true, text: 'feet off the grass' }],
  },
  {
    name: 'Scissor kick', desc: 'flat cross from the right, chest high - feet off the grass, scissor it before it bounces',
    player: { x: -1.5, z: -4.5 }, start: { x: 14, y: 0.3, z: -9.5 }, target: { x: 0, y: 1.35, z: -6 }, T: 1.2, // (user: flatter - was 1.5)
    stars: [{ part: 'foot', noBounce: true, text: 'kicked before it bounces' }, { air: true, text: 'feet off the grass' }],
  },
  {
    name: 'Flying volley', desc: 'driven across from the left at hip height - jump and volley it before it bounces',
    player: { x: 0.8, z: -4 }, start: { x: -13, y: 0.3, z: -8 }, target: { x: -0.5, y: 1.0, z: -6 }, T: 1.25,
    stars: [{ part: 'foot', noBounce: true, air: true, text: 'a volley, feet off the grass' }, { kmh: 60, text: '60 km/h or more' }],
  },
  // ---- 16-20: a defender (defender.js, user: "a defender who could challenge
  // you for the ball and try to block your shots"). ground = rolled along the
  // grass; window = s after the arrival to score in (default SCORE_WINDOW);
  // defender: { mode, at, to, go, gap, range, speed, acc, react, reach } ----
  {
    name: 'Beat the block', desc: 'rolled across the edge of the box, a defender steps across to block - hit it first time, hard, past him',
    player: { x: -1, z: 4 }, start: { x: 9, y: BALL_R, z: 2 }, target: { x: 0.2, y: BALL_R, z: 3 }, T: 1.6, ground: true,
    defender: { mode: 'block', at: { x: -0.3, z: -1.5 }, gap: 4.5, range: 2.5, speed: 3, react: 0.3, reach: 0.9 },
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 70, text: '70 km/h or more' }],
  },
  {
    name: 'Take a touch', desc: 'played to your feet, a defender charges out - first time and he blocks it: take a touch past him, then shoot',
    player: { x: 0, z: 3.2 }, start: { x: -7, y: BALL_R, z: 7 }, target: { x: 0.3, y: BALL_R, z: 2.4 }, T: 1.8, ground: true, window: 5,
    defender: { mode: 'press', at: { x: 0.5, z: -3.5 }, go: 0.5, gap: 1.3, speed: 4, acc: 7, react: 0.3, reach: 1.0 },
    stars: [{ minTouches: 2, noDefender: true, text: 'a touch past him - he never touches it' }, { kmh: 60, text: '60 km/h or more' }],
  },
  {
    name: 'Near post', desc: 'low cross, a defender racing you to it - attack the near post and get there before him',
    player: { x: 0.5, z: -2.5 }, start: { x: 13, y: 0.15, z: -10 }, target: { x: 1.2, y: 0.3, z: -6.8 }, T: 1.45,
    defender: { mode: 'intercept', at: { x: -2.5, z: -8.5 }, to: { x: -0.1, z: -6.5 }, go: 0.2, gap: 1.5, range: 3, speed: 3.4, react: 0.3, reach: 1.0 },
    stars: [{ oneTouch: true, text: 'first time - one touch' }, { kmh: 40, text: '40 km/h or more' }],
  },
  {
    name: 'Header under pressure', desc: 'cross from the left, a defender jumping with you - get there first and head it before he does',
    player: { x: -1.2, z: -3.8 }, start: { x: -15, y: 0.3, z: -8.5 }, target: { x: 0.3, y: 2.0, z: -6.2 }, T: 1.3,
    defender: { mode: 'jump', at: { x: 1.2, z: -6.3 }, gap: 2, range: 2, speed: 3, react: 0.3, reach: 0.9 },
    stars: [{ part: 'head', air: true, text: 'a header, feet off the grass' }, { kmh: 40, text: '40 km/h or more' }],
  },
  {
    name: 'Volley past him', desc: 'lofted in from behind, a defender closing you down - volley it first time, past him',
    player: { x: 1.2, z: -1.5 }, start: { x: -10, y: 0.3, z: 8 }, target: { x: 0.3, y: 0.8, z: -4 }, T: 1.8,
    defender: { mode: 'press', at: { x: -0.5, z: -8.5 }, go: 0.8, gap: 1.5, speed: 3.6, react: 0.3, reach: 1.0 },
    stars: [{ part: 'foot', noBounce: true, text: 'a volley - before it bounces' }, { kmh: 60, text: '60 km/h or more' }],
  },
  // ---- 21-25: in goal (user: "5 extra goalkeeper levels"). keeper = you're the
  // keeper, a striker shoots (keepersandbox.js planShot): each go the shot goes
  // somewhere new, but always about as hard to save (its xGOT band). Stars (user):
  // ★ keep it out, ★★ away from danger (not parried back in front of goal), ★★★ catch it ----
  ...[
    ['Long range', 'a shot from 20 m+ - get across and keep it out', { d: [20, 24], ang: [-0.35, 0.35], speed: [19, 24], xgot: [0.15, 0.3] }],
    ['Low drive', 'driven low and hard from an angle - get down quickly', { d: [13, 16], ang: [0.15, 0.6], speed: [18, 23], y: [0.12, 0.45], xgot: [0.3, 0.45] }],
    ['Curler', 'curled from the edge of the box - it bends late, watch it all the way', { d: [16, 19], ang: [0.35, 0.6], speed: [19, 23], curve: [2.5, 4], xgot: [0.4, 0.55] }],
    ['Knuckleball', 'struck from 25 m with no spin - it wobbles in the air, stay with it', { d: [22, 27], ang: [-0.3, 0.3], speed: [24, 29], knuckle: 5, xgot: [0.4, 0.6] }],
    ['Penalty save', 'a penalty - anywhere in the goal, pick your moment', { d: [11, 11], ang: [0, 0], speed: [20, 26], xgot: [0.55, 0.75] }],
  ].map(([name, desc, keeper]) => ({
    name, desc, keeper,
    // (unused in goal - kept so code that reads a situation's spots still works)
    player: { x: 0, z: -10.4, yaw: Math.PI }, start: { x: 0, y: 0.11, z: 9 }, target: { x: 0, y: 1, z: -11 }, T: 1,
    stars: [{ safe: true, text: 'away from danger' }, { caught: true, text: 'catch it' }],
  })),
  // ---- 26-30: the hard ones (user: "more difficult to even score, high crosses
  // which you can't cheat, further from goal, defender closer to you"). must =
  // the goal only counts done this way (main.js: else "No goal" and why) ----
  {
    name: 'Far post', desc: 'high cross from the right, dropping at the far post - a header, before it bounces, from a tight angle',
    player: { x: -0.3, z: -3.6 }, start: { x: 15, y: 0.3, z: -9.5 }, target: { x: -2.7, y: 2.05, z: -7.2 }, T: 1.55,
    must: { part: 'head', noBounce: true, text: 'a header before it bounces' },
    stars: [{ air: true, text: 'feet off the grass' }, { kmh: 40, text: '40 km/h or more' }],
  },
  {
    name: 'Edge of the box', desc: 'lofted in from the left, dropping 16 m out - volley it before it bounces, hard enough to beat the keeper',
    player: { x: -0.6, z: 2.6 }, start: { x: -15, y: 0.3, z: -3 }, target: { x: 0.4, y: 0.75, z: 4.6 }, T: 1.75,
    must: { part: 'foot', noBounce: true, text: 'a volley before it bounces' },
    stars: [{ kmh: 70, text: '70 km/h or more' }, { air: true, text: 'feet off the grass' }],
  },
  {
    name: 'Marked', desc: 'high cross from the right, a defender attacking it from the far post - get there first and head it before he does',
    player: { x: 0.8, z: -3.4 }, start: { x: 15, y: 0.3, z: -8 }, target: { x: -0.2, y: 2.15, z: -5.6 }, T: 1.35,
    // (he comes in from the far post and attacks it - runs through and jumps, like you)
    defender: { mode: 'jump', at: { x: -2.8, z: -7.4 }, to: { x: -0.72, z: -5.55 }, go: 0.3, gap: 1.2, range: 1.2, speed: 3.4, react: 0.25, reach: 0.9 },
    must: { part: 'head', noBounce: true, text: 'a header before it bounces' },
    stars: [{ air: true, text: 'feet off the grass' }, { kmh: 40, text: '40 km/h or more' }],
  },
  {
    name: 'Long scissor', desc: 'flat cross from the left, chest high, 11 m out with a defender closing - scissor it in the air, past him',
    player: { x: -1.4, z: -1.6 }, start: { x: -14, y: 0.3, z: -6 }, target: { x: 0.2, y: 1.3, z: 0 }, T: 1.2,
    defender: { mode: 'block', at: { x: 0, z: -4.2 }, go: 0.3, gap: 2.4, range: 1.5, speed: 3.2, react: 0.3, reach: 0.9 },
    must: { part: 'foot', noBounce: true, air: true, text: 'kicked in the air, before it bounces' },
    stars: [{ kmh: 60, text: '60 km/h or more' }, { noDefender: true, text: 'the defender never touches it' }],
  },
  {
    name: 'Bicycle kick', desc: 'back to goal 10 m out, a defender at your back - bicycle kick it over your head, before it bounces',
    player: { x: 0, z: -1.6, yaw: Math.PI }, start: { x: 2, y: 0.3, z: 13 }, target: { x: 0.3, y: 1.4, z: -0.8 }, T: 1.9,
    defender: { mode: 'block', at: { x: 0, z: -3.4 }, go: 0.5, gap: 1.8, range: 1.2, speed: 3, react: 0.3, reach: 0.8, slides: false },
    must: { part: 'foot', noBounce: true, air: true, text: 'an overhead kick in the air, before it bounces' },
    stars: [{ kmh: 50, text: '50 km/h or more' }, { noDefender: true, text: 'the defender never touches it' }],
  },
  // ---- 31-35: in goal again, crosses (user: "crosses and headers… read volleys and headers";
  // "extra levels after 30, keep what we have"). keeper.cross = a winger crosses it in and an
  // attacker heads / volleys it at you (keepersandbox.js planCross: x across, d m out, y up where
  // he meets it, T1 s in the air, speed of the finish, ty where in the goal, from = the crosser
  // (x out wide, d m out), xgot band). Claim the cross yourself and there's no finish ----
  ...[
    ['Headed at goal', 'a cross from the wing, an attacker heads it at you - read the header, or come and claim the cross',
      { cross: 'Header', x: [-2.5, 2.5], d: [7, 11], y: [1.75, 2.3], T1: [1.3, 1.7], speed: [9, 13], ty: [0.15, 1.7], xgot: [0.15, 0.3] }],
    ['Cross and volley', 'crossed to the penalty spot and volleyed first time - set yourself as it\'s struck',
      { cross: 'Volley', x: [-3, 3], d: [10, 14], y: [0.45, 1.0], T1: [1.2, 1.6], speed: [18, 23], ty: [0.15, 2.2], xgot: [0.25, 0.4] }],
    ['Near-post flick', 'pulled back from the byline and flicked on at the near post - quick feet, quick hands',
      { cross: 'Header', x: [-2, 2], d: [4.5, 6.5], y: [1.7, 2.1], T1: [1.0, 1.3], speed: [9, 12], ty: [0.2, 1.8], from: { x: [12, 16], d: [0.5, 4] }, xgot: [0.35, 0.5] }],
    ['Volley from the edge', 'a deep cross knocked down to the edge of the box and hit on the volley - it\'s coming hard',
      { cross: 'Volley', x: [-2.5, 2.5], d: [15, 18], y: [0.5, 1.0], T1: [1.4, 1.8], speed: [23, 28], ty: [0.15, 2.2], from: { x: [10, 15], d: [14, 22] }, xgot: [0.35, 0.55] }],
    ['Point-blank header', 'a cross met in the six-yard box - a header from close range, react',
      { cross: 'Header', x: [-1.8, 1.8], d: [3.5, 5.5], y: [1.75, 2.25], T1: [1.0, 1.3], speed: [11, 15], ty: [0.15, 2.0], from: { x: [12, 16], d: [0.5, 5] }, xgot: [0.55, 0.75] }],
  ].map(([name, desc, keeper]) => ({
    name, desc, keeper,
    player: { x: 0, z: -10.4, yaw: Math.PI }, start: { x: 0, y: 0.11, z: 9 }, target: { x: 0, y: 1, z: -11 }, T: 1,
    stars: [{ safe: true, text: 'away from danger' }, { caught: true, text: 'catch it' }],
  })),
];
// the order levels used to be in (main.js moves saved stars across by name)
export const OLD_LEVEL_ORDER = ['Low cross', 'Header', 'Side volley', 'Overhead kick', 'Diving header', 'Knock-down', 'Edge of the box', 'Jumping header', 'Scissor kick', 'Flying volley'];

const FLIGHT_SLOW = 0.85;    // easy mode: game speed multiplier for the whole flight (time to plan and move)...
const SLOWMO = 0.65;         // ...and a bit slower as the ball arrives (not too slow: the legs feel sluggish)
const SCORE_WINDOW = 2.0;    // s after the ball's arrival time by which it must be in the net
const LINE_BOUNCES = 2;     // the flight line carries on through this many bounces
const BOUNCE_UP = 0.6;       // (prediction) height kept per bounce...
const BOUNCE_KEEP = 0.8;     // ...and pace kept along the grass
const SLOWMO_DIST = 3.2;     // m from the head where slow motion starts...
const SLOWMO_EASE = 4;       // 1/s: how quickly it eases in / out
const TOUCH_TOLERANCE = 0.25; // m off the predicted path = someone touched it
const HEADER_AIM = 0.4;      // easy mode: a header's direction is bent this fraction of the way to goal
const HEADER_AIM_HEIGHT = 1.0; // m: ...aiming at about this height in the middle of the goal
const HEADER_KEEP = 0.6;     // easy mode: a header keeps at least this much of the cross's speed
const VOLLEY_AIM = 0.4;      // easy mode: a volley's direction is bent this fraction of the way to goal...
const VOLLEY_PITCH = 0.6;    // ...and its climb this fraction (knee-extension volleys fly up - real ones are kept down by technique)
const VOLLEY_AIM_HEIGHT = 1.2;
const ROLL_DRAG = 0.19;      // a ball rolled along the grass slows at about this rate (1/s, measured)
const GHOST_NEAR = 0.25;     // m: the arrival spot is fully green when part of you is this close to it...
const GHOST_FAR = 1.2;       // ...and plain yellow from this far
const CUE_AHEAD = 1.5;      // s of the flight the release cue looks along
const CUE_REACH = 0.4;      // m: the ball passing this close to where the kick's foot will be = in reach
const CUE_REACT = 0.02;     // real s: green opens this much (× time scale) before the window, a moment to see it
const CUE_BEFORE = 0.012;   // ...green opens that + this (game s) before the best moment...
const CUE_AFTER = 0.006;    // ...and stays green until this long after it
const CUE_SHRINK = 2.5;     // ring size per REAL s still to wait (1 = closed onto the ball = let go)
const GHOST_FAR_COLOR = new THREE.Color(0xffd23a), GHOST_NEAR_COLOR = new THREE.Color(0x3cff6a);

// Launch velocity that reaches `dp` after T seconds with linear damping k:
// d = v0 (1 - e^-kT)/k sideways; vertically with gravity added.
export function launchVelocity(dp, T) {
  const k = BALL_DRAG, f = (1 - Math.exp(-k * T)) / k;
  return { x: dp.x / f, y: (dp.y + (G * T) / k) / f - G / k, z: dp.z / f };
}
// A ball rolled along the grass (it slows a bit faster than in the air)
export function rollVelocity(dp, T) {
  const f = (1 - Math.exp(-ROLL_DRAG * T)) / ROLL_DRAG;
  return { x: dp.x / f, y: 0, z: dp.z / f };
}
// where a delivery should be t s after it was played in (in the air or rolled)
function posAt(d, t) {
  if (!d.ground) return flightPos(d.p0, d.v0, t);
  const e = (1 - Math.exp(-ROLL_DRAG * t)) / ROLL_DRAG;
  return { x: d.p0.x + d.v0.x * e, y: BALL_R, z: d.p0.z + d.v0.z * e };
}
// Ball position t seconds after launch (same model)
export function flightPos(p0, v0, t) {
  const k = BALL_DRAG, e = (1 - Math.exp(-k * t)) / k;
  return {
    x: p0.x + v0.x * e,
    y: p0.y + (v0.y + G / k) * e - (G / k) * t,
    z: p0.z + v0.z * e,
  };
}

export class Deliveries {
  constructor(scene, ball, player, goal) {
    this.ball = ball;
    this.player = player;
    this.goal = goal;             // { z, halfWidth, height }
    this.index = 0;               // selected situation
    this.easy = true;             // flight line, slow-mo, header aim help
    this.live = null;             // the delivery in flight
    this.slowmo = 1;
    this.headedAt = -1;

    // predicted flight: line + "meet it here" ring + landing mark
    this.lineGeo = new THREE.BufferGeometry();
    // (depth-tested: your body hides the line where you're in front of it,
    // so you can see whether you're in front of or behind the flight)
    this.line = new THREE.Line(this.lineGeo, new THREE.LineDashedMaterial({
      color: 0xfff27a, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.9,
    }));
    this.line.renderOrder = 10;
    // a spot on the grass under where the ball will reach you - it turns green
    // as part of you gets close to that point (you're in the right spot). (The
    // see-through "ghost ball" up there and its stalk went - user: the release
    // cue ring does that job better.)
    this.spotMat = new THREE.MeshBasicMaterial({ color: GHOST_FAR_COLOR, transparent: true, opacity: 0.5, depthWrite: false });
    this.spot = new THREE.Mesh(new THREE.CircleGeometry(0.22, 28), this.spotMat);
    this.spot.rotation.x = -Math.PI / 2;
    this.land = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.24, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }));
    this.land.rotation.x = -Math.PI / 2;
    // release cue (easy mode, a trigger held): a ring on the flight where your
    // kick would meet it, shrinking onto it - let go as it closes (turns green)
    this.cueMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide });
    this.cue = new THREE.Mesh(new THREE.RingGeometry(BALL_R * 1.25, BALL_R * 1.6, 40), this.cueMat);
    this.cue.renderOrder = 12;
    this.cueDot = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * 0.5, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthTest: false }));
    this.cueDot.renderOrder = 12;
    this.markers = [this.line, this.land, this.spot];
    this.meetAt = new THREE.Vector3();
    for (const m of this.markers) { m.visible = false; scene.add(m); }
    for (const m of [this.cue, this.cueDot]) { m.visible = false; scene.add(m); }
  }

  // (PRACTICE: a generated situation - practice.js - stands in for the list's)
  get situation() { return this.custom ?? SITUATIONS[this.index]; }

  select(delta) {
    this.index = (this.index + delta + SITUATIONS.length) % SITUATIONS.length;
    return this.situation;
  }

  // Play the selected situation's ball in (the caller has already put the
  // player at sit.player)
  launch() {
    const sit = this.situation;
    const target = { ...sit.target }, p0 = { ...sit.start };
    const ground = !!sit.ground;
    const dp = { x: target.x - p0.x, y: target.y - p0.y, z: target.z - p0.z };
    const v0 = ground ? rollVelocity(dp, sit.T) : launchVelocity(dp, sit.T);
    this.ball.place(p0.x, p0.y, p0.z, v0);
    // (rolled: already rolling, not skidding - a skid would lose pace)
    if (ground) this.ball.body.setAngvel({ x: v0.z / BALL_R, y: 0, z: -v0.x / BALL_R }, true);
    this.live = { p0, v0, T: sit.T, target, t: 0, touched: false, headed: false, ground };
    // the goal only counts if it's in within SCORE_WINDOW s of the ball's arrival
    // (first time finishes - no controlling it and walking it in; some levels
    // give longer, `window`: take a touch first)
    this.attempt = { t: 0, deadline: sit.T + (sit.window ?? SCORE_WINDOW), expired: false, scored: false, touches: 0 };
    this.preview();
  }

  // draw the selected situation's predicted flight (launch() does it; the
  // scramble shows it during the crosser's run-up, so you see it coming sooner)
  preview() {
    const sit = this.situation;
    const target = { ...sit.target }, p0 = { ...sit.start };
    const ground = !!sit.ground;
    const dp = { x: target.x - p0.x, y: target.y - p0.y, z: target.z - p0.z };
    const v0 = ground ? rollVelocity(dp, sit.T) : launchVelocity(dp, sit.T);
    const flight = { p0, v0, T: sit.T, target, ground };
    // draw the predicted flight all the way: through the first landing and on
    // through a couple of bounces (each bounce loses height and some pace)
    const pts = [];
    this.path = [];   // (the same flight with times: the release cue looks ahead along it)
    let landPt = null;
    let pos = { ...p0 }, vel = { ...v0 };
    const dt = 1 / 60, k = BALL_DRAG;
    for (let t = 0, bounces = 0; t <= sit.T + 4 && bounces <= LINE_BOUNCES; t += dt) {
      if (ground) pos = posAt(flight, t);
      pts.push(new THREE.Vector3(pos.x, pos.y, pos.z));
      this.path.push({ t, x: pos.x, y: pos.y, z: pos.z });
      if (ground) { if (t > sit.T + 1.2) break; continue; }
      vel = { x: vel.x * Math.exp(-k * dt), y: vel.y * Math.exp(-k * dt) - G * dt, z: vel.z * Math.exp(-k * dt) };
      pos = { x: pos.x + vel.x * dt, y: pos.y + vel.y * dt, z: pos.z + vel.z * dt };
      if (pos.y < BALL_R && vel.y < 0) {
        if (!landPt) landPt = { ...pos };
        pos.y = BALL_R;
        vel = { x: vel.x * BOUNCE_KEEP, y: -vel.y * BOUNCE_UP, z: vel.z * BOUNCE_KEEP };
        bounces++;
        if (vel.y < 0.6) break; // rolling from here
      }
    }
    // (a fresh geometry every time: three.js's setFromPoints reuses the old
    // buffer, so a shorter path kept the tail of the previous one - the line
    // seemed to "turn sharply towards the goal")
    this.lineGeo.dispose();
    this.lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    this.line.geometry = this.lineGeo;
    this.line.computeLineDistances();
    this.meetAt.set(target.x, target.y, target.z);
    this.spot.position.set(target.x, 0.012, target.z);
    if (landPt) this.land.position.set(landPt.x, 0.01, landPt.z);
    this.showMarkers(this.easy);
    this.land.visible = !!landPt && this.easy;
  }

  showMarkers(on) { for (const m of this.markers) m.visible = on; }

  clear() {
    this.live = null;
    this.showMarkers(false);
    this.cue.visible = false; this.cueDot.visible = false;
  }

  // Arrival spot colour: yellow, turning green as the nearest part of you
  // (head, feet, shins, chest...) gets close to where the ball will arrive
  updateGhost() {
    if (!this.spot.visible) return;
    const g = this.meetAt;
    let near = Infinity;
    for (const [name, part] of Object.entries(this.player.parts)) {
      if (name.includes('Arm')) continue; // (hands don't count)
      const p = part.body.translation();
      near = Math.min(near, Math.hypot(p.x - g.x, p.y - g.y, p.z - g.z) - part.reach - BALL_R);
    }
    const k = Math.min(1, Math.max(0, (GHOST_FAR - near) / (GHOST_FAR - GHOST_NEAR)));
    this.spotMat.color.copy(GHOST_FAR_COLOR).lerp(GHOST_NEAR_COLOR, k);
    this.spotMat.opacity = 0.5 + 0.3 * k;
  }

  // Call every physics step (dt = simulated seconds)
  step(dt) {
    const at = this.attempt;
    if (at && !at.expired) { at.t += dt; if (at.t > at.deadline) at.expired = true; }
    const d = this.live;
    let wantSlow = 1;
    if (d) {
      d.t += dt;
      const b = this.ball.pos;
      const sp = this.ball.speed;
      if (!d.touched) {
        let touch = false;
        if (d.ground) {
          // (rolled: off its line along the grass = touched)
          const p = posAt(d, d.t);
          if (Math.hypot(b.x - p.x, b.z - p.z) > TOUCH_TOLERANCE * 1.5 || b.y > BALL_R + 0.15) touch = true;
        } else if (!d.bounced) {
          const p = flightPos(d.p0, d.v0, d.t);
          if (b.y < BALL_R + 0.02 && Math.hypot(b.x - p.x, b.z - p.z) < TOUCH_TOLERANCE * 2) {
            d.bounced = true; // hit the grass (a knock-down is meant to): keep going (line stays)
          } else if (Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) > TOUCH_TOLERANCE) touch = true;
        } else if (sp - (d.prevSpeed ?? sp) > 1.5) touch = true; // after the bounce: a sudden speed-up = struck
        if (touch) {
          d.touched = true;
          d.touchT = d.t;
          this.showMarkers(false);
          if (this.easy) this.headerHelp() || this.volleyHelp();
        }
      }
      this.updateGhost();
      d.prevSpeed = sp;
      // slow motion while the ball is arriving (and just after the touch)
      const head = this.player.parts.head.body.translation();
      const dist = Math.hypot(b.x - head.x, b.y - head.y, b.z - head.z);
      if (this.easy && (!d.touched || d.t - d.touchT < 0.35)) wantSlow = dist < SLOWMO_DIST ? SLOWMO : FLIGHT_SLOW;
      // the delivery is over a while after it's been touched or has landed
      if ((d.touched && d.t - d.touchT > 1.5) || d.t > d.T + 3) this.clear();
      else if (d.bounced && !d.touched && d.t > d.T + 2.5) this.clear(); // bounced away untouched
    }
    this.slowmo += (wantSlow - this.slowmo) * Math.min(1, dt * SLOWMO_EASE / Math.max(0.2, this.slowmo));
  }

  // Easy mode: the release cue. plan = controller.strikePlan(leg) for the leg
  // whose trigger is held (null = none): along the predicted flight, when does
  // the ball pass closest to where that kick's foot would be, and is it in
  // reach? The ring sits on the flight there and shrinks onto it as the moment
  // to let go comes (lead = how long the kick takes to get there); green = now.
  // Out of reach: a small red ring at the nearest point (move / set your leg).
  updateCue(plan, camera) {
    const d = this.live;
    const on = !!(plan && d && !d.touched && this.easy && this.path?.length);
    this.cue.visible = this.cueDot.visible = false;
    if (!on) return null;
    let best = null;
    for (const p of this.path) {
      if (p.t < d.t) continue;
      if (p.t > d.t + CUE_AHEAD) break;
      // (where the foot will be: carried on by your run until then)
      const ahead = p.t - d.t, v = plan.vel ?? { x: 0, z: 0 };
      const dist = Math.hypot(p.x - plan.point.x - v.x * ahead, (p.y - plan.point.y) * (plan.yScale ?? 1), p.z - plan.point.z - v.z * ahead);
      if (!best || dist < best.dist) best = { ...p, dist };
    }
    if (!best) return null;
    const left = best.t - d.t - plan.lead;   // game s until the best moment to let go
    const reach = best.dist < CUE_REACH;
    // (user: "let go just as it turns green and that guarantees a connection" - it
    // used to go green AT the moment, so letting go as you saw it was always late:
    // the connecting window is only ~0.03 s of game time. Green now opens your
    // reaction time early (CUE_REACT real s = that × time scale in game s) and
    // stays a moment past the best moment.)
    // (user, later: "letting go after the green, what feels too late, but still
    // swinging too early"): waiting to SEE green and then reacting can't hit a
    // ~0.015 s volley window - reactions vary by more than that. Now it's about
    // anticipation: the ring closes onto the ball exactly at the moment to let go
    // (shrinking at the same real-time pace whatever the slow-mo), and green is
    // only the window that really connects (plan.before / after: measured - a
    // ground kick's aim gives it ~0.05 s either side, a volley ~0.01).
    const ts = Math.max(0.05, plan.ts ?? 1);
    const open = (plan.before ?? CUE_BEFORE) + CUE_REACT * ts, after = plan.after ?? CUE_AFTER;
    if (reach && left < -after) return { left, reach, open };   // (too late now - nothing to show)
    this.cue.position.set(best.x, best.y, best.z);
    this.cueDot.position.copy(this.cue.position);
    if (camera) this.cue.quaternion.copy(camera.quaternion);
    const now = reach && left <= open && left >= -after;
    const s = reach ? 1 + Math.max(0, left) / ts * CUE_SHRINK : 1.2;
    this.cue.scale.set(s, s, s);
    this.cueMat.color.set(!reach ? 0xff5050 : now ? 0x3cff6a : 0xffffff);
    this.cueMat.opacity = now ? 1 : reach ? 0.85 : 0.55;
    this.cue.visible = true;
    this.cueDot.visible = reach;   // (the dot: the ball's spot the ring closes onto)
    this.cueDot.material.color.set(now ? 0x3cff6a : 0xffffff);
    return { left, reach, now, open };
  }

  // Easy mode: a ball that comes off the head is bent part of the way towards  // the middle of the goal (speed kept). Real headers are hard to aim.
  headerHelp() {
    const d = this.live;
    const b = this.ball.pos, head = this.player.parts.head.body.translation();
    // (0.5 m used to count the top of the chest too: a chest trap kept 60% of the
    // cross's pace and flew off towards goal - user: "it bounces way off". The
    // ball touching the head is ~0.23 m from its centre.)
    if (Math.hypot(b.x - head.x, b.y - head.y, b.z - head.z) > 0.36 || b.y < head.y - 0.12) return false; // not a header
    const v = this.ball.vel;
    const aimX = 0 - b.x, aimZ = this.goal.z - b.z, dist = Math.hypot(aimX, aimZ);
    if (aimZ > -1) return false; // goal isn't in front of the ball
    // pace: a header redirects the cross, keeping much of its speed
    const k = BALL_DRAG, e = Math.exp(-k * d.touchT);
    const vin = { x: d.v0.x * e, z: d.v0.z * e, y: (d.v0.y + G / k) * e - G / k };
    const incoming = Math.hypot(vin.x, vin.y, vin.z);
    const speed = Math.max(Math.hypot(v.x, v.y, v.z), HEADER_KEEP * incoming);
    // direction: bent most of the way towards the middle of the goal, ~1 m up
    const hs0 = Math.hypot(v.x, v.z) || 1;
    const cur = Math.atan2(v.x, v.z), tgt = Math.atan2(aimX, aimZ);
    const ang = cur + Math.atan2(Math.sin(tgt - cur), Math.cos(tgt - cur)) * HEADER_AIM;
    const pitchNow = Math.atan2(v.y, hs0);
    const tt = dist / Math.max(4, speed);
    const pitchWant = Math.atan2(((HEADER_AIM_HEIGHT - b.y) / tt + 0.5 * G * tt), speed);
    const pitch = pitchNow + (pitchWant - pitchNow) * HEADER_AIM;
    const hs = Math.cos(pitch) * speed;
    this.ball.body.setLinvel({ x: Math.sin(ang) * hs, y: Math.sin(pitch) * speed, z: Math.cos(ang) * hs }, true);
    d.headed = true;
    return true;
  }

  // Easy mode: a volley (off a foot / shin) is bent part of the way towards
  // the goal and, more, kept down - a snapped knee alone sends volleys
  // skywards; real players keep them down with technique. Speed is kept.
  volleyHelp() {
    const b = this.ball.pos, P = this.player.parts;
    const near = ['footL', 'footR', 'shinL', 'shinR'].some((n) => {
      const p = P[n].body.translation();
      return Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) < 0.5;
    });
    if (!near) return false;
    const v = this.ball.vel, speed = Math.hypot(v.x, v.y, v.z);
    const aimX = 0 - b.x, aimZ = this.goal.z - b.z, dist = Math.hypot(aimX, aimZ);
    if (aimZ > -1 || speed < 4) return false;
    const hs0 = Math.hypot(v.x, v.z) || 1;
    // (only if it's going roughly goalwards already - a sliced miss stays a miss)
    const cur = Math.atan2(v.x, v.z), tgt = Math.atan2(aimX, aimZ);
    const off = Math.atan2(Math.sin(tgt - cur), Math.cos(tgt - cur));
    if (Math.abs(off) > 1.2) return false;
    const ang = cur + off * VOLLEY_AIM;
    const tt = dist / speed;
    const pitchNow = Math.atan2(v.y, hs0);
    const pitchWant = Math.atan2((VOLLEY_AIM_HEIGHT - b.y) / tt + 0.5 * G * tt, speed);
    const pitch = pitchNow + (pitchWant - pitchNow) * VOLLEY_PITCH;
    const hs = Math.cos(pitch) * speed;
    this.ball.body.setLinvel({ x: Math.sin(ang) * hs, y: Math.sin(pitch) * speed, z: Math.cos(ang) * hs }, true);
    this.live.volleyed = true;
    return true;
  }

  // Camera help: while a delivery is coming in, where to look and how far back
  framing() {
    const d = this.live;
    if (!d || d.touched) return null;
    const b = this.ball.pos, pp = this.player.pelvisPos;
    const dx = b.x - pp.x, dz = b.z - pp.z, dist = Math.hypot(dx, dz);
    return { ball: b, dist, side: Math.sign(dx) };
  }
}

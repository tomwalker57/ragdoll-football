// Turns controller input into joint targets (the "pose") every physics step,
// then asks the ragdoll's balance assist to help.
//
// Control layers (hold a button to change what the sticks do):
//   nothing  LEGS  left/right stick = left/right leg, L2/R2 = knees
//   L1       BODY  left stick = upper-body lean (head follows),
//                  right stick y = whole-body lean from ankles + hips (arch / pike in the air),
//                  right stick x = turn on the spot, L2/R2 = knees / tuck
//   R1       MOVE  left stick = walk (push fully to jog), right stick x = turn
// X = jump (tap = hop, hold = bigger), in any layer.
// While in BODY the legs hold whatever position they were in, so you can e.g.
// raise a leg, then hold L1 and lean back for an overhead kick.
// Everything is done with joint angles; the only helpers are the balance
// assist (which never follows the sticks), walking support, jump help and
// the take-off spin earned from leaning.
import * as THREE from 'three';
import { STANCE } from './ragdoll.js';
import { ATTRIBUTES as A } from './attributes.js';
import { keeperLimbs } from './keeperplayer.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
// No move ever carries you faster than a sprint and a bit (a run-up read from
// a body part mid-tumble can be anything - never feed that into a slide / dive)
const CARRY_MAX = 6;
const capSpeed = (v) => { const sp = Math.hypot(v.x, v.z), k = sp > CARRY_MAX ? CARRY_MAX / sp : 1; return { x: v.x * k, z: v.z * k }; };

// Leg range from the stick
const HIP_FWD = 1.9;   // rad, stick fully up (high swing for volleys)
const HIP_BACK = 0.8;  // rad, stick fully down (back-lift / wind-up)
const HIP_OUT = 1.4;   // rad, stick outwards (open the hip for side volleys, ~80 deg)
const HIP_IN = 0.35;   // rad, stick across the body
// ...with the knee bent (trigger held): heel kicks, roundhouse, scorpion
const HIP_BACK_BENT = 1.4;  // rad behind you
const HIP_IN_BENT = 0.9;    // rad across the body (behind or in front of the standing leg)
const HIP_SWING_MAX = 1.5;
const AIR_BODY_HIP = 0.25;  // L1 pressed mid-jump (from MOVE): legs together, slightly forward...
const AIR_BODY_KNEE = -0.5; // ...knees softly bent
const LEGS_YAW_HOLD = 400;    // facing hold in LEGS (running uses ragdoll.js YAW_HOLD 1000)
const YAW_HOLD_KICK = 1000;   // (the normal firm facing hold, ragdoll.js YAW_HOLD)
const LEGS_YAW_DAMP = 0.4;   // rad: combined forward + outward hip angle the motor holds steadily
const HIP_OUT_BENT_MAX = 1.2; // rad: the bent (trigger) leg opens at most this far (hip motor goes unstable beyond)
const HIP_TWIST_OUT = 0.7;  // thigh rotation when the bent leg goes out (roundhouse: shin leads)
const HIP_TWIST_IN = 0.5;   // ...when it comes across
const HIP_TWIST_BACK = 0.5; // ...when it goes behind (heel / sole faces the ball)

// BODY layer, left stick: upper-body lean (rad at full stick). Back has more
// range and forward is gentler, for headers from the ground.
const LEAN_FWD = 0.9, LEAN_BACK = 0.75, LEAN_SIDE = 0.6;
const NECK_FWD = 0.7, NECK_BACK = 0.6, NECK_SIDE = 0.5; // header nod range (rad) on top of the torso
const HEADER_FLICK_SPEED = 6;  // stick units per second that count as a header "snap"
const HEADER_SNAP_TIME = 0.25; // s of extra neck + core strength after a flick
const HEADER_SNAP_BOOST = 2.5; // strength multiplier during the snap
const HEADER_STICK_RATE = 3.0; // stick units per real second the chest / head follow the header stick (full lean ~0.3 s)
const FALL_HEADER_RATE = 2.5;  // falling (committed lean / dive): the header stick moves the chest this much faster...
const FALL_HEADER_BOOST = 2.0; // ...and neck + core are this much stronger
const HEADER_SNAP_RATE = 3;   // ...this many times faster during a flick
// BODY layer, right stick y: whole-body lean from joint angles (rad at full stick)
// (full stick = a committed lean: big angles, no balance help -> you go over, fast)
const BODY_LEAN_ANKLE = 0.5;   // shins tip forward/back over the feet
const BODY_LEAN_HIP = 0.45;    // hips extend/flex so the pelvis follows
const BODY_LEAN_SPINE = 0.5;   // spine joins in
const BODY_LEAN_SIDE = 0.45;   // hips + ankles roll for a sideways whole-body lean
const BODY_LEAN_LETGO = 0.6;   // upright help given up at full lean (it now tips the hips WITH the lean, so
                               // some is kept: at 0 a full back lean just sat him down instead of leaning)
const UPPER_ONLY_LEAN = 0.15; // L1 with the whole-body lean under this = header only: legs stand firm...
const UPPER_ONLY_LEGS = 2.0;  // ...this much stronger...
const UPPER_ONLY_HIPS = 0.88; // ...hips held up at about standing height (m)
const COM_LEAN_H = 0.95;     // m: height of the weight above the ankles (how far a lean moves it off the feet)
const COM_LEAN_FWD = 0.1, COM_LEAN_BACK = 0.07, COM_LEAN_SIDE = 0.08; // m: ...at most to the toes / heels / foot edges
// (user: L1 too aggressive - a 35% stick already leaned 28 deg and X then gave a
// flat, tiny dive) small / medium pushes lean much less, a full push is still full:
// lean = stick^LEAN_CURVE (35% -> ~17%, 50% -> ~31%, 70% -> ~54%). Also in the air.
const LEAN_CURVE = 1.7;
const curveStick = (x, y) => { const m = Math.hypot(x, y); if (m < 1e-6) return { x: 0, y: 0 }; const k = Math.pow(Math.min(1, m), LEAN_CURVE) / m; return { x: x * k, y: y * k }; };
const BODY_LEAN_RATE = 2.5;   // stick units / s the whole-body lean moves at (full lean ~0.4 s)
const FOOT_FLAT = 0.6;        // L1 lean: fraction of a planted foot's rocking taken out each step (stays flat)...
const FOOT_ROLL_PAST = 0.05;  // ...until the weight is this far past the toes / heels (then it rolls onto them)
const STUD_GRIP = 0.85;      // L1 on the ground: fraction of a planted foot's sliding taken out each step (studs in the grass)
const LEAN_COMMIT = 0.75;     // past this much stick the weight-over-feet help lets go too
// Air control in BODY mode (right stick)
const AIR_FLIP_RATE = 3.6; // rad/s forward/back rotation at full stick (rate control:
                            // half stick ~ a diving header, full + tuck ~ a flip)
const AIR_ROLL_RATE = 3.6;  // rad/s roll at full stick (4 -> 3.6, user: L1 in the air a touch too aggressive)
const AIR_TWIST_RATE = 3.0; // rad/s twist in the air from the MOVE right stick (vertical axis)
const AIR_UPRIGHT = 0;     // 1/s: without L1 a jump doesn't rotate you - but it doesn't right you either (your job)
const AIR_TUCK_BOOST = 1.2;// tucking (right stick forward) spins you up to 120% faster, either way round (0.8 with the old ~1 s jumps)
                           // (was 1.3: a tucked flip came round ~1.5 times - nearly a double)
const AIR_OPEN_SLOW = 0.5; // opening out (right stick back) slows the spin by up to 50%
const FLIP_POWER_MIN = 0.6;   // the air spin cap at no jump power (x AIR_FLIP_MAX; full power = all of it)
const AIR_FLIP_MAX = 7.0;   // rad/s cap (7.6 -> 7, user: flips a little too easy) (one flip at most - a footballer, not a gymnast; 7 with the old ~1 s jumps, raised for realistic ~0.6 s ones)
const KEEPER_UPRIGHT_HEAD = 1.3;   // m: in goal, saves only start with the head above this (standing)
// In goal (keeperSaveStep, user's scheme v4): L1 + left stick past KL_STICK = LEAN that
// way in his chest's plane (the whole-body lean from the ankles, sideways part only, at
// KEEPER_LEAN_RATE × the usual pace, × KEEPER_LEAN as far; down on the stick bends the
// knees - KL_LOW of a full crouch - so he gets low quickly). X pressed while leaning =
// the SPRING on letting go: power KC_MIN (a tap) .. 1 (held KC_FULL real s); KC_H
// along the ground, KC_LIFT lift, KC_SPIN tip - each a smooth curve of the stick's angle
// (see spring() in keeperSaveStep: one dive, low to high). A lean held past KL_FULL stick for KL_TIP_AFTER with no X
// = a little dive (KL_TIP_POWER). Applied over KS_TIME, then KS_FLY s of flight (no
// balance help, no air steering, the sticks are the arms, spin off his forward axis
// eased at KS_STEADY; flattens out past KS_FLAT rad of tilt).
const KEEPER_READY = 0.3, KEEPER_WIDE = 0.12;
// the keeper's step into a dive (L1 lean with a sideways share past minSide): that foot
// out `out` m in `time` s (lifted `lift`, at most `speed` m/s), then planted (studs
// `grip`) with the knee bent `knee` (pose: hip out `hipOut`, forward `hipFwd`, more
// while lifting); quick = × the pose follow rate
// the dive keeps the speed he already has along it, up to KC_KEEP_MAX m/s; a dive with no
// sideways push (straight up) keeps KC_KEEP_UP of his ground speed
const KC_KEEP_MAX = 1.2, KC_KEEP_UP = 0.5;
const COIL_BRAKE = 8, COIL_ROLL_BRAKE = 10;
const COIL_TILT = 0.35, COIL_DRIFT = 0.5;   // rad the hips may tip towards the lean while coiled; m/s along it beyond that
const KL_SHIFT = 0.1, KL_SHIFT_RATE = 6, KL_SHIFT_MAX = 0.8;   // m the hips sit towards the lean of the feet's middle; 1/s; m/s   // /s: leaning in goal stops drift against / across the lean, and toppling away from it
const KEEPER_COIL_DOWN = 0.4;   // m: a keeper leaning (L1) only counts as fallen with the head below this
const STAR_CROUCH = 0.8;   // the starfish's crouch (as X's): low, legs spread   // the keeper's ready stance: crouch (0..1, as X's) and extra hip width (rad)
const KEEPER_LEAN = 1.4;      // × the whole-body lean in goal (no chest bend there)
const KEEPER_LEAN_RATE = 3;    // × how fast it gets there (5 was too sudden to aim, 1 too slow - user)
const KL_STICK = 0.25, KL_LOW = 1, KL_LOW_RATE = 3, KL_FULL = 0.9, KL_TIP_AFTER = 0.6;
const KC_MIN = 0.15, KC_FULL = 0.5, KC_H = [0.3, 2.4], KC_UP_MAX = 3.8, KC_SPIN = [4.5, 0];
// the one dive (spring in keeperSaveStep): lift a + b·s − c·s² (m/s, full power), × (tap share + the rest by power);
// along the ground down: this much straight down, rising to 1 flat; tip × (1 + down·|s|) / (1 − up·s); sideways share over which it all fades in
const KC_LIFT = [2.6, 1.75, 0.55], KC_LIFT_TAP = 0.2, KC_ALONG_DOWN = 0.4, KC_TIP_DOWN = 0.8, KC_TIP_UP = 0.35, KC_SIDE_FADE = 0.25;
const KD_LEGS = { hip: 0.35, knee: 1.3, together: 0.7 };
// low sideways lean in goal: the chest bends down that side, gloves down there
// (rad; × min(1, KL_BEND_LOW × down share) × min(1, KL_BEND_SIDE × sideways share))
const KL_BEND = { side: 0.95, fwd: 0.4, armFwd: 0.9, armOut: 0.35, armAcross: 0.2, elbow: 0.45 };
const KL_BEND_LOW = 1.6, KL_BEND_SIDE = 1.6, KL_BEND_QUICK = 3, KL_BEND_UNLEAN = 0.45;
const keeperBendK = (l) => Math.min(1, KL_BEND_LOW * l.low) * Math.min(1, KL_BEND_SIDE * Math.abs(l.bx));   // low dives: thighs up, knees folded (no push off the grass)
const KS_COOL = 0.4, KS_TIME = 0.12, KS_FLY = 1.0, KS_STEADY = 6, KS_FACE = 4;
const KS_COMMIT = { time: 0.35, tilt: 0.6, v: 0.9, w: 0.8, rate: 12, against: 0.15, leanAway: 0.03 };
// (user: dives ended as side flips) the spring decides how far over he goes: past KS_TILT rad from upright
// (less for high dives, KS_TILT_UP × up share) the roll is stopped at KS_ROLL_STOP /s - the flight itself carries on
const KEEPER_HOP_STEADY = 10;   // 1/s: a keeper's plain jump (no L1 spring) has its pitch / roll spin stopped this fast
const KS_CAP_TIME = 0.3;   // s: a keeper's spring can't rise faster than it set for this long
const KS_TILT = 1.5, KS_TILT_UP = 0.45, KS_TILT_EASE = 0.35, KS_ROLL_STOP = 20;
const AIR_LETGO_SLOW = 6;   // 1/s: L1 let go in the air - the pitch / roll spin eases off at this rate (~0.17 s)
const AIR_HOLD = 30;       // how firmly the chosen rotation is held (1/s) - strong, so
                            // torso moves (headers) don't tip the legs the other way
const RUN_JUMP_ARMS = 1.7;  // rad: both arms thrown up and forward on a running take-off
const RUN_OUT_TIME = 0.6;    // s of automatic steps after landing a running jump
// Snap kick (release L2 / R2 in LEGS mode)
const SNAP_TIME = 0.3;      // s the thigh is held while the shin fires out
const SNAP_KNEE = -0.05;    // knee target: almost straight
const SNAP_BOOST = 3.0;     // knee strength multiplier during the snap (x kickPower attribute)
const SNAP_HIP_HOLD = 3.0;  // hip strength multiplier during the snap, so the thigh stays put
const KICK_CHARGE_RATE = 1.7; // charge per second of holding L2 / R2 (~0.6 s to full)
const FIRM_PRESS = 0.85;     // trigger pressure that counts as a firm, full-power press
const KICK_TAP_POWER = 0.4;  // snap power from a quick tap (full charge = 1)
const CHAMBER_VOLLEY = 0.3; // rad more when the leg's stick is left alone (plain R2 = a volley chamber, knee up in front)
const CHAMBER_HIP = 0.6;     // rad the thigh lifts at a full trigger squeeze (LEGS / BODY / air)
const SNAP_UNTWIST_OUT = 0.6; // rad of hip opening at which a snap fully untwists the thigh
const SNAP_FOLLOW = 0.9;
const LUNGE_STICK = 0.7;      // R1 while running, both leg sticks this far forward = lunge (two-footed slide)
// Follow-through of LEGS / BODY / air kicks (the thigh carries on from wherever it was)
const THROUGH_END = 1.1;      // rad: a full kick swings the thigh at least this far up in front
const THROUGH_ON = 0.3;       // rad: ...and at least this much further on than it started
const THROUGH_TIME = [0.3, 0.16]; // s the swing takes [gentle, full power]
const THROUGH_HOLD = 0.12;    // s held at the end of the swing before the leg comes back
const SIDE_RISE = 0.3;        // rad: a full side volley's leg rises this much as it comes round
const SWIVEL_YAW = 0.7;       // rad the hips turn with a full side volley (right leg: he turns left)
const SWIVEL_LEAN = 0.35;     // rad the body leans away from a full side volley
const SWIVEL_RETURN = 3;      // 1/s: how quickly the swivel eases back afterwards
const SWIVEL_BACK_RATE = 1.2;  // rad/s: once both feet are down and the legs are free, he turns back from a side volley's swivel to the facing you had
const SIDE_KNEE_AT = 0.5;    // side volley: the knee whips straight this far through the sweep
const LATCH_RECENT = 0.25;   // real s: a leg stick let go this recently before a trigger press still sets where the kick starts
const THROUGH_AIR_HIP = 0.6; // in the air the drive is softer (less reaction on the trunk)
const SNAP_GENTLE = 0.5;      // trigger squeezes below this are gentle: a smaller, softer kick
const SCISSOR_BACK = 0.7;     // rad the other leg swings back during a kick in the air (scissor)
const FOOT_CLEAR = 0.25;     // m: a kicking ankle stays this high on the way through (the pointed toe hangs ~0.1 m below it, the knee overshoots a little)
const KNEE_CLEAR_AHEAD = 0.1; // s of the thigh's swing looked ahead when checking that clearance
const KNEE_BRAKE_AHEAD = 0.035; // s: a straightening knee is held back by its speed × this (it overshot ~0.2 rad)
const KNEE_CLEAR_AIR_HOLD = 0.06; // s: in the air the clearance may hold a firing knee back at most this long
const PLANTED_HEAD = 1.3;       // m: the planted-foot rule only applies standing (head above this)
const CUE_EARLY = 0;     // s (game): measured, the strike-time estimate is the best release (side volley 1.55 vs 1.552)
const LEGS_RUSH_RATE = 2;     // stick units / real s: an R1 leg moving this fast lifts the slow-mo too (kickRush)...
const LEGS_RUSH_MAX = 1.0;    // ...or until the pushed leg's foot is LEGS_RUSH_FOOT_UP high, at most this long (real s)
const LEGS_RUSH_FOOT_UP = 0.4; // m
const LEGS_RUSH_HOLD = 0.45;  // ...for this long (real s) after - the whole raise (~0.1 s game), not just while the stick moves
const KICK_RUSH = 0.12;         // s of game time after a kick fires that slow-mo lifts for (main.js, kickRush)
const KNEE_CLEAR_PART = 0.4;    // rad: if the knee can't get this close to straight without scraping, it stays folded
const KICK_WHIP_HIP = 6, KICK_WHIP_HIP_TIME = 0.12; // hip held firmer (×) for this long once the knee whips (ground kicks)
const THIGH_TO_KNEE = 0.22, SHIN_LEN = 0.4; // (ragdoll leg geometry: thigh centre -> knee, knee -> ankle)
const CHAMBER_KNEE = -2.1;   // rad: the knee counts as chambered once folded this far
const CHAMBER_WINDUP = 0.06; // s: a quick press let go before the knee folded chambers at most this long, then strikes (was 0.2; user: no delays. 0 = no chamber at all cost the flying volley half its pace, 31 -> 17 m/s)
const VOLLEY_SWING_RATE = 2.5; // stick units / real s: letting go of the trigger while the stick moves this fast = whole-leg volley
// R1 legs move a bit quicker (user: to adjust volleys): hip + knee this much
// stronger, and the leg targets follow the stick this much faster
export const LEGS_QUICK = { strength: 1.35, lerp: 1.6 }; // (leg reaches a new spot ~25-35% sooner; falls unchanged)
const LEGS_HOLD_GRAV = 1;     // share of a held leg's weight the hip carries
const LEGS_HOLD_DAMP = 10;    // x hip damping for an R1 leg held still (leg out to the side: bob 0.39 -> ~0.1 m, diagonal 0.35 -> 0.05)
const LEGS_HOLD_RATE = 3;     // stick units / real s: at or above this the leg is being swung - normal damping
const PICKUP_KNEE = 1.8;     // rad of extra knee bend while an R1 leg's foot is still on the grass (picks it up)
const PICKUP_FOOT_Y = 0.12;  // m: ...until the foot is this high
const FOOT_DROP_SPEED = 3;   // m/s: R1 caught mid-step on the leg you want to move - the other foot comes down this fast to stand on
const FOOT_HOME_SPEED = 2;    // m/s at most: a released R1 leg is guided back down onto its spot
const FOOT_HOME_AFTER = 1.2;  // s: homes are kept this long after letting go of R1, standing still
const FOOT_HOME_MAX = 0.6;    // m: further than this from home (a hop, a step) = a new home
const FOOT_PIN_RATE = 20;     // 1/s: R1, a standing foot is held to where it was planted
const FOOT_LEVEL_RATE = 15;   // 1/s: R1, a planted foot is turned back flat this fast (it rolled onto its side)
const FOOT_YAW_HOLD = 10;     // 1/s: R1, a planted foot's twist is steered back in line with its shin
const LEGS_STUD_GRIP = 0.9;   // R1 on the ground: fraction of a planted foot's sliding taken out each step (the standing foot
                              // slid ~0.35 m when the other leg was flung out, and kept creeping)
const LEGS_FAST_RATE = 6;     // stick units / real s for the full speed-up of a fast R1 push...
const LEGS_FAST_BOOST = 1.2;   // ...= this much extra hip + knee strength (x stick amount)
const VOLLEY_DRIVE = 0;      // rad the raised thigh drives down during a volley snap (tried 0.5: the foot slammed into the grass)
const VOLLEY_TOE = 0.5;      // rad of extra toe point when the kicking leg is up high (laces face the ball, keeps volleys down)
const AIR_KICK_STEADY = 0.85; // in the air: how firmly the trunk keeps its spin while the leg kicks (per step)
const AIR_SNAP_HIP = 0.5;     // in the air the thigh's hold is softer too (less reaction on the body)
const COCK_HIP = 0.5;        // rad the thigh draws back at full charge (ground kicks)
const COCK_KNEE = 0.4;        // rad the knee folds further at full charge
const SWING_KICK_TIME = 0.4;   // s a swing-through (MOVE) kick lasts
const SWING_KNEE_DELAY = 0.09;
const SWING_BACKSWING = 0.6;// rad the thigh draws back at full charge (easy-mode kicks) // s the thigh drives through before the knee whips straight
const SWING_HIP_BOOST = 3.0; // hip strength multiplier driving the thigh through (x power)
const KICK_AIM_LEAD = 0.085;     // s: easy-mode kicks aim at where the ball will be this long after the release (~when the foot gets there)
const BALL_R_C = 0.11;
const KICK_AIM_LAT = 1.5;        // easy-mode kick aim: sideways reach gain (see kickAim)
const KICK_REACH = 1.2;         // m: easy-mode kicks aim at a ball up to this far ahead
const KICK_FOLLOW_THROUGH = 1.0;  // rad of swing past the ball (so the leg is still accelerating at contact)
const KICK_SWING_HIPZ = -0.02;// MOVE kicks: the foot swings through under the hip, towards the middle
const KICK_DIR_ASSIST = 0.85;
const KICK_TURN = 0.6;        // rad: aiming a kick on the move opens the hips (turns him) up to this far off his run
const KICK_LEG_DIR_MAX = 0.25; // rad: the leg's own swing angles at most this far off the run (the assist does the rest)// MOVE kicks: fraction of the way the ball's direction is bent towards the aim
const KICK_DIR_MAX = Math.PI / 2;// kicks can be aimed up to 90 deg either side of the run
const KICK_SWEEP = 0.6;       // rad of sideways sweep for a kick aimed fully sideways with the right stick
const KICK_STRIKE_AT = 0.45;   // m: an early-released kick strikes once the ball is this close ahead of the hip...
const KICK_LEAD_TIME = 0.12;   // ...plus this many seconds of closing speed (the swing takes time)
// Kick timing help (easy mode: a kick let go early waited for the ball). OFF -
// user: "let people learn to get the timing right even on easy mode" - a kick
// always comes the moment you let go.
const KICK_TIMING_HELP = false;
const KICK_WAIT_RANGE = 3.0;   // m: ball this close and coming towards you = worth waiting for
const KICK_WAIT_MAX = 0.35;    // REAL s: longest the cocked leg waits (was 1 s of game time = up to ~4 s real in slow-mo: "a one second delay, then he kicks")
const VOLLEY_STRIKE_AT = 0.45; // m (ball ahead of the hip): an early-released R1 / L1 kick strikes here...
const VOLLEY_LEAD = 0.03;      // ...plus this many s of closing speed
const VOLLEY_WAIT_MAX = 0.25;  // REAL s: the most it will wait (a longer early release just kicks; was game time)
const RUN_KICK_SWING = 1.0;  // rad: the thigh swings through to here on a running kick
const LEAN_KICK_CLEAR_TIME = 0.25; // s of the strike that keeps it
const LEAN_KICK_CLEAR = 0.3;  // BODY lean forward past this: strikes keep their boot clear like running kicks
const SCRAPE_AHEAD = 0.05, SCRAPE_Y = 0.1;   // s, m: ...or is about to (heading down below this within that time)
const SCRAPE_LIFT_RATE = 15, SCRAPE_LIFT_MAX = 0.6; // rad/s, rad: a strike whose boot touches the grass lifts its thigh this fast, this far
const RUN_CLEAR_HOLD = 0.08;   // s: a running kick's knee is held back for the boot to clear the grass at most this long
const RUN_CLEAR_LIFT = 3;     // rad/s: ...and its thigh target rises meanwhile (the kick comes through higher)
const RUN_CLEAR_HIP = 3;      // x hip strength while a running kick's knee waits for clearance
const RUN_FOOT_CLEAR = 0.12; // m: running kicks keep the ankle this high (the boot skims the grass; volleys use FOOT_CLEAR)
// Slide (L1 + left stick back while running fast)
const SLIDE_MIN_SPEED = 1.7;  // m/s needed to slide
const SLIDE_STICK = 0.4;      // how far back the left stick must be pulled to start a slide
const SLIDE_KEEP = 0.9;       // fraction of the run-up speed (when L1 was pressed) the slide starts with
const SLIDE_DECEL = 1.8;      // m/s lost per second sliding (slippery grass)
const SLIDE_MAX_TIME = 2.4;   // s
const SLIDE_LEAN_BACK = 0.5;  // rad the torso leans back (relative to the hips)
const SLIDE_UPRIGHT_HELP = 0.3;
const SLIDE_BODY_BACK = 0.7;   // rad: hips lean back this far in a slide (chest a little further)
const SLIDE_TIP_RATE = 4;      // rad/s: how fast you're thrown back into it
const SLIDE_HIP_HEIGHT = 0.3;  // m: hips drop to about here (sitting on the grass)
const SLIDE_CARRY = 3;        // x the normal push carrying the run-up
const SLIDE_PELVIS_BACK = 0.4;  // rad: hips tip back in a slide (legs out in front; torso ~45 deg back)
const SLIDE_THROW_TIME = 0.35;  // s: the body is thrown back firmly at the start...
const SLIDE_THROW_HELP = 0.5;   // ...this hard, then it rides on SLIDE_UPRIGHT_HELP // balance help kept during a slide: half-sitting, not flat on your back
// Running dive (L1 + left stick forward while running)
const DIVE_MIN_SPEED = 1.5;   // m/s of run-up needed
const DIVE_STICK = 0.5;       // how far forward the left stick must be pushed
const DIVE_DECEL = 2.5;       // m/s lost per second
const DIVE_SLIDE_AFTER = 0.35;// s until you're down and skidding on your front
const DIVE_MAX_TIME = 2.0;    // s, then you get up (or let go of L1 sooner)
const DIVE_ARMS = 2.4;        // rad: arms reach forward
const PLANK_HIP = 0.0, PLANK_KNEE = -0.05, PLANK_ANKLE = 0.0; // running fall: straight as a plank from the ankles
const PLANK_CHEST = -0.05;    // ...chest in line (no fold at the waist)
const PLANK_SPIN_MAX = 2.6;   // rad/s: ...tipping no faster than this (unless X: the crocodile spring)
const PLANK_DOWN_HEAD = 0.55; // m: the plank fall is over (skid + push on) once the head is this low
// Running with L1 held: you keep your full speed (nothing fades) and the left
// stick leans you. A gentle lean = running leaning; past FALL_STICK you go over
// that way (forward = dive, back = slide, sideways = fall to that side). The
// faster you run, the smaller the lean that tips you over: [jogging, sprinting].
const FALL_STICK = [0.6, 0.4];
const DIVE_REARM = 0.25;      // after pressing L1, the stick must come back under this (forward) before a dive counts
const FWD_FALL_DWELL = 0.45;  // s: L1 pressed with the stick already forward - held this long, it's a real lean (you go over)
const WEIGHT_FALL = 0.4;     // rad: BODY lean with the weight this far off the feet = the weight-over-feet help lets go
const SIDE_FALL_DWELL = 0.2; // s the stick must stay out to the side before a sideways fall
// LEGS with both sticks pushed while standing: how much of its stick the
// standing leg (the one moved less) still follows
const STAND_LEG_FREEDOM = 0.25;
const CARRY_STICK_T = 0.15;     // real s: a stick held longer than this before R1 went down is ignored until let go
// LEGS on the ground: extra balance help, so moving the legs alone (R1 + sticks)
// doesn't knock you over - falling over is what L1 is for
const LEGS_HELP = 2.0;
const KICK_MAX_RISE = 0.4; // m/s: the hips can't rise faster than this during a kick from the ground (no hop)
const LEGS_HOP_DAMP = 12;
const SUPPORT_HIP_HEIGHT = 0.86; // m: hips held up over the standing leg while the other leg moves
const SUPPORT_KNEE = -0.35;      // the standing leg's knee: a little bend, firm
const SUPPORT_KNEE_BOOST = 2;
const STAND_KICK_HIPS = 0.86;     // m: MOVE standing kick - hips held up over the standing leg...
const STAND_KICK_KNEE_BOOST = 2;  // ...its knee this much firmer (keeping the stance bend)
const SUPPORT_COM_BOOST = 3;    // weight-over-the-standing-foot help is this much stronger on one leg   // ...and stronger // 1/s: damps upward bounces of the hips in LEGS (no jump)
// △ get up: how long it takes and how hard the balance help pulls you upright
const GET_UP_TIME = 1.4;
const GET_UP_STRENGTH_IN = 0.25; // fraction of the get-up over which the muscles go from limp to full
const GET_UP_HELP = 1;
// (user: "the keeper could get up a bit faster, rebounds are still so hard"): in goal the get-up takes
// KEEPER_GET_UP_TIME ÷ A.keeperRecover (career upgrade), everything in it sped up to match; X also gets him up
// GU_TUNE (keeper get-up): t = time, h = hips' sideways speed kept a step (0.9 swung him ~1 m),
// hips wait for the chest (≤ hip0 + hip1 × chest up), not over until chest and hips are upEnd
// upright (≤ extra s longer), then rec s of hip support. Up in ~0.65 s (was ~1.1), 21/24 stand
// (the old one 18/24 in the same test), drift ~0.35 m.
export const GU_TUNE = { t: 0.75, h: 0.7, rec: 0.3, extra: 0.8, hip0: 0.35, hip1: 0.6, upEnd: 0.98 };
const KEEPER_GET_UP_TIME = 0.75;
// in goal the shuffle / back step is pushed at this (× A.keeperAgility, career upgrade; was SHIMMY_SPEED 2)
const KEEPER_SHUFFLE_SPEED = 2.8;
const GET_UP_TURN_RATE = 3.5;
const GET_UP_PUSH_RATE = 2.4; // rad/s: the chest rising on the arms (first stage of the get-up) // rad/s: how fast the body turns upright
const TILT_HELP_FROM = 0.45; // rad of torso tilt where the balance help starts fading...
const TILT_HELP_FADE = 0.5;  // ...over this much more tilt...
const TILT_HELP_MIN = 0;   // (was 0.1: a weak tug while already falling looked like a rescue attempt)
const LEGS_TILT_HELP_MIN = 0.6; // R1 on the ground: the help never fades below this...
const BIG_TILT_FROM = 0.6, BIG_TILT_GONE = 0.95;   // ...until he's tipped this far (rad), then it lets him go
const FALL_YAW_FROM = 0.55; // hips' up-vector height (cos tilt): the facing hold fades out from ~33 deg tilt to nothing at ~57 deg  // ...down to this fraction (beyond ~55 deg you're going over)
const LAND_LOOSE_TILT = 0.2;  // landing tilted more than this...
const LAND_RUN_LEAN = 0.4;    // rad of forward lean that's normal when landing at running speed
const LAND_RUN_SIDE = 0.25;   // rad of side lean (measured 0.2-0.3 after a repeat running jump)
const LAND_RUN_BACK = 0.45;   // rad of back lean too, for a plain MOVE running jump (legs reaching for the grass lean you back a bit:
                              // 0.25-0.4 rad went loose, he tipped forward over the run and fell - repeat running jumps 2/18)
const LAND_SOFT_TIME = 0.6;  // s after landing...
const LAND_MAX_RISE = 1.0;   // ...the body rises at most this fast (m/s) - no bouncing back up
const LAND_LOOSE_TIME = 0.8; // ...lets the help go loose for this long...
const AIR_MOVED_TILT = 0.5;    // rad of hip tilt in the air with L1 that counts as "moved in the air"
const AIR_HANG_HIP = 0.25, AIR_HANG_KNEE = -0.35, AIR_HANG_RATE = 2.5; // legs after moving in the air: hang loosely (no landing pose)
const AIR_MOVED_LOOSE_TIME = 1.5; // ...or this long after moving in the air (scissor / overhead kicks)
const LAND_LOOSE_HELP = 0.1; // ...down to this fraction (land at an angle = you're probably going over)
const CRUMPLE_HEAD = 0.3;  // m: head this low...
const CRUMPLE_ABOVE = 0.3; // ...with the hips this far above it = landed on your head: crumple
const DOWN_LIMP = 0.1; // muscle strength while lying fallen (lies still instead of twitching)
const DOWN_HEAD = 0.85;
const DOWN_SETTLE = 0.6;    // s after going down before the body is brought to rest
const DOWN_REST_DAMP = 8;   // 1/s: how quickly it comes to rest // m: head lower than this for 0.3 s (not mid-slide / dive) = fallen over
const RUN_LEAN_SPINE = 0.35;  // rad of torso lean at the edge of a gentle running lean
const RUN_LEAN_HELP = 0.6;    // balance help given up at the edge of a gentle running lean
const SIDE_FALL_LEAN = 0.6;   // rad: torso + legs roll for a sideways fall
const RECOVER_TIME = 1.0;    // s of help getting back up afterwards
const GLIDE_TIME = 1.0; // s: how long running momentum takes to fade after pressing R1 / L1 (was 0.6: R1 while running stopped him within a step)
const PIVOT_RATE = 1.8;    // rad/s turning by hopping on one leg (a leg held up, L1 + right stick)
const PIVOT_HOP = 1.1;      // m/s little hop that lets the standing foot turn
const PIVOT_HOP_EVERY = 0.32; // s between hops
const FACE_GAIN = 3;        // MOVE: how sharply he turns towards where the right stick points
const TURN_RATE = 2.6;      // rad/s turning on the spot / while walking

// Jump: power = how long Triangle was held (0..1). A tap is a little hop,
// a full ~0.7 s hold is a big jump. Each setting is [tap, full power].
const JUMP_TIME = 0.22;          // seconds of explosive leg extension
const CROUCH_RATE = 1.4;         // power gained per second of holding
const CROUCH_HIP = 0.75, CROUCH_KNEE = 1.15, CROUCH_ANKLE = 0.45; // squat depth at full charge (was 0.5 / 0.8 / 0.3)
const SHIMMY_MAX_SPEED = 2.2;   // m/s: X pressed slower than this = a squat / squat shimmy (faster = running jump)
const SHIMMY_DIVE_LEAN = 0.8;  // rad: an L1 lean out of the shimmy counts as this much lean (full = a full dive)
const SHIMMY_DIVE_STOP = 0.85; // a full dive out of the shimmy keeps only 15% of the shuffle's speed
const SHIMMY_DIVE_LIFT = 0.7;  // fraction of the upward speed kept in a full dive out of the shimmy
const SHIMMY_GRACE = 0.35;     // s: a spring out of the shimmy still works this long after the feet lift
const CROUCH_STEP_SPEED = 0.35; // m/s: holding X faster than this with the stick let go = braking steps in the squat
const SQUAT_FOOT_Y = 0.18;    // m: crouched on X with both feet below this = on the ground
const SHIMMY_MAX_STICK = 0.75;  // ...and the stick at walking (jog starts at 3/4)
const SHIMMY_SPEED = 2.0; // m/s at 3/4 stick or more (was a fraction of the stick speed)   // the squat shimmy moves at this fraction of the stick's speed
const SHIMMY_SQUAT = 2.0;       // how deep (x the running squat, movement.js SQUAT): hips down ~0.3 m
const BODY_GLIDE_FROM = 2.0;    // m/s: L1 from slower than this is a lean, not a run-on
const JUMP_MIN_POWER = 0.08;    // shorter taps than this do nothing
const JUMP_BOOST = [1.0, 1.3];   // leg muscle strength multiplier during take-off
const JUMP_KNEE = [-0.85, -0.3]; // knee target during take-off (straighter = higher)
const JUMP_SPEED_RUN = [1.8, 3.6]; // running take-off, plus RUN_SPEED_TO_LIFT x run speed
                                   // (base high enough that a backpedal jump beats a standing one)
const RUN_SPEED_TO_LIFT = 0.35;
const RUN_LIFT_MAX = 4.4;          // m/s cap on running take-off lift (keeps the best leap human-ish)   // m/s of extra lift per m/s of running speed // running take-off (from the stride, no crouch)
const JUMP_SPEED = [0.7, 1.0];// m/s upward help (scaled by assist, min 40%)
// Rotation: leaning when you jump turns into spin, like a real take-off.
const TAKEOFF_SPIN = 5; // (user: leaning into diving headers was too hard - a medium lean flipped him; flips now need the stick + tuck) // (was 16: a 30% lean flipped him onto his head - flips come from the air control + tuck)        // rad/s of spin per radian of lean, at full power
const TAKEOFF_SPIN_MAX = 7;     // rad/s (a full flip also needs a tuck + air nudge)
const LEAN_DEADZONE = 0.05;      // rad of weight lean that doesn't count (normal wobble)
// Every standing jump leaves the ground at least this fast (COM m/s = a + b x power):
// legs caught in an odd position or a foot snagged under you used to give a tiny hop
const JUMP_TOPUP = [0.3, 3.2];
const JUMP_TOPUP_STAND = [0.3, 2.9]; // standing jumps: take-off speed (m/s) tap .. full - full ~3.2 m/s = feet ~0.6 m up (was 4.3: ~1.5 m)
// (user: "press X on the ground as a goalkeeper and you end up skidding for ages"): X let go as a
// dive lands (or lying on the grass) fired a normal jump from the lying body - a diving jump along
// the grass, ~2.5-3 m more. In goal a jump needs the head above JUMP_MIN_HEAD (crouched ~1.0+).
const JUMP_MIN_HEAD = 0.7;
const JUMP_BUFFER = 0.25;       // s (game time): let go of X this long before landing still jumps as you land
const JUMP_GRACE = 0.25;        // s: let go of X this soon after bouncing off the grass (a landing's rebound) still jumps
const TAKEOFF_MIN = 0.06;        // s: the take-off can't end before this (feet briefly off the grass on the toes at release)
const JUMP_CEIL = 1.0;           // standing take-off speed is at most this x JUMP_TOPUP_STAND (the legs used to add ~1 m on top)
const JUMP_CEIL_RUN = 1.1;       // running take-off speed is at most this x its top-up speed (it had no ceiling)
const RUN_TOPUP = 1.05;          // running jumps: at least this x a standing jump's take-off speed
// Jumping from a lean: the legs spring along the lean, so you head off that way
const LEAN_TRAVEL = 0.8;      // horizontal take-off speed = upward speed x tan(weight lean) x this
const LEAN_TRAVEL_MAX = 4.0;   // m/s
const DIVE_FROM = 0.35;        // rad of weight lean where a jump starts becoming a dive...
const DIVE_FULL = 0.45;        // ...fully a dive this much further
const DIVE_STICK_DIR = 0.8;    // how much the lean stick's direction (vs the measured lean) sets where a leaning jump goes
const RUN_LEAP_FROM = 0.15, RUN_LEAP_FULL = 0.5; // running + L1: forward lean stick where a jump becomes a leaning leap (full at FROM + FULL)
const RUN_LEAP_MIN_POWER = 0.5; // a leap gets at least this jump power however quick the press
const RUN_LEAP_LIFT = 0.55;    // fraction of the running jump's lift kept in a full leap (flatter)
const RUN_LEAP_PUSH = 2.0;    // m/s added along the run in a full leap...
const RUN_LEAP_MAX = 7.0;     // ...up to this speed
const RUN_LEAP_SPIN = 3.0;    // rad/s tipping forward in a full leap (~horizontal as you reach the ball)
const RUN_LEAP_STEER = 0.4;   // the stick's sideways part steers the leap this much
const DIVE_MIN_POWER = 0.55;  // jump power a dive gets however briefly X was pressed
const DIVE_JUMP_LIFT = 0.85;   // fraction of the upward speed kept in a full dive (flatter)
const DIVE_JUMP_SPIN = 1.6;    // rad/s rotation into a dive (a small lean earns a flip's spin instead)
// Crocodile dive: hold X while falling (feet on / by the grass), let go = spring on along the fall
const FALL_SPRING_TILT = 0.45;  // rad of hip tilt that counts as falling (or a running dive)
const FALL_SPRING_LOW = 1.15;   // m: ...with the head already dropped below this (a full squat keeps it ~1.3)
const FALL_SPRING_TILT_BIG = 0.9; // rad: or tipped this far, whatever the head height
const FALL_SPRING_FOOT = 0.3;  // m: the lower foot must be this close to the grass
const FALL_SPRING_HEAD = 0.3;   // m: ...and the head still this high (not already lying)
const FALL_SPRING_GRACE = 0.15; // s: let go this soon after the feet left the grass still springs
const FALL_SPRING_RATE = 3.5;   // charge per second (full in ~0.3 s - a fall doesn't wait)
const FALL_SPRING_MIN = 0.35;   // a quick tap still springs this hard
const FALL_SPRING_H = [1.2, 3.0]; // m/s added along the fall (tap .. full)
const FALL_SPRING_UP = [0.4, 1.0]; // m/s upward (just enough to clear the grass)
const FALL_SPRING_MAX = 6.5;    // m/s top horizontal speed out of it
const FALL_SPRING_STICK = 0.85; // how much the L1 stick steers it (a lean while shuffling the other way came out ~30 deg off)
const FALL_SPRING_TIME = 0.08;  // s the push is eased in over
const FALL_CHARGE_SPIN = 1.8;   // rad/s: while gathering for the spring, the fall tips you no faster than this
const FALL_SPRING_FLAT = 0.3;  // s the body is kept from tumbling after the spring (glides flat)
const FALL_SPRING_COOL = 0.6;  // s before you can spring again
const FALL_SPRING_HIP = 0.9, FALL_SPRING_KNEE = 1.4, FALL_SPRING_ANKLE = 0.5; // knees bent under you at full charge

export class BodyController {
  constructor(player, movement) {
    this.player = player;
    this.movement = movement;
    this.layer = 'legs';
    this.heading = 0;      // which way the body should face (rad, 0 = towards goal)
    this.crouch = 0;       // 0..1 while the jump button is held
    this.jumpTimer = 0;    // >0 during take-off
    this.prevJump = false;
    this.kneeBase = { L: STANCE.knee, R: STANCE.knee }; // knee bend without trigger
    this.jumpPower = 0;    // power of the current take-off
  }

  // how long a get-up takes (quicker in goal, quicker still with the career Recovery upgrade)
  getUpDur() { return this.keeperMode ? GU_TUNE.t / (A.keeperRecover ?? 1) : GET_UP_TIME; }

  reset() {
    this.keeperHands = null;   // (keeper sandbox: glove / punch state)
    this.crouch = 0;
    this.jumpTimer = 0;
    this.takeoffSpin = null; this.releaseVel = null;
    this.manualKept = null; this.manualKeptPrev = null; this.leanS = null; this.legLatch = null; this.legLast = null; this.kickSwivel = null; this.swivelBack = 0; this.airBodyUsed = false; this.landSoft = 0; this.shimmy = false; this.shimmied = false; this.airMoved = false; this.footAnchor = null; this.fallSpring = null; this.fallPush = null; this.fallSpringCool = 0; this.fallSpringNear = 0; this.ks = null; this.keeperReach = null;
    this.inJump = false;
    this.runOut = 0;
    this.glide = null;
    this.slide = null;
    this.dive = null;
    this.recover = 0;
    this.getUp = 0;
    // (kick state too - a cocked / pending kick mustn't survive a reset)
    this.snap = {}; this.armed = {}; this.mtPeak = {}; this.trigPeak = {}; this.charge = { L: 0, R: 0 };
    this.kickAimH = null; this.kickDirA = null; this.armedV = {}; this.kneePrev = {}; this.landLoose = 0; this.supportLeg = null; this.prevBallSpeed = 0;
    this.down = false;
    this.diveJump = null; this.airStickRef = null;
    this.lowTime = 0;
    this.player.setSliding(false);
    this.faceTarget = null;
    this.heading = 0;
    this.kneeBase = { L: STANCE.knee, R: STANCE.knee };
  }

  step(s, dt, assistLevel) {
    const P = this.player;
    const p = P.pose;
    // (keeper sandbox, see keeperplayer.js) In goal (user's scheme):
    //   no button ...... left stick moves (the right stick does nothing - no turning)
    //   R1 ............. the sticks are the arms, L2 / R2 the elbows (on the ground)
    //   in the air ..... the sticks are the arms automatically
    //   L1 + left stick  lean that way (sideways / up / down as you see him; down = low)
    //     + X .......... let go of X = the dive that way, bigger the longer it's held
    //                    (a full lean with no X tips over a little way). X alone = jump.
    //   L2 / R2 ........ (no R1, on the ground) leg blocks, both = the star
    this.hands = null; this.legBlock = null; this.keeperAirArms = false;
    if (this.keeperMode) {
      // △ while X is held (standing) = never mind: no jump / dive, he comes up out of
      // the squat; X counts again once it's let go (user: a way to cancel a big jump)
      if (s.pressed?.getUp && !this.down && !(this.getUp > 0) && P.headHeight > 1.0 && s.jump) {
        this.keeperXCancel = true; this.crouch = 0;
        if (this.ks) this.ks.coil = null;
        s = { ...s, pressed: { ...s.pressed, getUp: false } };
      }
      if (this.keeperXCancel) { if (s.jump) s = { ...s, jump: false }; else this.keeperXCancel = false; }
      // The keeper's READY STANCE (user: "a slight squat naturally like a goalkeeper
      // stance so even a quick X can do a bit of jumping / diving", the left stick a
      // squatted side-step): on his feet he's always in a light crouch - the jump's own
      // crouch held as a pretend X, up to KEEPER_READY - and moving is the squat shimmy
      // (a shuffle). A real X press charges on from there; letting it go is the release.
      const realX = s.jump, realRelease = this.keeperPrevX && !realX;
      this.keeperPrevX = realX;
      const stanceOn = !P.airborne && !this.inJump && !(this.jumpTimer > 0) && !this.down && !(this.getUp > 0) && !(this.ks?.fly > 0) && P.headHeight > (this.keeperCoiling ? 0.75 : 1.1);   // (the low side lean puts the head ~1.05 m: counting that as not standing let go of the pretend X and he jumped)
      const readyCrouch = (cap) => { if (!realX) this.crouch = Math.min(cap, this.crouch + this.realDt(dt) * KL_LOW_RATE); };
      // (the arms are live from the moment a jump is let go - they used to wait for
      // `airborne`, 0.3 s into a 0.75 s jump, user: "slow getting his arms up in the air")
      const airNow = P.airborne || this.ks?.fly > 0 || this.jumpTimer > 0 || (this.inJump && !realX);
      const lean = this.keeperSaveStep(s, dt);   // (the L1 lean, X's spring)
      this.keeperFlight(dt);
      const coiling = !!lean;
      this.keeperCoiling = coiling;
      this.keeperLeanNow = lean;
      // (and while the ball is in his hands: L2 / R2 are the grip, never leg blocks / the star -
      // a catch has to be held on through the landing, keepersandbox.js)
      const handsHeld = (s.legs && !coiling) || airNow || this.ks?.fly > 0 || this.holding;
      if (handsHeld) {
        const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
        const toBody = (x, y) => [ch * x - sh * y, sh * x + ch * y];
        const [lx, ly] = toBody(s.lx, s.ly), [rx, ry] = toBody(s.rx, s.ry);
        this.hands = { lx, ly, rx, ry, l2: s.l2, r2: s.r2 };
        this.keeperAirArms = !s.legs || airNow;
        // (arms on the ground: he stays in his ready crouch - standing up out of it popped him up)
        const keep = stanceOn && !airNow && !realRelease;
        if (keep) readyCrouch(KEEPER_READY);
        s = { ...s, legs: false, body: false, lx: 0, ly: 0, rx: 0, ry: 0, l2: 0, r2: 0, jump: realX || keep };
      } else if (coiling) {
        // the lean: the whole-body lean from the ankles, sideways part only (up / down on
        // the stick is the spring's height, not a forward / back lean). Down = lower:
        // the knees bend (the jump's crouch, held as a pretend X that never springs -
        // KL_LOW of the way - until X itself is pressed and it charges for real)
        readyCrouch(KEEPER_READY + (KL_LOW - KEEPER_READY) * lean.low);
        this.legBlock = null;
        // (bent down low to the side, the chest does the reaching: less of the whole-body
        // lean, else the weight went past his feet and he toppled out of the ready shape)
        const un = 1 - KL_BEND_UNLEAN * keeperBendK(lean);
        s = { ...s, legs: false, body: true, lx: lean.x * un, ly: lean.z * un, rx: 0, ry: 0, l2: 0, r2: 0, jump: realX || stanceOn };
      } else {
        this.legBlock = { L: s.l2, R: s.r2 };
        // (user: "feet should stay planted if you haven't moved them") a left stick
        // still pushed from the arms when R1 is let go doesn't walk him off until
        // it's been back to the middle; with L1 the stick is the lean, not walking
        // (and nothing leans forward / back in goal - user: "focus on coverage of the goal")
        if (this.keeperArmStick && Math.hypot(s.lx, s.ly) < 0.2) this.keeperArmStick = false;
        // (not with a leg block out - but the starfish stays crouched, deeper: standing up
        // out of the crouch as the legs spread lifted him off the grass)
        const starOn = s.l2 > 0.2 && s.r2 > 0.2;
        // (the starfish goes down where it is: still walking him with the legs spread and
        // the hips dropping toppled him, keeperplayer.js STAR_HIPS)
        const still = this.keeperArmStick || s.body || starOn ? { lx: 0, ly: 0 } : {};
        const ready = stanceOn && !realRelease && (starOn || !(s.l2 > 0.2 || s.r2 > 0.2));
        if (ready) { readyCrouch(starOn ? STAR_CROUCH : KEEPER_READY); if (!realX && !starOn) this.shimmy = true; }   // (moving = the squat shuffle, never a run-up)
        s = { ...s, ...still, legs: false, body: false, rx: 0, ry: 0, l2: 0, r2: 0, jump: realX || ready };
      }
      if (handsHeld && !this.keeperAirArms) this.keeperArmStick = Math.hypot(this.hands.lx, this.hands.ly) >= 0.2;
      else if (handsHeld) this.keeperArmStick = true;
      // (the pretend X ending without a real release - R1, a leg block, a dive - must
      // never fire a jump from the ready crouch)
      // (and isn't a release at all: an L2 / R2 leg block dropped the pretend X and the
      // jump code still saw "X let go" - a little hop, with the triggers turning into the
      // elbows in the air and the starfish forgetting which leg leads)
      if (!s.jump && !realRelease) { this.crouch = 0; this.prevJump = false; }
    }
    // (set again by manualLeg this step; a leg that wasn't moved by hand last
    // step starts from a centred stick - R1 pressed with the stick already
    // pushed out read as "not moving": held back by the hold damping, no
    // speed-up, the leg took 0.48 s to get going instead of ~0.12)
    if (this.legSwing) for (const k in this.legSwing) { if (!this.legSwing[k].fresh && this.prevLegStick) delete this.prevLegStick[k]; this.legSwing[k].fresh = false; }
    this.player.jointDamp = {};   // (a held leg sets its extra damping again this step - see manualLeg)
    // (manual leg targets kept through a stride only count from the step before)
    this.manualKeptPrev = this.manualKept; this.manualKept = null;
    this.kickSweep = 0; // (set again by a running side-volley follow-through)
    // side-volley swivel eases back once the strike is over (set again while it runs)
    // (the turn is kept: you end up facing the way the volley turned you -
    // turning back on one foot with the leg still out toppled him)
    if (this.kickSwivel && !this.kickSwivel.fresh) {
      if (this.kickSwivel.yaw) { this.heading += this.kickSwivel.yaw; this.swivelBack = (this.swivelBack ?? 0) + this.kickSwivel.yaw; this.kickSwivel.yaw = 0; }
      this.kickSwivel.lean *= Math.max(0, 1 - SWIVEL_RETURN * dt);
      if (Math.abs(this.kickSwivel.lean) < 0.01) this.kickSwivel = null;
    }
    if (this.kickSwivel) this.kickSwivel.fresh = false;
    // ...but only while that leg is still up / out: once the legs are free and
    // he's on the grass he turns back to the way you had him facing (user: "he's
    // started sometimes turning to the right even when I don't touch the right
    // stick" - every side volley left him ~40 deg round). Pointing the right
    // stick (MOVE) chooses a new facing instead.
    if (this.swivelBack) {
      const legsBusy = (s.legs && (Math.hypot(s.lx, s.ly) > 0.3 || Math.hypot(s.rx, s.ry) > 0.3)) || s.l2 > 0.1 || s.r2 > 0.1
        || this.kickSwivel || ['L', 'R'].some((l) => this.snap?.[l]?.time > 0);
      if (!s.legs && !s.body && Math.hypot(s.rx, s.ry) > 0.5) this.swivelBack = 0;
      else if (!legsBusy && !P.airborne && !this.inJump && !this.down && !this.dive && !this.slide && P.groundedFeet().length === 2) {
        const d = Math.sign(this.swivelBack) * Math.min(Math.abs(this.swivelBack), SWIVEL_BACK_RATE * dt);
        this.heading -= d; this.swivelBack -= d;
      }
    }
    // how quickly pose targets follow the sticks - in REAL time, so at a slow
    // game speed / slow-mo the legs still answer the stick promptly
    // (timeScale = game seconds per real second, set by main.js)
    const t = Math.min(1, (dt * 14) / Math.max(0.3, this.timeScale ?? 1));
    this.lastDt = dt;
    this.stepNo = (this.stepNo ?? 0) + 1;   // (snapKick marks the legs it ran this step - see the catch-all before the assist)
    if (this.legRush > 0) this.legRush -= this.realDt(dt);   // (real time: see kickRush)
    if (this.legRushMax > 0) this.legRushMax -= this.realDt(dt);
    // MOVE ('walk') is the default; hold R1 for LEGS, L1 for BODY. L1 wins if
    // both are held, so you can set a leg with R1 and then lean / spin with L1.
    // (a LEGS kick under way - trigger squeezed with R1, or its strike still
    // running - finishes as a LEGS kick even if R1 is let go: set the leg, press
    // R2, and you can let go of everything else)
    const legsKickOn = this.layer === 'legs' && !s.body && ['L', 'R'].some((l) => (l === 'L' ? s.l2 : s.r2) > 0.1 || this.snap?.[l]?.time > 0 || (this.trigPeak?.[l] ?? 0) > 0.15);
    const layer = s.body ? 'body' : s.legs || legsKickOn ? 'legs' : 'walk';
    const moveStick = layer === 'walk' ? Math.min(1, Math.hypot(s.lx, s.ly)) : 0;
    // (R1: how much each leg's stick is pushed - a volley chamber needs the other leg to stand on)
    this.legSticks = layer === 'legs' ? { L: Math.hypot(s.lx, s.ly), R: Math.hypot(s.rx, s.ry) } : { L: 0, R: 0 };
    const speedNow = (() => { const v = P.parts.pelvis.body.linvel(); return Math.hypot(v.x, v.z); })();
    // MOVE: the right stick points where you want to FACE (up = towards goal,
    // down = towards the camera, etc.); he turns to that direction and keeps it
    let faceTurn = 0;
    // Kicking on the move: while a trigger is held (or a kick is cocked /
    // swinging) and you're moving, the right stick aims the kick instead of
    // turning you - e.g. running right, R2 + right stick up = a sweeping kick
    // towards the goal. (Screen-relative, like everything else.)
    const kickBusy = s.l2 > 0.1 || s.r2 > 0.1 || ['L', 'R'].some((l) => this.armed?.[l] || this.snap?.[l]?.time > 0
      || (this.mtPeak?.[l] ?? 0) > 0.15 || (this.trigPeak?.[l] ?? 0) > 0.15); // (incl. the very step it's let go)
    const aimingKick = layer === 'walk' && kickBusy && (moveStick > 0.2 || speedNow > 1);
    const wrapA = (x) => Math.atan2(Math.sin(x), Math.cos(x));
    if (aimingKick && Math.hypot(s.rx, s.ry) > 0.5) {
      // aim (as a facing angle) and open the hips partly towards it, like a
      // real player shaping to kick - at most KICK_TURN off the line you're running
      const aimH = Math.atan2(-s.rx, -s.ry);
      const pv = P.parts.pelvis.body.linvel();
      const runH = Math.hypot(pv.x, pv.z) > 0.5 ? Math.atan2(-pv.x, -pv.z) : this.heading;
      this.faceTarget = runH + clamp(wrapA(aimH - runH), -KICK_TURN, KICK_TURN);
      this.kickAimH = aimH;
    } else if (!kickBusy) { this.kickAimH = null; }
    // kick direction relative to where he now faces (+ = to his right)
    this.kickDirA = this.kickAimH != null ? -wrapA(this.kickAimH - this.heading) : null;
    if (this.kickDirA != null) this.kickDirA = clamp(this.kickDirA, -KICK_DIR_MAX, KICK_DIR_MAX);
    if (layer === 'walk') {
      // (in the air the right stick twists you instead - see air control)
      if (Math.hypot(s.rx, s.ry) > 0.5 && !P.airborne && !this.inJump && !aimingKick) this.faceTarget = Math.atan2(-s.rx, -s.ry);
      if (this.faceTarget != null) {
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const err = wrap(this.faceTarget - this.heading);
        const bodyErr = wrap(this.faceTarget - P.yaw()); // the feet lag behind the heading
        if (Math.abs(err) < 0.03 && Math.abs(bodyErr) < 0.1) this.faceTarget = null;
        else {
          faceTurn = clamp(-err * FACE_GAIN, -1, 1); // + = turn right
          // keep taking little steps until the body really faces that way
          if (Math.abs(faceTurn) < 0.4 && Math.abs(bodyErr) >= 0.1) faceTurn = 0.4 * Math.sign(-bodyErr);
        }
      }
    } else {
      this.faceTarget = null;
    }
    // standing still in MOVE mode = normal athletic stance with full balance help
    this.standing = layer === 'walk' && moveStick < 0.12 && Math.abs(faceTurn) < 0.05 && this.movement.amp < 0.08;
    // In BODY mode the left stick moves your whole mass (lean / turn / flips)
    // and the right stick the smaller parts (upper body, head) - the same
    // "left = whole you, right = details" feel as MOVE mode. The code below is
    // written in terms of the right stick for whole-body moves, so swap here.
    if (layer === 'body') s = { ...s, lx: s.rx, ly: s.ry, rx: s.lx, ry: s.ly };
    // All sticks are screen-relative, like MOVE: stick down always means
    // "towards the camera", up "towards the goal", whichever way he faces.
    // Turn them into the body's frame (x = his right, y = his backwards) for
    // the code below. (In the air the facing is frozen, so this stays steady.)
    if (layer !== 'walk') {
      const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
      const toBody = (x, y) => [ch * x - sh * y, sh * x + ch * y];
      const [lx, ly] = toBody(s.lx, s.ly), [rx, ry] = toBody(s.rx, s.ry);
      s = { ...s, lx, ly, rx, ry };
    }
    // Let go of the left stick at speed: run it out for a few steps
    const stoppedMoving = layer === 'walk' && (this.prevMoveStick ?? 0) > 0.3 && moveStick < 0.12;
    if (stoppedMoving && !s.jump && speedNow > 1.8) {
      this.runOut = RUN_OUT_TIME * Math.min(2, speedNow / 3);
    }
    this.prevMoveStick = moveStick;
    // Switch to LEGS / BODY while running: your momentum carries on (a glide
    // that fades naturally) so you can strike mid-run instead of stopping dead
    // (only a real run - stick pushed, upright: a body still tumbling from a
    // landing isn't a run-up, and L1 then carried that speed on for as long as it was held)
    // (L1 from a walk or a squat shimmy is a lean, not a run-on: a crouched
    // spring / low dive from gentle movement goes any way you lean)
    if (this.layer === 'walk' && layer !== 'walk' && speedNow > (layer === 'body' ? BODY_GLIDE_FROM : 1.2) && !(s.jump && this.shimmy) && !P.airborne && (this.prevMoveStickRaw ?? 0) > 0.3 && P.headHeight > 1.3 && !this.down && !(this.getUp > 0)) {
      const v = capSpeed(P.centreOfMass().vel);
      this.glide = { vx: v.x, vz: v.z, t: 0 };
    }
    this.prevMoveStickRaw = moveStick;
    // R1 during the run-out steps after letting go of the stick at speed: the
    // run-out used to keep both legs (R1 sticks did nothing for up to 1.2 s -
    // user: "difficult to use R1 and right stick while he's moving with
    // momentum, even if I've let go of the left stick"). It becomes a glide
    // instead: unused legs keep stepping, a leg you move is yours.
    if (layer === 'legs' && this.runOut > 0 && !this.inJump) {
      const v = capSpeed(P.centreOfMass().vel);
      if (!this.glide && Math.hypot(v.x, v.z) > 1.2 && !P.airborne) this.glide = { vx: v.x, vz: v.z, t: 0 };
      this.runOut = 0;
    }
    // A stick already held when R1 goes down (facing in MOVE, a header in L1)
    // gives way to the other stick until it's let go: it lifted that leg too, so the leg
    // you DID push became the standing leg (25% of its stick) and "wouldn't
    // raise" for ~0.5 s (user: "still occasionally… won't raise my leg").
    // R1 + stick pressed together (within CARRY_STICK_T) still counts; running
    // into R1 (a glide) is left as it was.
    {
      this.stickHeld ??= { L: 0, R: 0 }; this.stickCarried ??= { L: false, R: false };
      const phys = { L: layer === 'body' ? Math.hypot(s.rx, s.ry) : Math.hypot(s.lx, s.ly), R: layer === 'body' ? Math.hypot(s.lx, s.ly) : Math.hypot(s.rx, s.ry) };
      for (const leg of ['L', 'R']) {
        if (layer === 'legs' && this.layer !== 'legs' && !this.glide && phys[leg] > 0.2 && this.stickHeld[leg] > CARRY_STICK_T) this.stickCarried[leg] = true;
        if (phys[leg] < 0.2 || layer !== 'legs') this.stickCarried[leg] = false;
        this.stickHeld[leg] = phys[leg] > 0.2 ? this.stickHeld[leg] + this.realDt(dt) : 0;
      }
      // (only when the other stick is pushed too - on its own, a held stick (moving
      // left, then R1 with it still left) is that leg's command as usual)
      const C = this.stickCarried;
      if (layer === 'legs' && C.L && !C.R && phys.R > 0.2) s = { ...s, lx: 0, ly: 0 };
      else if (layer === 'legs' && C.R && !C.L && phys.L > 0.2) s = { ...s, rx: 0, ry: 0 };
    }
    if (layer === 'walk' || this.inJump) this.glide = null;
    // Running on with L1: the lean stick works like MOVE's (screen directions),
    // so "stick the way you're running" = lean that way whichever way you face.
    // Turn it into the body's frame (forward / right) for the code below.
    // (now done for every stick in LEGS / BODY - see above)
    // Slide: running fast, hold L1 and pull the (controller) left stick back
    // against your run -> lean back and slide in on your run-up
    // (eligibility and slide speed come from the run-up you had when you pressed
    // L1 - swinging the stick back through the middle, however slowly, shouldn't
    // cost you the slide)
    const gl = this.glide;
    const runUp = capSpeed(gl ? { x: gl.vx, z: gl.vz } : P.parts.pelvis.body.linvel());
    const runUpFwd = runUp.x * -Math.sin(this.heading) + runUp.z * -Math.cos(this.heading);
    const runUpSpeed = Math.hypot(runUp.x, runUp.z);
    // how far you can lean while running before you go over (less at speed)
    const fallStick = lerp(FALL_STICK[0], FALL_STICK[1], clamp((runUpSpeed - A.jogSpeed * 0.6) / (A.sprintSpeed - A.jogSpeed * 0.6), 0, 1));
    const canFall = layer === 'body' && !this.slide && !this.dive && !P.airborne && !s.jump && !this.inJump && !(this.getUp > 0) && !this.down;
    // When L1 goes down you're usually still pushing the stick the way you're
    // running - that mustn't count as a dive. A forward dive needs a fresh push:
    // the stick has to come back towards the middle first after pressing L1.
    if (layer !== 'body') this.diveArmed = false;
    else if (-s.ry < DIVE_REARM) this.diveArmed = true;
    // ...but keep leaning forward hard for a moment and you go over anyway
    // (holding L1 + forward while running never made him fall)
    this.fwdHold = layer === 'body' && this.glide && !this.diveArmed && -s.ry > fallStick ? (this.fwdHold ?? 0) + dt : 0;
    if (this.fwdHold > FWD_FALL_DWELL) this.diveArmed = true;
    // (and that left-over forward push doesn't lean you forward either)
    if (layer === 'body' && this.glide && !this.diveArmed && s.ry < 0) s = { ...s, ry: 0 };
    // Running dive: L1 + left stick the way you're running = let yourself fall
    // forward on your momentum (a diving header without jumping)
    // (only from a real run-up - the speed of falling over from a standing lean doesn't count)
    if (canFall && gl && this.diveArmed && runUpFwd > DIVE_MIN_SPEED && -s.ry > Math.min(DIVE_STICK, fallStick)) {
      this.dive = { t: 0, vx: runUp.x, vz: runUp.z, side: 0 };
      this.glide = null;
    }
    // Leaning hard sideways while running: you go over to that side - once the
    // stick has been held out to the side for a moment (a thumb swinging from
    // forward round to back passes through the side; that's not a sideways fall)
    const sideNow = canFall && gl && !this.legRaised && runUpSpeed > DIVE_MIN_SPEED && Math.abs(s.rx) > fallStick && Math.abs(s.rx) > 2 * Math.abs(s.ry);
    this.sideHold = sideNow ? (this.sideHold ?? 0) + dt : 0;
    if (sideNow && this.sideHold > SIDE_FALL_DWELL) {
      this.dive = { t: 0, vx: runUp.x, vz: runUp.z, side: Math.sign(s.rx) };
      this.glide = null;
    }
    // (slides only from a real run-up: landing a dive with the stick back used
    // to start one from the body's tumbling speed and fling him across the pitch)
    if (canFall && gl && runUpFwd > SLIDE_MIN_SPEED && -s.ry < -Math.min(SLIDE_STICK, fallStick)) {
      {
        const keep = gl ? SLIDE_KEEP : 1;
        this.slide = { t: 0, vx: runUp.x * keep, vz: runUp.z * keep };
        this.glide = null;
        P.setSliding(true);
      }
    }
    // Lunge: running into R1 and pushing BOTH leg sticks forward throws both
    // legs out at the ball - a two-footed slide on your backside, carried on the
    // run-up, with the legs still yours (see the slide branch)
    if (layer === 'legs' && gl && !this.slide && !this.dive && !P.airborne && !s.jump && !this.inJump && !(this.getUp > 0) && !this.down
      && runUpFwd > SLIDE_MIN_SPEED && -s.ly > LUNGE_STICK && -s.ry > LUNGE_STICK) {
      this.slide = { t: 0, vx: runUp.x * SLIDE_KEEP, vz: runUp.z * SLIDE_KEEP, both: true };
      this.glide = null;
      P.setSliding(true);
    }
    if (layer === 'body' && this.layer !== 'body') {
      // remember where the legs were, so body leans happen on top of that position
      this.legHold = {};
      for (const j of ['hipL', 'hipR', 'ankleL', 'ankleR']) this.legHold[j] = { x: p[j].x, y: p[j].y, z: p[j].z };
      // ...but L1 pressed during a jump from MOVE (not legs you set with R1):
      // the take-off pose (a running jump's knee drive) isn't a position you
      // chose, so the legs come together under you instead of staying flung up
      if (this.layer === 'walk' && (this.inJump || P.airborne || s.jump || this.prevJump)) {
        for (const leg of ['L', 'R']) {
          const sign = leg === 'R' ? 1 : -1;
          this.legHold['hip' + leg] = { x: AIR_BODY_HIP, y: 0, z: sign * STANCE.hipZ * 0.5 };
          this.legHold['ankle' + leg] = { x: 0, y: 0, z: 0 };
          this.kneeBase[leg] = AIR_BODY_KNEE;
        }
      }
    }
    if (layer === 'body') {
      // Is a leg up / out (e.g. raised with R1 first)? Then L1 + left stick
      // sideways hops you round on the standing foot (ballerina spin) instead
      // of leaning. Sticky while L1 is held, so the hops don't switch it off.
      const off = (leg) => Math.abs(p['hip' + leg].x - STANCE.hipX) + Math.abs(Math.abs(p['hip' + leg].z) - STANCE.hipZ);
      const footUp = (leg) => P.parts['foot' + leg].body.translation().y > 0.15;
      // only a leg raised on purpose: set with R1 just before, or cocked on a
      // trigger (a foot that happens to be up mid-step doesn't count)
      const raisedNow = (this.layer === 'legs' && (Math.max(off('L'), off('R')) > 0.35 || footUp('L') !== footUp('R')))
        || s.l2 > 0.3 || s.r2 > 0.3;
      // Decided only at the moment L1 is pressed (a leg set up with R1 first):
      // a foot coming up from a lean while L1 is held mustn't switch a lean into a spin.
      // (while running on, the stride lifting the feet doesn't count)
      this.legRaised = !this.glide && (this.layer === 'body' ? this.legRaised : raisedNow);
    } else {
      this.legRaised = false;
    }
    this.layer = layer;
    // A jump is "in progress" from take-off until the body touches down again
    if (this.inJump) {
      this.inJumpTime += dt;
      if (!P.touchingGround()) this.leftGround = true;
      else if ((this.leftGround && this.jumpTimer <= 0) || this.inJumpTime > 0.5) {
        this.inJump = false;
        this.liftedLeg = null;
        // a diving jump lands on your front / side and skids (like the running dive)
        if (this.diveJump?.k > 0.5 && P.headHeight < 0.9 && s.body) {
          const v = capSpeed(P.centreOfMass().vel); // (whole-body speed: a single part whips about on landing)
          this.dive = { t: DIVE_SLIDE_AFTER, vx: v.x * 0.6, vz: v.z * 0.6, side: 0, sliding: true, landed: true };
          P.setSliding(true);
        }
        this.diveJump = null; this.airStickRef = null;
        // landing with speed: run it out for a few steps instead of tripping
        const v = P.parts.pelvis.body.linvel();
        if (Math.hypot(v.x, v.z) > 1) this.runOut = RUN_OUT_TIME;
      }
    }
    // While walking (and not jumping) the walking support carries the body,
    // so a stride with both feet up never counts as being in the air.
    // (LEGS without a jump counts as standing too: a leg swing that bounces you
    // off your standing foot for a moment mustn't switch the balance help to "in the air")
    // (same for a kick from the ground in any layer: the swing yanks the body
    // up and could lift the standing foot - a kick never launches you)
    const kicking = ['L', 'R'].some((leg) => this.snap?.[leg]?.time > 0 && this.snap[leg].fromGround);
    const legsStanding = (layer === 'legs' || kicking) && !this.inJump && !s.jump && this.jumpTimer <= 0 && !this.down && !this.dive && !this.slide && P.headHeight > DOWN_HEAD;
    // (and the MOVE hop-turn on one foot: balanced on the toes, the foot can sit
    // just above the "grounded" height - that's not flying)
    const hopTurning = Math.hypot(s.rx, s.ry) > 0.5 || this.faceTarget != null;
    const oneLegStand = layer === 'walk' && hopTurning && moveStick < 0.12 && (s.l2 > 0.3) !== (s.r2 > 0.3) && !s.jump && this.jumpTimer <= 0 && !this.down && P.headHeight > DOWN_HEAD;
    // (L1 standing with just the header stick: the chest whipping back and forth
    // mustn't hop him off his feet - it did, and in the air the help let go)
    const headerStand = layer === 'body' && !this.glide && !s.jump && this.jumpTimer <= 0 && !this.inJump && !this.down && !this.dive && !this.slide
      && !(this.getUp > 0) && !this.legRaised && Math.hypot(s.rx, s.ry) < UPPER_ONLY_LEAN && P.headHeight > DOWN_HEAD;
    // (crouched on X the feet are up on the toes, just over the "foot down"
    // height: out of the squat shimmy, adding L1 read as airborne, the help let
    // go and a lean toppled him in 0.25 s before he could spring)
    const fyMax = Math.max(P.parts.footL.body.translation().y, P.parts.footR.body.translation().y);
    const squatStand = s.jump && this.shimmied && this.crouch > 0 && this.jumpTimer <= 0 && !this.down && fyMax < SQUAT_FOOT_Y && P.headHeight > 0.9;
    P.updateContact(dt, ((layer === 'walk' && !this.standing) || this.runOut > 0 || (this.glide && layer !== 'walk') || legsStanding || oneLegStand || headerStand || squatStand) && !this.inJump
      // (a keeper's dive is a flight: counted as walking, the walk brake slowed it 4 -> 1 m/s in the air)
      && !(this.keeperMode && this.ks?.fly > 0));
    this.movement.noPush = this.keeperMode && this.ks?.fly > 0;
    // Soft landing: for a moment after touching down the body can't spring back
    // up faster than LAND_MAX_RISE - landing a flip in a deep tucked squat, the
    // legs straightening to the stance threw him ~1 m back into the air
    this.landSoft = Math.max(0, (this.landSoft ?? 0) - dt);
    if (this.landSoft > 0 && this.jumpTimer <= 0 && !P.airborne) {
      const cv = P.centreOfMass().vel;
      if (cv.y > LAND_MAX_RISE) P.addVelocity({ y: LAND_MAX_RISE - cv.y });
    }
    if (legsStanding || headerStand) {
      // and the hop itself is damped, so the standing foot stays on the grass
      const pel = P.parts.pelvis.body, v = pel.linvel();
      if (v.y > 0) pel.setLinvel({ x: v.x, y: kicking ? Math.min(v.y, KICK_MAX_RISE) : v.y * Math.max(0, 1 - LEGS_HOP_DAMP * dt), z: v.z }, true);
    }
    // Standing leg: with one leg being moved (stick / trigger / kick), the
    // other one is the leg you stand on - weight kept over that foot, its knee
    // firmer, and the hips held at standing height - so moving one leg
    // anywhere in its range never buckles you onto a knee.
    this.supportLeg = null;
    // (also the MOVE hop-turn: standing, one trigger held = hop round on the other foot)
    const pivotStand = layer === 'walk' && hopTurning && moveStick < 0.12 && (s.l2 > 0.3) !== (s.r2 > 0.3) && !this.inJump && !this.down && !(this.getUp > 0);
    if (pivotStand) this.supportLeg = s.l2 > 0.3 ? 'R' : 'L';
    if (pivotStand && P.groundedFeet().includes(this.supportLeg)) this.movement.supportHips(dt, SUPPORT_HIP_HEIGHT);
    // (MOVE standing kick: the other leg is the standing leg - hips held up and
    // its knee firm at the stance bend. It used to sag to -1.4 and the hips
    // dropped ~10 cm while the trigger was held. Straightening that knee, as
    // the R1 standing leg does, made standing kicks erratic, so it keeps its bend)
    this.supportSoft = false;
    if (!pivotStand && layer === 'walk' && moveStick < 0.12 && speedNow < 1.5 && !P.airborne && !this.inJump && !s.jump && this.jumpTimer <= 0 && !this.down && !(this.getUp > 0) && P.headHeight > DOWN_HEAD) {
      const busy = (leg) => (leg === 'L' ? s.l2 : s.r2) > 0.1 || this.snap?.[leg]?.time > 0 || (this.trigPeak?.[leg] ?? 0) > 0.15;
      if (busy('L') !== busy('R')) {
        this.supportLeg = busy('L') ? 'R' : 'L';
        this.supportSoft = true;
        if (P.groundedFeet().includes(this.supportLeg)) this.movement.supportHips(dt, STAND_KICK_HIPS);
      }
    }
    // (running into R1: while the run is still strong the leg you're not using
    // keeps running - it only becomes a planted standing leg when you kick or
    // the run has faded. Planting it while the stride still pushed drove the
    // hips on past both feet and he ended up leaning ~30 deg, then toppled.)
    const glideRunning = layer === 'legs' && this.glide && Math.exp(-this.glide.t / GLIDE_TIME) > 0.5
      && !(s.l2 > 0.1 || s.r2 > 0.1 || ['L', 'R'].some((l) => this.snap?.[l]?.time > 0));
    if (!pivotStand && !glideRunning && (legsStanding || (layer === 'body' && this.legRaised && !P.airborne))) {
      const use = (x, y, tr, leg) => Math.hypot(x, y) + tr + (this.snap?.[leg]?.time > 0 ? 1 : 0);
      const uL = use(s.lx, s.ly, s.l2, 'L'), uR = use(s.rx, s.ry, s.r2, 'R');
      if (layer === 'body') this.supportLeg = P.parts.footL.body.translation().y < P.parts.footR.body.translation().y ? 'L' : 'R';
      else if (Math.max(uL, uR) > 0.15 && Math.min(uL, uR) <= 0.15) this.supportLeg = uL <= 0.15 ? 'L' : 'R';
      if (this.supportLeg && P.groundedFeet().includes(this.supportLeg)) {
        this.movement.supportHips(dt, SUPPORT_HIP_HEIGHT);
      }
    }
    const airborne = P.airborne;
    // LEGS on the ground with both sticks in use: you can't move both legs
    // while standing on them, so the balance assist picks a standing leg (the
    // one you're moving less; it stays the standing leg while both are busy)
    // and keeps it mostly under you. In the air both legs are fully yours.
    if (layer === 'legs' && !airborne && !this.inJump && !s.jump && this.jumpTimer <= 0) {
      const amt = { L: Math.hypot(s.lx, s.ly), R: Math.hypot(s.rx, s.ry) };
      if (amt.L > 0.2 && amt.R > 0.2) {
        if (!this.standLeg) {
          // the foot that's on the ground (the other leg is already up), else the leg moved less
          const fy = (leg) => P.parts['foot' + leg].body.translation().y;
          const d = fy('L') - fy('R');
          this.standLeg = d > 0.05 ? 'R' : d < -0.05 ? 'L' : amt.L <= amt.R ? 'L' : 'R';
        }
        const k = STAND_LEG_FREEDOM;
        s = this.standLeg === 'L' ? { ...s, lx: s.lx * k, ly: s.ly * k } : { ...s, rx: s.rx * k, ry: s.ry * k };
      } else this.standLeg = null;
    } else this.standLeg = null;
    this.movement.noBrake = this.inJump || s.jump; // keep momentum through a jump
    // BODY right stick y = whole-body lean, done purely with joints:
    //  on the ground: lean from the ankles + hips (like shifting your weight)
    //  in the air: change body shape (arch back / pike forward) - no extra spin
    // (no leaning while getting up or lying down - the get-up does its own thing)
    const busy = this.getUp > 0 || this.down;
    const leanFRaw = layer === 'body' && !busy ? -s.ry : 0; // + = forward
    // (controller left stick x = lean sideways - no turning in BODY; turn with
    // the right stick in MOVE)
    const leanRRaw = layer === 'body' && !this.legRaised && !busy ? s.rx : 0; // + = to the right (with a leg up, sideways = spin instead)
    // (the whole-body lean moves at a human pace: snapping the ankles + hips to
    // a full lean at once flicked the feet up and threw the legs out behind)
    // (only on the ground - in the air the stick is the rotation control, read directly)
    const ls = this.leanS ??= { f: 0, r: 0 };
    if (P.airborne || layer !== 'body' || this.glide) { ls.f = leanFRaw; ls.r = leanRRaw; }
    else {
      // (in slow-mo the lean follows the stick quicker in game time - by the square
      // root, like the header stick: it took ~2 s real to lean in deep slow-mo)
      // (in goal the lean goes further - it's all from the ankles, no chest bend, and it's how he sets himself to dive)
      let mx = BODY_LEAN_RATE * dt / Math.sqrt(Math.max(0.3, this.timeScale ?? 1)); const cv = curveStick(leanRRaw, leanFRaw), kg = this.keeperMode && this.keeperCoiling ? KEEPER_LEAN : 1;
      if (this.keeperMode && this.keeperCoiling) mx *= KEEPER_LEAN_RATE;
      ls.f += clamp(cv.y * kg - ls.f, -mx, mx); ls.r += clamp(cv.x * kg - ls.r, -mx, mx);
    }
    const leanF = ls.f, leanR = ls.r;
    // Whole-body lean: the body tips from the ankles as one column (the hips
    // tilt with it - see pelvisTilt below). Bending the hips to keep the pelvis
    // upright made a backwards lean fold the chest FORWARD while the legs went
    // back (it looked like falling forwards).
    const poseK = 1;
    const legLean = (leg) => airborne
      ? { hipX: 0, hipZ: 0, ankleX: 0, ankleZ: 0 }
      : { hipX: 0, hipZ: 0, ankleX: BODY_LEAN_ANKLE * leanF, ankleZ: BODY_LEAN_SIDE * leanR };
    this.bodyLean = airborne ? { f: 0, r: 0 } : { f: leanF, r: leanR };
    // In the air the facing is frozen (reading it mid-flip would jump 180 deg
    // when upside down); on landing adopt wherever the body points, so there's no snap.
    if (airborne) {
      this.wasAirborne = true;
      // Did you take control in the air (R1 legs, L1 body)? Then the jump is
      // yours from here on: letting go doesn't stop your rotation dead or bring
      // the legs back under you for a tidy landing - after a scissor kick he
      // used to right himself and land on his feet. (A MOVE jump with a MOVE
      // kick is easy mode: it still lands tidily.)
      // (only once it has really tipped you over: a header nod or a small
      // jumping volley still lands tidily - without the hold, the slow spin
      // a volley leaves behind put him on his face)
      // (with R1 alone only back / sideways counts - the way scissor and
      // overhead kicks take you; forwards is L1's diving header)
      if ((layer === 'legs' || layer === 'body') && (() => { const pl = P.torsoLean(this.heading, 'pelvis'); return Math.hypot(layer === 'body' ? pl.back : Math.max(0, pl.back), pl.right) > AIR_MOVED_TILT; })()) this.airMoved = true;
    } else if (this.wasAirborne) {
      // re-read the facing on landing, but only if roughly upright (lying
      // face-down after a dive the "facing" reading is meaningless)
      // and only if you deliberately turned / rotated in the air - otherwise keep
      // the facing you jumped with (a little landing wobble shouldn't turn you)
      const lean = P.torsoLean(this.heading);
      if (this.airTurned && Math.abs(lean.back) < 1.0 && Math.abs(lean.right) < 1.0) this.heading = P.yaw();
      // Landing off balance: no miracle recovery - for a moment the balance
      // help mostly lets go and gravity decides whether you stay up
      // (a running landing leans forward with the run - that's not off balance)
      const pv = P.parts.pelvis.body.linvel(), runLand = Math.hypot(pv.x, pv.z) > 1.5;
      const fwdOk = runLand ? LAND_RUN_LEAN : 0;
      const backOk = runLand && layer === 'walk' && !this.airMoved ? LAND_RUN_BACK : 0;
      const landBack = lean.back < 0 ? Math.min(0, lean.back + fwdOk) : Math.max(0, lean.back - backOk);
      // (and the one-footed take-off tips a running jump sideways a bit)
      const landSide = Math.sign(lean.right) * Math.max(0, Math.abs(lean.right) - (backOk ? LAND_RUN_SIDE : 0));
      if (Math.hypot(landBack, landSide) > LAND_LOOSE_TILT) this.landLoose = LAND_LOOSE_TIME;
      this.landLooseMoved = this.airMoved;
      // (after moving in the air the hips count too - legs up, chest still
      // fairly upright is a scissor kick landing on your back - and it stays
      // loose longer: you go down, △ gets you up)
      if (this.airMoved) {
        const pl = P.torsoLean(this.heading, 'pelvis');
        if (Math.max(Math.hypot(landBack, lean.right), Math.hypot(pl.back, pl.right)) > LAND_LOOSE_TILT) this.landLoose = AIR_MOVED_LOOSE_TIME;
      }
      this.airMoved = false; this.airBodyUsed = false;
      this.landSoft = LAND_SOFT_TIME;
      this.airTurned = false;
      this.faceTarget = null; this.wasAirborne = false;
    }

    // ---------- legs ----------
    P.legBoost = 1;
    const jumpHeld = s.jump;
    let jumpReleased = this.prevJump && !jumpHeld;
    const jumpPressed = jumpHeld && !this.prevJump;
    this.prevJump = jumpHeld;
    // Jump buffer (MOVE): X charged and let go just before touching down (still
    // in the air - easy to do in slow-mo) used to do nothing at all. Now it's
    // kept for JUMP_BUFFER and fires as you land.
    if (jumpReleased && airborne && layer === 'walk' && this.crouch > JUMP_MIN_POWER && !(this.jumpTimer > 0)) {
      this.jumpBuffer = { c: this.crouch, t: JUMP_BUFFER };
    } else if (this.jumpBuffer) {
      this.jumpBuffer.t -= dt;
      if (jumpHeld || this.jumpBuffer.t <= 0 || layer !== 'walk') this.jumpBuffer = null;
      else if (!airborne) {
        this.crouch = this.jumpBuffer.c; jumpReleased = true; this.jumpBuffer = null;
        this.chargedMoving = moveStick > 0.2 && speedNow > 1; // (running on = a running jump)
      }
    }
    // X pressed while still or moving gently = a squat (shimmy if you move);
    // pressed while running = a running jump
    // (walking only: a jog is a run - X there is a running jump)
    if (jumpPressed) { this.shimmy = speedNow < SHIMMY_MAX_SPEED && moveStick <= SHIMMY_MAX_STICK && !P.airborne; this.shimmied = false; }
    else if (!jumpHeld && !jumpReleased) this.shimmy = false;
    // Crocodile dive (spring while falling): already going over - a running
    // dive, a lean fall, even nearly flat - but feet still on or by the grass?
    // Hold X and the knees bend under you; let go and the legs spring you on
    // along the fall, nearly all of it horizontally (a low, flat, long dive -
    // keepers' low dives too). Replaces the old instant tap-X leap.
    {
      const fy = Math.min(P.parts.footL.body.translation().y, P.parts.footR.body.translation().y);
      // (how far over you are = the line from the feet to the head, not the
      // hips: in a deep squat the hips tip forward a lot but you're not falling)
      const fmid = { x: (P.parts.footL.body.translation().x + P.parts.footR.body.translation().x) / 2, y: fy, z: (P.parts.footL.body.translation().z + P.parts.footR.body.translation().z) / 2 };
      const hd = P.parts.head.body.translation();
      const tilt = Math.atan2(Math.hypot(hd.x - fmid.x, hd.z - fmid.z), Math.max(0.01, hd.y - fmid.y));
      this.fallSpringCool = Math.max(0, (this.fallSpringCool ?? 0) - dt);
      // (and really going down: a deep squat with a slight back lean puts the
      // head behind the feet too - that's a backflip set-up, not a fall)
      // (in MOVE, a jump you're already charging stays a jump unless you're really
      // going over: landing a running jump in the crouched run leans the head out
      // past the feet, and letting go of X gave a little crocodile hop instead of
      // the jump - user: "a big hold of X should get a big jump")
      const chargingJump = layer === 'walk' && this.crouch > 0 && !this.fallSpring && !this.dive;
      const falling = (this.dive && !this.dive.sliding) || (!chargingJump && tilt > FALL_SPRING_TILT && P.headHeight < FALL_SPRING_LOW) || tilt > FALL_SPRING_TILT_BIG;
      const can = falling && fy < FALL_SPRING_FOOT && P.headHeight > FALL_SPRING_HEAD && !this.inJump && !this.slide
        && !this.down && !(this.getUp > 0) && !(this.fallSpringCool > 0)
        && !this.keeperMode;   // (in goal the spring is keeperSaveStep's: the low side lean dipped the head under FALL_SPRING_LOW, this took over and he bobbed)
      if (can) this.fallSpringNear = FALL_SPRING_GRACE; else this.fallSpringNear = Math.max(0, (this.fallSpringNear ?? 0) - dt);
      if (jumpHeld && can) {
        // (a squat already charging when you tipped over carries on into it)
        this.fallSpring ??= { c: this.crouch };
        this.fallSpring.c = Math.min(1, this.fallSpring.c + this.realDt(dt) * FALL_SPRING_RATE);
        // (gathering the knees under you slows the tumble: a running dive threw
        // the legs up behind so fast the feet were 0.7 m off the grass before
        // there was time to spring)
        const sp = P.getSpin(this.heading);
        P.steerSpin({ pitch: clamp(sp.pitch, -FALL_CHARGE_SPIN, FALL_CHARGE_SPIN), roll: clamp(sp.roll, -FALL_CHARGE_SPIN, FALL_CHARGE_SPIN) }, this.heading, 0.3);
      } else if (jumpReleased && this.fallSpring && this.fallSpringNear > 0) {
        const pw = Math.max(FALL_SPRING_MIN, this.fallSpring.c);
        // which way: the way you're falling (feet -> head along the grass)...
        const fm = { x: (P.parts.footL.body.translation().x + P.parts.footR.body.translation().x) / 2, z: (P.parts.footL.body.translation().z + P.parts.footR.body.translation().z) / 2 };
        const hp = P.parts.head.body.translation(), cv = P.centreOfMass().vel;
        let dx = hp.x - fm.x, dz = hp.z - fm.z, dm = Math.hypot(dx, dz);
        if (dm < 0.2) { dx = cv.x; dz = cv.z; dm = Math.hypot(dx, dz); }
        if (dm < 0.2) { dx = -Math.sin(this.heading); dz = -Math.cos(this.heading); dm = 1; }
        dx /= dm; dz /= dm;
        // ...steered towards the L1 stick
        if (layer === 'body' && Math.hypot(s.rx, s.ry) > 0.4) {
          const h = this.heading, sm = Math.hypot(s.rx, s.ry);
          const wx = (-Math.sin(h) * -s.ry + Math.cos(h) * s.rx) / sm, wz = (-Math.cos(h) * -s.ry - Math.sin(h) * s.rx) / sm;
          dx = lerp(dx, wx, FALL_SPRING_STICK); dz = lerp(dz, wz, FALL_SPRING_STICK);
          const m = Math.hypot(dx, dz) || 1; dx /= m; dz /= m;
        }
        const add = (FALL_SPRING_H[0] + FALL_SPRING_H[1] * pw) * A.jumpPower;
        let vx = cv.x + dx * add, vz = cv.z + dz * add;
        const vm = Math.hypot(vx, vz);
        if (vm > FALL_SPRING_MAX) { vx *= FALL_SPRING_MAX / vm; vz *= FALL_SPRING_MAX / vm; }
        const vy = Math.max(cv.y, FALL_SPRING_UP[0] + FALL_SPRING_UP[1] * pw);
        // (eased in over a moment, not one jerk)
        // (and the spring stops the tumble: a crocodile dive glides flat - with
        // the forward rotation of the fall left on, the push just rolled him
        // over onto his head)
        this.fallPush = { x: vx - cv.x, y: vy - cv.y, z: vz - cv.z, left: FALL_SPRING_TIME, flat: FALL_SPRING_FLAT };
        // (skids on along the grass as soon as it lands: gripping, a low spring
        // out of a running dive only carried ~1 m)
        if (s.body) { this.dive = { t: 0, vx, vz, side: 0, sprung: true, sliding: true }; P.setSliding(true); this.glide = null; }
        this.fallSpring = null; this.fallSpringCool = FALL_SPRING_COOL;
        this.crouch = 0;
      } else if (!jumpHeld || !falling) this.fallSpring = null;
      if (this.fallPush) {
        const f = this.fallPush;
        if (f.left > 1e-6) {
          const share = Math.min(1, dt / f.left);
          P.addVelocity({ x: f.x * share, y: f.y * share, z: f.z * share });
          f.x *= 1 - share; f.y *= 1 - share; f.z *= 1 - share; f.left -= dt;
        }
        P.steerSpin({ pitch: 0, roll: 0 }, this.heading, 0.35);
        f.flat -= dt;
        if (f.left <= 1e-6 && f.flat <= 0) this.fallPush = null;
      }
    }
    let turning = 0;

    // △: get back up (from lying on your front, back or side)
    if (s.pressed?.getUp || (this.keeperMode && this.down && jumpPressed)) {
      if (!s.pressed?.getUp) this.keeperXCancel = true;
      this.getUpExtra = 0;   // (X got him up: held on, it doesn't charge a jump)
      this.getUp = this.getUpDur();
      // which way up are you lying? (chest facing the grass = press-up; facing the sky = sit-up)
      const r = P.parts.torso.body.rotation();
      const chest = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
      this.getUpFace = chest.y < -0.4 ? 'down' : chest.y > 0.4 ? 'up' : 'side';
      this.dive = null; this.slide = null; this.glide = null; this.recover = 0;
      this.runOut = 0; this.jumpTimer = 0; this.inJump = false; this.crouch = 0;
      P.setSliding(false);
    }
    // Fallen over (head near the grass, not mid-move): stay down until △.
    // The balance help lets go so you lie there like a real fall.
    const lowNow = P.headHeight < DOWN_HEAD && !airborne && !this.slide && !this.dive && !(this.getUp > 0) && !this.inJump
      && !(this.keeperMode && this.keeperCoiling && P.headHeight > KEEPER_COIL_DOWN);   // (a keeper bent low to the side + X's crouch: head ~0.65, ready to spring - not fallen)
    this.lowTime = lowNow ? (this.lowTime ?? 0) + dt : 0;
    if (this.lowTime > 0.3) { this.down = true; this.glide = null; this.recover = 0; this.runOut = 0; }
    // Landing on your head, upside down: you crumple at once (muscles go, the
    // body folds over) - no standing on your head with stiff muscles
    const headY = P.parts.head.body.translation().y, pelY = P.parts.pelvis.body.translation().y;
    if (!this.down && !(this.getUp > 0) && !this.slide && headY < CRUMPLE_HEAD && pelY > headY + CRUMPLE_ABOVE) {
      this.down = true; this.downTime = 0; this.inJump = false; this.jumpTimer = 0; this.takeoffSpin = null;
      this.dive = null; this.glide = null; this.recover = 0; this.runOut = 0; this.diveJump = null; this.airStickRef = null;
      P.setSliding(false);
    }
    if (this.getUp > 0) this.down = false;
    // (getting up: strength comes back over the first part of the get-up -
    // switching straight from limp to full yanked him into a squat at once)
    P.unlimp = {};
    P.limp = this.down ? DOWN_LIMP : this.getUp > 0 ? lerp(DOWN_LIMP, 1, clamp((1 - this.getUp / this.getUpDur()) / GET_UP_STRENGTH_IN, 0, 1)) : 1;
    this.downTime = this.down ? (this.downTime ?? 0) + dt : 0;
    const kickingDown = ['L', 'R'].some((l) => (l === 'L' ? s.l2 : s.r2) > 0.1 || this.snap?.[l]?.time > 0);
    if (this.down && this.downTime > DOWN_SETTLE && !kickingDown) {
      // lying on the grass: once the fall has played out, the body comes to rest
      // and stays there (no creeping round) until △
      const k = Math.max(0, 1 - DOWN_REST_DAMP * dt);
      for (const part of Object.values(P.parts)) {
        const b = part.body, w = b.angvel(), v = b.linvel();
        b.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
        b.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true);
      }
    }
    if (this.getUp > 0) {
      // A natural get-up in three stages (k: 0 -> 1):
      //  1. push up: hands push the chest off the grass (face down: press-up;
      //     face up: hands behind, sit up) while the knees tuck in under you
      //  2. crouch: torso upright, hips rise to a crouch, arms forward for balance
      //  3. stand up
      // The chest leads and the hips follow, each turned upright at a capped
      // rate and the hips lifted to each stage's height (no flinging about).
      this.getUp -= dt;
      this.movement.idle(dt);
      // (in goal, the quick get-up: the hips rose before the chest from face down and he
      // jackknifed onto his head - the hips wait for the chest, and the get-up isn't over
      // until the chest is up (at most GU_TUNE.extra longer))
      let chestUp = 1;
      if (this.keeperMode) {
        const r = P.parts.torso.body.rotation(); chestUp = 1 - 2 * (r.x * r.x + r.z * r.z);
        const pr = P.parts.pelvis.body.rotation(), hipsUp = 1 - 2 * (pr.x * pr.x + pr.z * pr.z);
        // (and not over until he's really upright: ending ~25° over, the help let go and he toppled - the old get-up too)
        if (this.getUp < 0.05 && Math.min(chestUp, hipsUp) < GU_TUNE.upEnd && (this.getUpExtra = (this.getUpExtra ?? 0) + dt) < GU_TUNE.extra) this.getUp = 0.05;
      }
      const k = 1 - this.getUp / this.getUpDur();
      // (one steady rise: before, the squat came almost at once and then he sat
      // in it for most of a second before standing)
      const crouch = k < 0.45 ? 1 : 1 - (k - 0.45) / 0.55;
      const tt = Math.min(1, dt * 8);
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = lerp(p['hip' + leg].x, lerp(STANCE.hipX, 1.5, crouch), tt);
        p['hip' + leg].y = lerp(p['hip' + leg].y, 0, tt);
        p['hip' + leg].z = lerp(p['hip' + leg].z, sign * STANCE.hipZ, tt);
        p['knee' + leg] = lerp(p['knee' + leg], lerp(STANCE.knee, -2.1, crouch), tt);
        p['ankle' + leg].x = lerp(p['ankle' + leg].x, lerp(STANCE.ankleX, 0.6, crouch), tt);
        p['ankle' + leg].z = lerp(p['ankle' + leg].z, -sign * STANCE.hipZ, tt);
      }
      let hipTarget = k < 0.25 ? 0.3 : k < 0.45 ? lerp(0.3, 0.55, (k - 0.25) / 0.2) : lerp(0.55, 0.92, (k - 0.45) / 0.55);
      // (stage 1 slower: the chest rises on the arms, like a press-up)
      // (the chest leads early on, then the hips; steered part by part here -
      // turning the whole body as one piece would swing the legs into the grass)
      const fast = GET_UP_TIME / this.getUpDur();   // (a quicker get-up turns and rises quicker)
      this.steerUpright('torso', (k < 0.3 ? GET_UP_PUSH_RATE : GET_UP_TURN_RATE) * fast);
      if (k > 0.2) this.steerUpright('pelvis', GET_UP_TURN_RATE * fast);
      const pel = P.parts.pelvis.body, v = pel.linvel(), y = pel.translation().y;
      if (this.keeperMode) hipTarget = Math.min(hipTarget, GU_TUNE.hip0 + GU_TUNE.hip1 * clamp(chestUp, 0, 1));
      const hk = this.keeperMode ? GU_TUNE.h : 0.9;   // (in goal the quick get-up swung the hips ~1 m sideways)
      pel.setLinvel({ x: v.x * hk, y: clamp((hipTarget - y) * 6 * fast, -1, 2 * fast), z: v.z * hk }, true);
      if (this.getUp <= 0) { this.getUpFace = null; this.getUpExtra = 0; if (this.keeperMode && GU_TUNE.rec) this.recover = GU_TUNE.rec; }   // (in goal: a moment of hip support at the end - the quick get-up sometimes sank back down)
      this.triggerKicks(s, t);
    } else if (this.down) {
      // lying on the grass: legs relaxed, no running, no help (△ to get up)
      this.crouch = 0;
      this.movement.idle(dt);
      const kk = this.triggerKicks(s, t);
      for (const leg of ['L', 'R']) if (!kk[leg]) this.manualLeg(leg, 0, 0, 0, t);
    } else if (this.dive) {
      // Diving forward: legs push off behind, arms reach forward, the balance
      // help lets go and the run-up carries you over (then a short belly slide)
      const dv = this.dive; dv.t += dt;
      const sp0 = Math.hypot(dv.vx, dv.vz);
      const target = Math.max(0, sp0 - DIVE_DECEL * dv.t);
      // (a plank fall skids once it's down - and until then the crocodile spring (X) is still on)
      if (dv.t > DIVE_SLIDE_AFTER && !dv.sliding && !dv.plank) { dv.sliding = true; P.setSliding(true); }
      if (!s.body || dv.t > DIVE_MAX_TIME) {
        // (lying after the dive: stay down until △)
        this.dive = null; P.setSliding(false);
        if (P.headHeight < DOWN_HEAD) this.down = true; else this.getUp = this.getUpDur();
      } else {
        // (a running fall carries only its own momentum until it's down: pushing
        // the hips + chest on at running speed while the feet grip spun him
        // round his middle and flipped the feet up)
        // (until he's actually down - not the belly-skid timer)
        if (dv.plank !== false) dv.plank = !dv.side && !dv.sprung && !dv.landed && P.headHeight > PLANK_DOWN_HEAD;
        const plank = dv.plank;
        // (...and the feet slide on with him instead of snagging: tripped at
        // running speed, a plank pivoting on stuck feet flings them up)
        if (plank && !dv.slick) { dv.slick = true; P.setSliding(true); }
        // (and it tips over no faster than a plank does: spun faster than ~3 rad/s
        // the body lifts off its own feet and they fly up)
        if (plank && !s.jump) {
          const sp = P.getSpin(this.heading);
          P.steerSpin({ pitch: clamp(sp.pitch, -PLANK_SPIN_MAX, PLANK_SPIN_MAX), roll: clamp(sp.roll, -PLANK_SPIN_MAX, PLANK_SPIN_MAX) }, this.heading, 0.8);
        }
        if (sp0 > 0.1 && !plank) this.movement.pushTowards((dv.vx / sp0) * target, (dv.vz / sp0) * target, dt);
        const tt = Math.min(1, dt * 12);
        for (const leg of ['L', 'R']) {
          if (dv.side) {
            // sideways: legs roll over to that side with the body
            // (the legs swing out the other way and push you over - tested to
            // tip you to the stick side reliably whatever the stride phase)
            const sign = leg === 'R' ? 1 : -1;
            p['hip' + leg].x = lerp(p['hip' + leg].x, 0.1, tt);
            p['knee' + leg] = lerp(p['knee' + leg], -0.1, tt);
            p['hip' + leg].z = lerp(p['hip' + leg].z, sign * STANCE.hipZ + SIDE_FALL_LEAN * dv.side, tt);
            p['ankle' + leg].z = lerp(p['ankle' + leg].z, -sign * STANCE.hipZ - SIDE_FALL_LEAN * dv.side, tt);
          } else if (dv.sprung || dv.landed) {
            p['hip' + leg].x = lerp(p['hip' + leg].x, -0.25, tt);
            p['knee' + leg] = lerp(p['knee' + leg], -0.15, tt);
            p['ankle' + leg].x = lerp(p['ankle' + leg].x, -0.5, tt);
          } else {
            // (user: falling forward off a run is a plank going over from the
            // ankles - the feet are the last thing to leave the grass, ready to
            // spring with X at the last moment. Legs thrown back behind made
            // him hop and flung both feet ~0.7 m up before he landed.)
            p['hip' + leg].x = lerp(p['hip' + leg].x, PLANK_HIP, tt);
            p['hip' + leg].z = lerp(p['hip' + leg].z, (leg === 'R' ? 1 : -1) * STANCE.hipZ * 0.5, tt);
            p['knee' + leg] = lerp(p['knee' + leg], PLANK_KNEE, tt);
            p['ankle' + leg].x = lerp(p['ankle' + leg].x, PLANK_ANKLE, tt);
          }
        }
        this.triggerKicks(s, t); // (L2 / R2 still kick mid-dive / skidding)
      }
    } else if (this.slide) {
      // Slide tackle / sliding finish: lead leg out front, the other tucked,
      // leaning back, skimming along the grass on the run-up
      const sl = this.slide; sl.t += dt;
      const sp0 = Math.hypot(sl.vx, sl.vz);
      const target = Math.max(0, sp0 - SLIDE_DECEL * sl.t);
      // (the slide goes on while you hold L1 OR R1: switch to R1 mid-slide and
      // the legs are yours - tackle, hook the ball, kick it - still sliding)
      if ((!s.body && !s.legs) || target < 0.4 || sl.t > SLIDE_MAX_TIME) {
        // (a slide is a move, not a fall: you get up from it by yourself)
        this.slide = null; P.setSliding(false); this.getUp = this.getUpDur();
      } else {
        // carried along firmly on the run-up (the trailing foot mustn't brake it)
        this.movement.pushTowards((sl.vx / sp0) * target, (sl.vz / sp0) * target, dt * SLIDE_CARRY);
        // thrown back: hips and chest tip back at a capped rate whatever the
        // stride was doing, so the legs shoot out in front - never a faceplant
        this.steerBody('pelvis', SLIDE_BODY_BACK, SLIDE_TIP_RATE);
        const pel = P.parts.pelvis.body, pv = pel.linvel(), py = pel.translation().y;
        if (py > SLIDE_HIP_HEIGHT) pel.setLinvel({ x: pv.x, y: Math.min(pv.y, (SLIDE_HIP_HEIGHT - py) * 5), z: pv.z }, true);
        const tt = Math.min(1, dt * 12);
        // the slide's own leg shape: lead leg out front, the other tucked (a
        // lunge: both out front)...
        // ...but with R1 held (and not L1) a leg you move with its stick or
        // trigger is yours: hook it round, poke it, snap a kick off the trigger
        const use = (x, y, trig, leg) => layer === 'legs' && (Math.hypot(x, y) > 0.2 || trig > 0.1 || this.snap?.[leg]?.time > 0 || (this.trigPeak?.[leg] ?? 0) > 0.15);
        const useL = use(s.lx, s.ly, s.l2, 'L'), useR = use(s.rx, s.ry, s.r2, 'R');
        if (!useR) {
          p.hipR.x = lerp(p.hipR.x, 1.3, tt); p.kneeR = lerp(p.kneeR, -0.15, tt); p.ankleR.x = lerp(p.ankleR.x, 0.1, tt);
          p.hipR.z = lerp(p.hipR.z, STANCE.hipZ, tt); p.hipR.y = lerp(p.hipR.y, 0, tt);
        }
        if (!useL) {
          if (sl.both) { p.hipL.x = lerp(p.hipL.x, 1.3, tt); p.kneeL = lerp(p.kneeL, -0.15, tt); p.ankleL.x = lerp(p.ankleL.x, 0.1, tt); }
          else { p.hipL.x = lerp(p.hipL.x, 0.7, tt); p.kneeL = lerp(p.kneeL, -1.8, tt); p.ankleL.x = lerp(p.ankleL.x, 0.3, tt); }
          p.hipL.z = lerp(p.hipL.z, -STANCE.hipZ, tt); p.hipL.y = lerp(p.hipL.y, 0, tt);
        }
        if (useL) this.manualLeg('L', -s.lx, s.ly, s.l2, t);
        if (useR) this.manualLeg('R', s.rx, s.ry, s.r2, t);
        // (L1 slide: the triggers still kick, from the slide's leg shape)
        this.triggerKicks(s, t, ['L', 'R'].filter((l) => !(l === 'L' ? useL : useR)));
      }
    } else if (this.recover > 0) {
      // Getting back up after a slide: legs under you, hips helped up
      this.recover -= dt;
      this.crouch = 0;
      const kk = this.triggerKicks(s, t);
      for (const leg of ['L', 'R']) if (!kk[leg]) this.manualLeg(leg, 0, 0, 0, t);
      this.movement.supportHips(dt, 0.9);
    } else if (this.jumpTimer > 0) {
      // Take-off: legs extend with a push from the toes
      this.jumpTimer -= dt;
      if (this.takeoffSpin) {
        // Through the take-off (not in one jolt at either end - that was the
        // "little jerk"): the body builds up to the take-off speed it should
        // have, travels the way it was leaning, and eases into the rotation the
        // lean earned (which also cancels stray spin from the legs extending)
        const ts = this.takeoffSpin, dj = this.diveJump;
        this.takeoffT = (this.takeoffT ?? 0) + dt;
        // (not in its first moments: released deep in the squat he's often up on
        // his toes, off the grass for a step - the take-off "ended" at once, the
        // cap below was dropped and the legs then pushed on top: hips 1.9 m)
        const ending = this.jumpTimer <= 0 || (!P.touchingGround() && this.takeoffT > TAKEOFF_MIN);
        const f = ending ? 1 : clamp(this.takeoffT / (this.takeoffDur ?? JUMP_TIME), 0, 1);
        // a jump always gets off the ground properly, however the legs were
        // placed or a foot snagged (they only add to it when they push well)
        // (running jumps too: an awkward stride phase used to give less than a standing jump)
        // (a standing jump - from a lean too - gets at least what a straight one
        // gets from its legs: leaning while charging used to tip the push off
        // vertical and the jump came out ~27 cm lower)
        const topup = !this.runningJump && this.releaseVel ? JUMP_TOPUP_STAND : JUMP_TOPUP;
        const want = (topup[0] + topup[1] * this.jumpPower) * (this.runningJump ? A.runningJumpPower * RUN_TOPUP : A.jumpPower) * (dj?.lift ?? 1);
        const vy = P.centreOfMass().vel.y;
        if (vy < want * f) P.addVelocity({ y: (want * f - vy) * (ending ? 1 : 0.5) });
        // ...and never MORE than a real athlete: a full standing jump used to
        // leave the legs' push on top and lift the feet ~1.5 m (a second in the
        // air). Now the standing take-off speed is at most `want` (feet ~0.6 m
        // at full power - a top footballer's standing leap).
        // (running too - user: a jump straight off a running landing went way up, hips 1.76 m vs 1.35)
        else if (vy > want * (this.runningJump ? JUMP_CEIL_RUN : JUMP_CEIL)) P.addVelocity({ y: (want * (this.runningJump ? JUMP_CEIL_RUN : JUMP_CEIL) - vy) * (ending ? 1 : 0.5) });
        if (dj?.push) {
          dj.given ??= 0;
          const share = ending ? 1 - dj.given : Math.min(1 - dj.given, dt / (this.takeoffDur ?? JUMP_TIME));
          P.addVelocity({ x: dj.push.x * share, z: dj.push.z * share });
          dj.given += share;
        }
        // A standing jump goes where the lean sends it and nowhere else: the
        // legs extending out of the crouch used to drift every jump ~0.5 m
        // forward, so "a slight lean back" and "no lean" felt very different.
        // (the momentum the lean already had when X was let go is kept: that's
        // the body really tipping that way)
        if (!this.runningJump && this.releaseVel) {
          const cv = P.centreOfMass().vel, g0 = dj?.given ?? 0;
          const ex = this.releaseVel.x + (dj?.push?.x ?? 0) * g0, ez = this.releaseVel.z + (dj?.push?.z ?? 0) * g0;
          // (a real dive keeps all its tipping momentum - but out of the shimmy
          // the momentum is the shuffle's, so it's steered like any jump)
          const k = (ending ? 1 : 0.25) * (dj?.shimmy ? 1 : 1 - (dj?.k ?? 0));
          P.addVelocity({ x: (ex - cv.x) * k, z: (ez - cv.z) * k });
        }
        P.steerSpin({ pitch: ts.pitch, roll: ts.roll }, ts.heading, ending ? 0.6 : 0.15);
        if (ending) {
          // (the legs may still be extending: a standing jump stays capped for the rest of the push)
          this.jumpCapVy = want * (this.runningJump ? JUMP_CEIL_RUN : JUMP_CEIL);
          this.airSpin = { pitch: ts.pitch, roll: ts.roll }; // air control starts from the earned spin
          this.takeoffSpin = null; this.releaseVel = null;
        }
      }
      else if (this.jumpCapVy) {
        const vy = P.centreOfMass().vel.y;
        if (vy > this.jumpCapVy) P.addVelocity({ y: this.jumpCapVy - vy });
      }
      const jp = this.jumpPower;
      // (a kick pressed during the take-off isn't lost: remember the press,
      // and it fires once you're up)
      this.trigPeak ??= {};
      // (...but one let go DURING the take-off strikes at once - user: "letting
      // go of R2 he's not immediately doing the kicking motion". Waiting until
      // airborne was 0.1-0.2 s of game time = up to ~0.5 s real at 50% speed
      // + slow-mo. That leg stops pushing; the jump's top-up still lifts you.)
      const kickNow = {};
      for (const [leg, tr] of [['L', s.l2], ['R', s.r2]]) {
        const pk = this.trigPeak[leg] ?? 0;
        kickNow[leg] = (pk > 0.15 && tr < Math.max(0.08, pk * 0.35)) || this.snap?.[leg]?.time > 0;
        if (tr > 0.1 && !kickNow[leg]) { this.trigPeak[leg] = Math.max(pk, tr); this.kickCharge(leg, tr); }
      }
      // A running take-off comes from the stride: the legs just carry on
      if (this.runningJump) {
        // one-footed take-off: the swing knee drives up, the other leg pushes off the toes
        const tt = Math.min(1, dt * 25);
        for (const leg of ['L', 'R']) {
          if (kickNow[leg]) continue;
          const drive = leg === this.driveLeg;
          p['hip' + leg].x = lerp(p['hip' + leg].x, drive ? 1.4 : -0.15, tt);
          p['knee' + leg] = lerp(p['knee' + leg], drive ? -1.7 : -0.15, tt);
          p['ankle' + leg].x = lerp(p['ankle' + leg].x, drive ? 0 : -0.6, tt);
        }
      } else {
      P.legBoost = lerp(JUMP_BOOST[0], JUMP_BOOST[1], jp);
      for (const leg of ['L', 'R']) {
        if (leg === this.liftedLeg || kickNow[leg]) continue; // (a lifted leg stays where it is)
        const sign = leg === 'R' ? 1 : -1;
        p['hip' + leg].x = 0.1; p['hip' + leg].z = sign * STANCE.hipZ;
        p['knee' + leg] = lerp(JUMP_KNEE[0], JUMP_KNEE[1], jp);
        p['ankle' + leg].x = -0.5; p['ankle' + leg].z = -sign * STANCE.hipZ;
      }
      } // (running jump: the legs keep their stride pose)
      for (const leg of ['L', 'R']) {
        if (!kickNow[leg]) continue;
        const own = layer === 'legs';
        this.manualLeg(leg, own ? (leg === 'L' ? -s.lx : s.rx) : 0, own ? (leg === 'L' ? s.ly : s.ry) : 0, leg === 'L' ? s.l2 : s.r2, t);
      }
    } else if (jumpHeld && !airborne && layer === 'walk' && this.shimmy && moveStick > 0.12) {
      // Squat shimmy: X held while moving gently = a deep crouch, shuffling
      // along low, coiled to spring any way (lean with L1 and let go = a low
      // dive that way; let go without L1 = a hop carrying the shuffle)
      this.crouch = Math.min(1, this.crouch + this.realDt(dt) * CROUCH_RATE);
      this.chargedMoving = false; this.shimmied = true; // (really shuffled: a squat from standing still keeps the old lean dives)
      this.chargeStick = { x: 0, y: 0 };
      const sq = SHIMMY_SQUAT * Math.min(1, 0.4 + this.crouch);
      // (pushed at a set speed: the deep squat's short steps alone barely moved him)
      const sv = (this.keeperMode ? KEEPER_SHUFFLE_SPEED * (A.keeperAgility ?? 1) : SHIMMY_SPEED) * Math.min(1, moveStick / 0.75) / Math.max(moveStick, 1e-3);
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, faceTurn, sq, { x: s.lx * sv, z: s.ly * sv });
      turning = faceTurn;
    } else if (jumpHeld && !airborne && layer === 'walk' && moveStick < 0.12 && speedNow > CROUCH_STEP_SPEED && !(this.getUp > 0) && !this.down) {
      // Stopping with X held: keep taking little braking steps in the squat
      // until he's stopped. Before, the feet planted while the body slid on
      // ~0.5 m past them, so he sank onto his knees instead of into a squat,
      // then rocked back - and the jump came out smaller.
      // (whether it's a running jump is left as it was: let go of the stick a
      // moment before X and it's still the running jump you were charging)
      this.crouch = Math.min(1, this.crouch + this.realDt(dt) * CROUCH_RATE);
      if (!this.chargedMoving) this.chargeStick = { x: 0, y: 0 };
      const v = P.parts.pelvis.body.linvel(), vm = Math.hypot(v.x, v.z);
      const sq = SHIMMY_SQUAT * Math.min(1, 0.4 + this.crouch);
      this.movement.update(v.x / vm * 0.5, v.z / vm * 0.5, dt, Math.min(1, dt * 20), this.heading, 0, sq, { x: 0, z: 0 });
    } else if (jumpHeld && !airborne && !this.shimmy && ((layer === 'walk' && (moveStick > 0.2 || speedNow > 1)) || (layer === 'body' && this.glide))) {
      // Running jump: keep running while the jump charges, then take off
      // from the stride on release, with the whole run-up.
      // (also running on with L1: lean as you let go of X = a running diving leap)
      this.crouch = Math.min(1, this.crouch + this.realDt(dt) * CROUCH_RATE);
      this.chargedMoving = true;
      turning = layer === 'walk' ? faceTurn : 0;
      // crouched run, deeper the longer X is held
      if (layer === 'walk') this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning, this.crouch);
      else {
        const gl = this.glide, sp0 = Math.hypot(gl.vx, gl.vz), mag = Math.min(1, sp0 / A.jogSpeed);
        this.movement.update((gl.vx / sp0) * mag, (gl.vz / sp0) * mag, dt, Math.min(1, dt * 20), this.heading, 0, this.crouch, { x: gl.vx, z: gl.vz });
      }
    } else if (jumpHeld) {
      // Load up: crouch deeper (more power) the longer it's held.
      // A leg that's lifted when you start stays lifted (one-legged jump).
      if (this.crouch === 0) {
        const fy = (leg) => P.parts['foot' + leg].body.translation().y;
        // (only a leg you've put up on purpose - R1 / L1 held, or a trigger: in
        // MOVE a foot that happened to be mid-step stayed up and the jump came
        // off one leg, small and crooked. In MOVE both legs get ready - user)
        const meant = layer !== 'walk' || s.l2 > 0.1 || s.r2 > 0.1;
        this.liftedLeg = !meant ? null : fy('L') > 0.2 && fy('R') < 0.12 ? 'L' : fy('R') > 0.2 && fy('L') < 0.12 ? 'R' : null;
      }
      this.crouch = Math.min(1, this.crouch + this.realDt(dt) * CROUCH_RATE);
      this.chargedMoving = false;
      this.chargeStick = layer === 'body' ? { x: s.rx, y: s.ry } : { x: 0, y: 0 };
      const c = this.crouch;
      for (const leg of ['L', 'R']) {
        if (leg === this.liftedLeg) continue;
        const sign = leg === 'R' ? 1 : -1;
        const ln = legLean(leg); // holding R1 while charging = leaning crouch (sets up rotation)
        // (deeper the longer you hold - a full hold is a real coiled squat)
        p['hip' + leg].x = lerp(p['hip' + leg].x, STANCE.hipX + CROUCH_HIP * c + ln.hipX, t);
        const kw = this.keeperMode ? KEEPER_WIDE : 0;   // (a keeper's base is wider)
        p['hip' + leg].z = lerp(p['hip' + leg].z, sign * (STANCE.hipZ + kw) + ln.hipZ, t);
        p['knee' + leg] = lerp(p['knee' + leg], STANCE.knee - CROUCH_KNEE * c, t);
        p['ankle' + leg].x = lerp(p['ankle' + leg].x, STANCE.ankleX + CROUCH_ANKLE * c + ln.ankleX, t);
        p['ankle' + leg].z = lerp(p['ankle' + leg].z, -sign * (STANCE.hipZ + kw) + ln.ankleZ, t);
      }
    } else if (jumpReleased && this.crouch > JUMP_MIN_POWER && ((!airborne && (P.headHeight > JUMP_MIN_HEAD || !this.keeperMode)) || (!this.inJump && P.airTime < JUMP_GRACE && P.headHeight > 1.0) || (this.shimmied && layer === 'body' && P.airTime < SHIMMY_GRACE && P.headHeight > 0.8))) {
      // (out of the shimmy a full lean tips you so fast that the feet are off
      // the grass a moment before you let go: that still springs)
      const jp = this.crouch;
      this.jumpPower = jp;
      this.jumpTimer = JUMP_TIME;
      // Lean at take-off becomes rotation: lean back = backwards spin, etc.
      // Only a lean the whole body agrees on counts: the weight AND the torso
      // leaning the same way (a running stride moves the weight but not the torso).
      const wl = P.weightLean(this.heading), tl = P.torsoLean(this.heading);
      const agree = (a, b) => (Math.sign(a) === Math.sign(b) ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0);
      const lean = { back: agree(wl.back, tl.back), right: agree(wl.right, tl.right) };
      const spinFrom = (a) => clamp(Math.sign(a) * Math.max(0, Math.abs(a) - LEAN_DEADZONE) * TAKEOFF_SPIN * jp,
        -TAKEOFF_SPIN_MAX, TAKEOFF_SPIN_MAX);
      // (a running jump never spins you by itself - running form leans you,
      // and that shouldn't become a flip; rotate with L1 + left stick instead)
      const running = this.chargedMoving;
      this.lastTakeoff = { power: jp, leanBack: lean.back, leanRight: lean.right, running };
      this.takeoffSpin = running
        ? { pitch: 0, roll: 0, heading: this.heading }
        : { pitch: spinFrom(lean.back), roll: spinFrom(lean.right), heading: this.heading };
      // A jump from a lean is just a jump from a lean: the legs spring along
      // the line you're leaning on, so you head off that way - a little lean =
      // a jump that drifts (and can still be a backflip), a big lean = a dive.
      // It all comes from the real lean of your weight over your feet (L1
      // leans you from the ankles, X bends the knees), not from the stick.
      this.diveJump = null;
      this.airStickRef = null;
      this.takeoffDur = JUMP_TIME; this.takeoffT = 0; this.jumpCapVy = null;
      this.landSoft = 0; // (a jump straight off a landing is a jump: the soft landing clamped it to ~1/3 just after the push)
      { const cv = P.centreOfMass().vel; this.releaseVel = { x: cv.x, z: cv.z }; }
      // (the lean = halfway between where the weight is and how far the hips are
      // tipped: leaning back, the weight takes a second to get behind the heels
      // though the body is already tipped back - weight alone sent him forwards)
      const pl = P.torsoLean(this.heading, 'pelvis');
      let lb = (wl.back + pl.back) / 2, lr = (wl.right + pl.right) / 2;
      // Out of a squat shimmy the shuffle itself tips the weight (moving left
      // leans you left), which outweighed the L1 lean: a lean against the
      // shuffle cancelled out into a big straight-up jump, and letting go of X
      // without L1 dived the way you were shuffling. So here the dive comes from
      // the L1 lean alone (half lean = a higher diving jump, full = a low, flat
      // dive), and without L1 it's a plain hop carrying the shuffle.
      if (this.shimmied) {
        // (the stick, not how far the body has got: a spring has to be quick -
        // the lean takes ~0.4 s to build, and the dive spin tips you into it anyway)
        const cs0 = this.chargeStick ?? { x: 0, y: 0 };
        const bl = layer === 'body' ? { f: -cs0.y, r: cs0.x } : { f: 0, r: 0 }, L = Math.hypot(bl.f, bl.r);
        const m = L > 0.05 ? LEAN_DEADZONE + SHIMMY_DIVE_LEAN * Math.min(1, L) : 0;
        lb = L > 0.05 ? -bl.f / L * m : 0; lr = L > 0.05 ? bl.r / L * m : 0;
        this.takeoffSpin.pitch = 0; this.takeoffSpin.roll = 0; // (the shuffle's lean earns no spin)
      }
      const wlMag = Math.hypot(lb, lr) || 1e-6;
      const th = Math.max(0, wlMag - LEAN_DEADZONE);
      if (!running && th > 0.03) {
        const k = clamp((th - DIVE_FROM) / DIVE_FULL, 0, 1); // how much of a dive it is
        // (a dive is a spring out of the lean you're already falling into: even a
        // quick dab of X gives a proper dive - no time to crouch when the ball's there)
        this.jumpPower = Math.max(jp, lerp(jp, DIVE_MIN_POWER, k));
        const want = (JUMP_TOPUP[0] + JUMP_TOPUP[1] * this.jumpPower) * A.jumpPower;
        const sp = Math.min(LEAN_TRAVEL_MAX, want * Math.tan(th) * LEAN_TRAVEL);
        let ub = lb / wlMag, ur = lr / wlMag; // lean direction (heading frame)
        // (very directional: the way the lean stick points steers it - a diagonal
        // lean leaned more forward than sideways and dived ~20 deg off)
        const cs = layer === 'body' ? this.chargeStick : null, csm = cs ? Math.hypot(cs.x, cs.y) : 0;
        if (csm > 0.4) {
          const bx = lerp(ub, cs.y / csm, DIVE_STICK_DIR), by = lerp(ur, cs.x / csm, DIVE_STICK_DIR), bm = Math.hypot(bx, by) || 1;
          ub = bx / bm; ur = by / bm;
        }
        const h = this.heading, fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
        this.diveJump = {
          k, lift: 1 - (1 - DIVE_JUMP_LIFT) * k, reach: k, fwd: Math.abs(ub),
          push: { x: (-fx * ub + rx * ur) * sp, z: (-fz * ub + rz * ur) * sp },
        };
        // (a dive out of the shimmy goes where you lean, not where you were
        // shuffling: most of the shuffle's speed is spent planting to spring)
        // (and flatter: a low spring along the grass, the goalkeeper's dive)
        if (this.shimmied && this.releaseVel) {
          const f = 1 - SHIMMY_DIVE_STOP * k; this.releaseVel.x *= f; this.releaseVel.z *= f;
          this.diveJump.shimmy = true; this.diveJump.lift = 1 - (1 - SHIMMY_DIVE_LIFT) * k;
        }
        // rotation: a small lean earns a flip's spin as always; a dive instead
        // turns gently into the dive (you choose more in the air)
        const ds = DIVE_JUMP_SPIN * (0.6 + 0.4 * jp);
        this.takeoffSpin.pitch = lerp(this.takeoffSpin.pitch, ds * ub, k);
        this.takeoffSpin.roll = lerp(this.takeoffSpin.roll, ds * ur, k);
      }
      // Leaning leap (user: "run, then run and lean, then jump to project yourself
      // forwards at the ball" - how real diving headers go): running with L1 and
      // the stick leaning forward, X springs you off the stride foot along the run,
      // flatter and further than a running jump, tipping forward into the header.
      // Even a quick dab of X does it (no time to crouch). The stick you keep
      // holding is the neutral point in the air (hold = keep this rotation).
      let leap = 0;
      if (running && layer === 'body') {
        const f = -s.ry; // (forward lean; the thumb left forward from running is already zeroed until re-armed)
        leap = clamp((f - RUN_LEAP_FROM) / RUN_LEAP_FULL, 0, 1);
      }
      if (leap > 0) {
        this.jumpPower = Math.max(jp, lerp(jp, RUN_LEAP_MIN_POWER, leap));
        const h = this.heading, fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
        const cv = P.centreOfMass().vel, sp0 = Math.hypot(cv.x, cv.z);
        const add = Math.max(0, Math.min(RUN_LEAP_PUSH * leap, RUN_LEAP_MAX - sp0));
        const side = clamp(s.rx, -1, 1) * RUN_LEAP_STEER;
        this.diveJump = { k: leap, lift: 1 - (1 - RUN_LEAP_LIFT) * leap, reach: leap, fwd: 1,
          push: { x: (fx + rx * side) * add, z: (fz + rz * side) * add } };
        this.takeoffSpin.pitch = -RUN_LEAP_SPIN * leap; // (- = tipping forward)
        this.airStickRef = { x: 0, y: curveStick(0, s.ry).y };
      }
      // In the air the lean you jumped with is the neutral point: holding it
      // keeps the angle you took off with, easing the stick back towards the
      // middle turns you back upright, pushing further (+ tuck) flips you.
      // (the stick as it was while X was held - a push made just as you let go
      // is already you steering in the air)
      // ...and only as much of that push as the body has really leaned: L1
      // pressed a split second before letting go of X (body not leaned yet) used
      // to make the full stick "hold this angle" (no rotation), while pressing
      // it just after made the same stick "rotate hard" - now both are a nearly
      // straight jump and the stick you keep holding rotates you the same way.
      if (layer === 'body' && !running) {
        const cs = curveStick((this.chargeStick ?? { x: 0, y: 0 }).x, (this.chargeStick ?? { x: 0, y: 0 }).y); // (lean units, like the air stick below)
        const upTo = (stick, leanAmt) => (Math.sign(stick) === Math.sign(leanAmt) ? Math.sign(stick) * Math.min(Math.abs(stick), Math.abs(leanAmt)) : 0);
        this.airStickRef = { x: upTo(cs.x, lr / BODY_LEAN_SIDE), y: upTo(cs.y, lb / BODY_LEAN_ANKLE) };
      }
      this.inJump = true;
      this.inJumpTime = 0;
      this.leftGround = false;
      // running jump if you were moving while it charged (whichever button you let go first)
      this.runningJump = this.chargedMoving;
      this.chargedMoving = false;
      // the leg that's further forward in the stride becomes the driving knee
      this.driveLeg = p.hipL.x > p.hipR.x ? 'L' : 'R';
      let lift;
      if (this.runningJump) {
        // the faster you're running, the bigger the jump (height and length)
        const v = P.parts.pelvis.body.linvel();
        lift = Math.min(RUN_LIFT_MAX, lerp(JUMP_SPEED_RUN[0], JUMP_SPEED_RUN[1], this.jumpPower) + RUN_SPEED_TO_LIFT * Math.hypot(v.x, v.z)) * A.runningJumpPower;
      } else {
        lift = lerp(JUMP_SPEED[0], JUMP_SPEED[1], this.jumpPower) * A.jumpPower;
      }
      P.launch(lift * Math.max(0.4, assistLevel) * (this.diveJump?.lift ?? 1)); // (rotation eases in over the take-off)
      this.crouch = 0;
    } else if (this.runOut > 0 && (layer !== 'walk' || moveStick < 0.12) && !airborne) {
      // after landing a running jump: a few automatic steps, slowing down
      this.runOut -= dt;
      this.crouch = 0;
      // keep stepping in the direction of travel with a stick amount that
      // shrinks to zero, so the body eases to a stop (never speeds up)
      const v = P.parts.pelvis.body.linvel();
      const sp = Math.hypot(v.x, v.z);
      const mag = sp > 0.2 ? Math.min(1, sp / 3) * Math.min(1, this.runOut / RUN_OUT_TIME) * 0.8 : 0;
      this.movement.update(sp > 0.2 ? (v.x / sp) * mag : 0, sp > 0.2 ? (v.z / sp) * mag : 0, dt, Math.min(1, dt * 20), this.heading, 0);
    } else if (layer === 'walk' && airborne && this.airMoved && !(s.l2 > 0.1) && !(s.r2 > 0.1) && !this.snap?.L && !this.snap?.R) {
      // After moving in the air: no automatic landing pose - the legs just
      // drift to hanging loosely from the hips, so rotated back you land on
      // your back and upright you land on your feet: physics decides
      this.crouch = 0;
      this.movement.idle(dt);
      const k = Math.min(1, dt * AIR_HANG_RATE);
      for (const leg of ['L', 'R']) {
        const sign = leg === 'R' ? 1 : -1, hip = p['hip' + leg], ank = p['ankle' + leg];
        hip.x += (AIR_HANG_HIP - hip.x) * k; hip.y += (0 - hip.y) * k; hip.z += (sign * STANCE.hipZ * 0.5 - hip.z) * k;
        p['knee' + leg] += (AIR_HANG_KNEE - p['knee' + leg]) * k;
        ank.x += (0 - ank.x) * k; ank.y += (0 - ank.y) * k; ank.z += (0 - ank.z) * k;
      }
    } else if (layer === 'walk' && (airborne || this.standing)) {
      // MOVE mode standing still, or in the air: normal stance - in the air
      // that brings the feet under you ready to land (no running in mid-air).
      // L2 / R2 still cock and fire a kick (ground kick from the stance).
      this.crouch = 0;
      this.movement.idle(dt);
      this.manualLeg('L', 0, 0, s.l2, t, RUN_KICK_SWING);
      this.manualLeg('R', 0, 0, s.r2, t, RUN_KICK_SWING);
    } else if (layer === 'walk' && !airborne && moveStick < 0.12 && (s.l2 > 0.3) !== (s.r2 > 0.3)) {
      // Turning with a leg cocked (one trigger held): keep it cocked and hop
      // round on the standing foot, like a ballerina
      this.crouch = 0;
      this.movement.idle(dt);
      this.manualLeg('L', 0, 0, s.l2, t, RUN_KICK_SWING);
      this.manualLeg('R', 0, 0, s.r2, t, RUN_KICK_SWING);
      this.pivotTimer = (this.pivotTimer ?? 0) - dt;
      if (this.pivotTimer <= 0 && P.groundedFeet().length > 0) {
        P.launch(PIVOT_HOP);
        this.pivotTimer = PIVOT_HOP_EVERY;
      }
      turning = faceTurn * (PIVOT_RATE / TURN_RATE);
    } else if (layer === 'walk') {
      this.crouch = 0;
      turning = faceTurn;
      this.movement.update(s.lx, s.ly, dt, Math.min(1, dt * 20), this.heading, turning);
      // Running kick: L2 / R2 take that leg out of the stride and cock it back
      // (longer hold = further + harder); letting go swings it through.
      this.moveKick('L', s.l2, t, speedNow < 1.5);
      this.moveKick('R', s.r2, t, speedNow < 1.5);
    } else if (layer === 'body' && this.legRaised && Math.abs(s.rx) > 0.35 && !airborne && !this.glide) {
      // Ballerina spin: a leg held up, hop round on the standing foot
      this.crouch = 0;
      this.movement.idle(dt);
      this.holdLegs(s, t, legLean);
      this.pivotTimer = (this.pivotTimer ?? 0) - dt;
      if (this.pivotTimer <= 0 && P.groundedFeet().length > 0) {
        P.launch(PIVOT_HOP);
        this.pivotTimer = PIVOT_HOP_EVERY;
      }
      this.heading -= s.rx * PIVOT_RATE * A.agility * dt;
    } else if (layer === 'body' && this.glide && !airborne) {
      // L1 pressed while running: you keep running at the same speed (L1
      // never slows you) - the stick only leans you, and a big lean tips you over
      this.crouch = 0;
      const gl = this.glide;
      const sp0 = Math.hypot(gl.vx, gl.vz);
      const mag = Math.min(1, sp0 / A.jogSpeed);
      this.movement.update((gl.vx / sp0) * mag, (gl.vz / sp0) * mag, dt, Math.min(1, dt * 20), this.heading, 0, 0, { x: gl.vx, z: gl.vz });
      // a gentle lean: ankles roll a little with it (on top of the stride)
      for (const leg of ['L', 'R']) {
        p['ankle' + leg].x += 0.15 * leanF;
        p['ankle' + leg].z += 0.15 * leanR;
      }
      this.moveKick('L', s.l2, t);
      this.moveKick('R', s.r2, t);
    } else if (layer === 'legs' && this.glide && !airborne) {
      // R1 while running: the run-up fades out over a few strides. A leg you
      // aren't using keeps running; a leg you move (stick / trigger) is yours.
      this.crouch = 0;
      const g = this.glide, f = Math.exp(-g.t / GLIDE_TIME);
      const sp0 = Math.hypot(g.vx, g.vz);
      const mag = Math.min(1, (sp0 * f) / A.jogSpeed);
      // (kicking - trigger squeezed or a strike under way: plant and strike, the
      // run stops pushing; pushing the hips on past the planted foot tipped him
      // over forwards. The body's momentum still carries him.)
      const kickingNow = s.l2 > 0.1 || s.r2 > 0.1 || ['L', 'R'].some((l) => this.snap?.[l]?.time > 0);
      const inUse = (x, y, trig, leg) => Math.hypot(x, y) > 0.2 || trig > 0.1 || (this.snap?.[leg]?.time > 0);
      const useL = inUse(s.lx, s.ly, s.l2, 'L'), useR = inUse(s.rx, s.ry, s.r2, 'R');
      // (the stride rewrites both legs every step: a leg you're using keeps
      // its own targets, else it only got part-way to the stick each step and
      // wobbled between the stride and the stick - "can't get the leg forward")
      const keep = {};
      for (const [leg, use] of [['L', useL], ['R', useR]]) {
        if (use && this.manualKeptPrev?.[leg]) keep[leg] = this.manualKeptPrev[leg];
      }
      if (!kickingNow && !this.supportLeg) this.movement.update((g.vx / sp0) * mag, (g.vz / sp0) * mag, dt, Math.min(1, dt * 20), this.heading, 0);
      for (const [leg, k] of Object.entries(keep)) {
        p['hip' + leg] = { ...k.hip }; p['knee' + leg] = k.knee; p['ankle' + leg] = { ...k.ankle };
      }
      if (useL) this.manualLeg('L', -s.lx, s.ly, s.l2, t);
      if (useR) this.manualLeg('R', s.rx, s.ry, s.r2, t);
      this.manualKept = {};
      for (const [leg, use] of [['L', useL], ['R', useR]]) {
        if (use) this.manualKept[leg] = { hip: { ...p['hip' + leg] }, knee: p['knee' + leg], ankle: { ...p['ankle' + leg] } };
      }
    } else {
      this.crouch = 0;
      this.movement.idle(dt);
      if (layer === 'legs') {
        this.manualLeg('L', -s.lx, s.ly, s.l2, t);
        this.manualLeg('R', s.rx, s.ry, s.r2, t);
      } else if (layer === 'body') {
        this.holdLegs(s, t, legLean);
      }
    }
    // Kicking in the air (scissor / bicycle): the other leg swings back the
    // opposite way as the kicking leg comes through - unless you're moving it
    if (airborne) {
      for (const [kl, ol] of [['L', 'R'], ['R', 'L']]) {
        const sn = this.snap?.[kl];
        if (!(sn?.time > 0)) continue;
        const otherStick = ol === 'L' ? Math.hypot(s.lx, s.ly) : Math.hypot(s.rx, s.ry);
        const otherTrig = ol === 'L' ? s.l2 : s.r2;
        if (this.snap?.[ol]?.time > 0 || otherTrig > 0.1 || (layer === 'legs' && otherStick > 0.2)) continue;
        const tt = Math.min(1, dt * 15);
        p['hip' + ol].x = lerp(p['hip' + ol].x, STANCE.hipX - SCISSOR_BACK * sn.power, tt);
        p['knee' + ol] = lerp(p['knee' + ol], -0.3, tt);
      }
    }
    if (this.supportLeg && this.supportSoft) {
      const leg = this.supportLeg;
      p['knee' + leg] = lerp(p['knee' + leg], STANCE.knee, t);
      P.jointBoost['knee' + leg] = STAND_KICK_KNEE_BOOST;
    } else if (this.supportLeg && !(this.snap?.[this.supportLeg]?.time > 0)) {
      const leg = this.supportLeg, sign = leg === 'R' ? 1 : -1;
      p['knee' + leg] = lerp(p['knee' + leg], SUPPORT_KNEE, t);
      p['hip' + leg].x = lerp(p['hip' + leg].x, 0.15, t);  // standing tall over it
      p['hip' + leg].z = lerp(p['hip' + leg].z, sign * 0.1, t);
      p['ankle' + leg].x = lerp(p['ankle' + leg].x, 0.2, t);
      P.jointBoost['knee' + leg] = SUPPORT_KNEE_BOOST;
    }
    if (!airborne) {
      if (layer === 'walk' && this.faceTarget != null) {
        // turn towards the pointed direction without overshooting it
        const err = Math.atan2(Math.sin(this.faceTarget - this.heading), Math.cos(this.faceTarget - this.heading));
        this.heading += Math.sign(err) * Math.min(Math.abs(err), Math.abs(turning) * TURN_RATE * A.agility * dt);
      } else {
        this.heading -= turning * TURN_RATE * A.agility * dt; // stick right = turn right
      }
    }

    // Crocodile dive charging: knees bend under you whatever else the legs were doing
    if (this.fallSpring) {
      const c = this.fallSpring.c, k = Math.min(1, dt * 14);
      this.crouch = 0; // (not a normal jump: this one springs along the fall)
      for (const leg of ['L', 'R']) {
        p['hip' + leg].x = lerp(p['hip' + leg].x, 0.2 + FALL_SPRING_HIP * c, k);
        p['knee' + leg] = lerp(p['knee' + leg], -0.3 - FALL_SPRING_KNEE * c, k);
        p['ankle' + leg].x = lerp(p['ankle' + leg].x, FALL_SPRING_ANKLE * c, k);
      }
    }

    // Running momentum carrying on into LEGS / BODY mode, fading out
    if (this.glide && layer === 'body') {
      // (BODY: no fading - the run goes on at full speed while L1 is held; it
      // only stops if you leave the ground or something stops you)
      if (airborne || speedNow < 0.6) this.glide = null;
    } else if (this.glide) {
      this.glide.t += dt;
      const f = Math.exp(-this.glide.t / GLIDE_TIME);
      if (f < 0.1) this.glide = null;
      // (LEGS mode carries the glide through the stride instead - see above)
      else if (layer !== 'legs') this.movement.pushTowards(this.glide.vx * f, this.glide.vz * f, dt);
    }

    // ---------- air control (BODY layer, in the air) ----------
    // Only with L1 held. The (controller) left stick sets HOW FAST you rotate:
    // a little push = slow lean into a diving header, let go and you stay at
    // that angle; full push held all the way (+ tuck on L2/R2) = a flip.
    // Up = forwards, down = backwards, sideways = roll. On top of any rotation
    // earned at take-off. Torso moves (right stick) don't tip the whole body.
    // (starts the moment the feet leave the ground, once the take-off spin is set)
    const inAir = airborne || (this.inJump && !this.takeoffSpin && !P.touchingGround());
    this.airTuck = 0;
    if (inAir && (this.hands || this.ks?.fly > 0)) {
      // In goal with the hands in use (R1): nothing steers the spin - a dive keeps
      // flying and turning as it was (user: "if you're diving and then switch to
      // arms you're still diving"). Back on L1 it carries on from the spin you have.
      this.airSpin = null;
      // (but a plain jump in goal - no L1 spring - doesn't tumble: a lean from the shuffle sent
      // him over in the air, 2 falls in 12 runs of shuffling and jumping without L1)
      if (this.keeperMode && !(this.ks?.fly > 0)) P.steerSpin({ pitch: 0, roll: 0 }, this.heading, Math.min(1, KEEPER_HOP_STEADY * dt));
    } else if (inAir) {
      if (!this.airSpin || layer !== 'body') this.airSpin = P.getSpin(this.heading); // base rotation
      if (layer === 'body') {
        // Tuck: like a real flip, curl up - right stick forward (chin in,
        // chest down, knees up) spins you faster whichever way you're
        // flipping (left stick forward = front flip, back = backflip).
        // Right stick back opens the body out and slows the spin (a flip
        // laid out like that usually doesn't come round).
        const flipping = Math.min(1, Math.hypot(s.rx, s.ry) * 2);
        this.airTuck = Math.max(0, -s.ly) * flipping;
        const tuck = Math.max(0.2, 1 + AIR_TUCK_BOOST * this.airTuck - AIR_OPEN_SLOW * Math.max(0, s.ly) * flipping);
        // (after a BODY jump the lean you jumped with is the neutral point:
        // holding it keeps your take-off rotation, easing back rights you)
        const ref = this.airStickRef ?? { x: 0, y: 0 };
        const cs = curveStick(s.rx, s.ry); // (gentle for small pushes, like the ground lean)
        const da = { x: cs.x - ref.x, y: cs.y - ref.y };
        // (user: "a front or backflip should only really be possible from a really good
        // jump with the right form"): the spin cap grows with the jump's power
        const flipMax = AIR_FLIP_MAX * (FLIP_POWER_MIN + (1 - FLIP_POWER_MIN) * clamp(this.jumpPower ?? 1, 0, 1) ** 2);
        const target = {
          pitch: clamp(this.airSpin.pitch + da.y * AIR_FLIP_RATE * A.airControl * tuck, -flipMax, flipMax),
          roll: clamp(this.airSpin.roll + da.x * AIR_ROLL_RATE * A.airControl * tuck, -flipMax, flipMax),
        };
        // (it answers the stick in near-real time: at 50% game speed it took twice
        // as long to pick up a new push - user: "lag in the air when flipping and
        // quickly pressing lots of buttons". The rates themselves are unchanged.)
        P.steerSpin(target, this.heading, Math.min(1, AIR_HOLD * dt / Math.sqrt(Math.max(0.3, this.timeScale ?? 1))));
        this.airBodyUsed = true;
      } else if (layer === 'walk' && this.inJump && !this.airMoved) {
        // (not after moving in the air: the rotation you built keeps going)
        // No L1 = no rotation: a plain (running) jump just keeps you upright,
        // easing any lean from the run-up out so you land on your feet.
        const lean = P.torsoLean(this.heading);
        P.steerSpin({ pitch: -AIR_UPRIGHT * lean.back, roll: -AIR_UPRIGHT * lean.right }, this.heading, Math.min(1, AIR_HOLD * dt));
      } else if (this.airBodyUsed) {
        // L1 let go in the air (user: "if you let go of L1 his momentum should slow
        // and you're not actively leaning any more - steadier when you're trying to
        // kick it, overheads easier"): the tumble you built eases off (not a dead
        // stop) - you stay at roughly the angle you were at
        // (measured as the whole body's mass-weighted spin: steering by the pelvis's
        // spin fought the R1 legs, which swing the pelvis about, and spun him faster)
        const k = Math.min(1, AIR_LETGO_SLOW * dt / Math.sqrt(Math.max(0.3, this.timeScale ?? 1)));
        let mx = 0, mz = 0, m = 0;
        for (const part of Object.values(P.parts)) { const w = part.body.angvel(), pm = part.body.mass(); mx += w.x * pm; mz += w.z * pm; m += pm; }
        if (m > 0) P.addSpin(new THREE.Vector3(-k * mx / m, 0, -k * mz / m));
        // (an air kick holds the trunk at the spin it had when let go - ease that too)
        for (const leg of ['L', 'R']) {
          const tr = this.snap?.[leg]?.trunk;
          if (tr) for (const w of Object.values(tr)) { w.x *= 1 - k; w.z *= 1 - k; }
        }
      } else if (layer === 'legs' && this.inJump && !this.airMoved) {
        // R1 in the air: the take-off's small forward spin used to keep going
        // and an R1 jumping volley (even R1 held with no stick) tipped onto
        // his face (8/9 fell). Forward spin is stopped; tipping back (scissor
        // shapes) is left alone - that's yours to land.
        const sp = P.getSpin(this.heading);
        if (sp.pitch < 0) P.steerSpin({ ...sp, pitch: 0 }, this.heading, Math.min(1, AIR_HOLD * dt));
      }
    } else {
      this.airSpin = null;
    }
    // Twist (vertical axis): never spins unless asked - held from the moment of
    // take-off (the one-footed push would otherwise kick a spin in). In MOVE the
    // right stick turns you round in the air; every other mode holds it still.
    if (inAir || this.jumpTimer > 0) {
      const twistTarget = layer === 'walk' && inAir ? -s.rx * AIR_TWIST_RATE * A.airControl : 0;
      // remember deliberate turning / rotating, so the facing is re-read on landing
      if (inAir && ((layer === 'walk' && Math.abs(s.rx) > 0.3) || layer === 'body')) this.airTurned = true;
      P.steerSpin({ ...P.getSpin(this.heading), yaw: twistTarget }, this.heading, Math.min(1, AIR_HOLD * dt));
    }

    // ---------- easy-mode kick direction (MOVE) ----------
    // When a MOVE swing kick meets the ball, the ball's direction is bent most
    // of the way towards where you're aiming (the facing, or the right-stick
    // direction while moving) - running kicks are too messy to aim by foot alone.
    // Its speed is untouched, so power still comes from the strike itself.
    if (this.ball) {
      const bv = this.ball.vel, bsp = Math.hypot(bv.x, bv.z);
      const jump = bsp - (this.prevBallSpeed ?? 0);
      this.prevBallSpeed = bsp;
      for (const leg of ['L', 'R']) {
        const sn = this.snap?.[leg];
        // (first touch, then for the next ~0.1 s while the foot is still on it)
        if (!(sn?.time > 0) || !sn.swing) continue;
        if (sn.redirected ? (sn.elapsed - sn.redirected > 0.1 || bsp < 2) : jump < 2) continue;
        const f = P.parts['foot' + leg].body.translation(), b = this.ball.pos;
        if (Math.hypot(f.x - b.x, f.y - b.y, f.z - b.z) > 0.45) continue;
        sn.redirected ||= sn.elapsed || 1e-3;
        const want = this.heading + -(this.kickDirA ?? 0); // heading + = turned left; kickDirA + = right
        const wx = -Math.sin(want), wz = -Math.cos(want);
        const cur = Math.atan2(bv.x, bv.z), tgt = Math.atan2(wx, wz);
        let d = Math.atan2(Math.sin(tgt - cur), Math.cos(tgt - cur));
        const ang = cur + d * KICK_DIR_ASSIST;
        this.ball.body.setLinvel({ x: Math.sin(ang) * bsp, y: bv.y, z: Math.cos(ang) * bsp }, true);
      }
    }

    // ---------- automatic counterbalance (torso + arms) ----------
    // Only for manual leg moves (kicks, volleys); walking and jumping have
    // their own body shape.
    const runningOn = layer === 'body' && this.glide && !airborne; // L1 held while running
    const manual = layer !== 'walk' && !runningOn && !jumpHeld && this.jumpTimer <= 0 ? 1 : 0;
    const swingL = manual * Math.max(0, p.hipL.x - STANCE.hipX);
    const swingR = manual * Math.max(0, p.hipR.x - STANCE.hipX);
    const abdL = manual * Math.max(0, -p.hipL.z - STANCE.hipZ); // how far each leg is opened outwards
    const abdR = manual * Math.max(0, p.hipR.z - STANCE.hipZ);
    // leg taken far behind (scorpion / heel kick): torso tips forward to balance it
    const backL = manual * Math.max(0, STANCE.hipX - 0.2 - p.hipL.x);
    const backR = manual * Math.max(0, STANCE.hipX - 0.2 - p.hipR.x);
    if (layer === 'walk') { p.hipL.y = lerp(p.hipL.y, 0, t); p.hipR.y = lerp(p.hipR.y, 0, t); }

    // Torso: automatic lean forward over a kick / away from a sideways leg,
    // plus, in the BODY layer, the player's upper-body lean (left stick) and
    // the spine's share of the whole-body lean (right stick)
    let leanX = 0, leanZ = 0, headX = 0, headZ = 0;
    if (layer === 'body') {
      // The header stick moves the chest at a steady pace rather than
      // instantly (it felt far quicker than the whole-body lean); a quick
      // flick still snaps it through (see the header snap below)
      const hs = this.headerStick ??= { x: 0, y: 0 };
      // (only partly real-time: in slow motion it was still lightning fast next to the ball)
      // (falling into the ball from a lean / dive: the chest and head answer
      // quicker - a whole fall lasts ~0.4 s, a falling diving header is a flick)
      const maxStep = HEADER_STICK_RATE * (this.headerSnap > 0 ? HEADER_SNAP_RATE : 1) * (this.fallingNow ? FALL_HEADER_RATE : 1) * dt / Math.sqrt(Math.max(0.3, this.timeScale ?? 1));
      hs.x += clamp(s.lx - hs.x, -maxStep, maxStep);
      hs.y += clamp(s.ly - hs.y, -maxStep, maxStep);
      const hx = hs.x, hy = hs.y;
      const upper = (hy > 0 ? hy * LEAN_BACK : hy * LEAN_FWD) * A.flexibility; // stick up = lean forward
      // (in the air the right stick rotates the whole body instead - see airControl)
      // (in goal no spine bend in the lean - a keeper leans as one piece from the
      // ankles, user: "the upper body never needs to lean separately")
      const spineLean = this.keeperMode ? 0 : BODY_LEAN_SPINE;
      leanX = upper + (airborne ? 0 : runningOn ? -RUN_LEAN_SPINE * clamp(leanF / fallStick, -1, 1) : -spineLean * leanF * poseK);
      leanZ = -hx * LEAN_SIDE - (airborne ? 0 : runningOn ? RUN_LEAN_SPINE * clamp(leanR / fallStick, -1, 1) : spineLean * leanR * poseK); // stick right = lean right
      // Header / chest control (controller right stick): the neck nods with the torso
      headX = (hy > 0 ? hy * NECK_BACK : hy * NECK_FWD);
      headZ = -hx * NECK_SIDE;
      // Wind-up power: flicking the stick quickly (back then forward, or side
      // to side) briefly strengthens the neck and core for a harder header
      const prev = this.prevHeaderStick ?? { x: 0, y: 0 };
      const flick = Math.hypot(s.lx - prev.x, s.ly - prev.y) / dt;
      if (flick > HEADER_FLICK_SPEED) this.headerSnap = HEADER_SNAP_TIME;
      this.prevHeaderStick = { x: s.lx, y: s.ly };
    }
    // Arms: swing opposite to the kicking leg and spread out for balance
    let spread = 0.35 + 0.9 * Math.max(abdL, abdR) + 0.3 * Math.max(swingL, swingR) + (airborne ? 0.5 : 0);
    let armL = 0.7 * swingR - 0.3 * swingL, armR = 0.7 * swingL - 0.3 * swingR, elbow = 0.4, runLean = 0;
    // Running form: arms pump opposite to the legs, elbows bend, body leans into it
    if ((layer === 'walk' || this.runOut > 0 || runningOn) && !airborne && this.jumpTimer <= 0) {
      const f = this.movement.upperBodyForm();
      // (cancel the standing stance's forward lean while moving - runners are fairly upright)
      armL = f.shoulderL; armR = f.shoulderR; elbow = f.elbow;
      runLean = f.lean - STANCE.spineX * Math.min(1, this.movement.amp);
      spread = 0.2;
    }
    // Running jump: both arms throw up and forward to help the take-off
    if (this.runningJump && this.inJump && (this.jumpTimer > 0 || airborne)) {
      armL = armR = RUN_JUMP_ARMS; elbow = 0.5; spread = 0.3; runLean = -0.1;
    }
    // Diving jump: arms reach out the way you're diving (ahead for a diving
    // header, up past the head for a sideways dive)
    if (this.diveJump?.k > 0.3 && this.inJump && !(layer === 'body' && Math.hypot(s.lx, s.ly) > 0.3)) {
      const dj = this.diveJump, k = clamp((dj.k - 0.3) / 0.5, 0, 1);
      armL = lerp(armL, lerp(2.8, DIVE_ARMS, dj.fwd), k); armR = lerp(armR, lerp(2.8, DIVE_ARMS, dj.fwd), k);
      spread = lerp(spread, 0.3 + 0.5 * (1 - dj.fwd), k); elbow = lerp(elbow, 0.2, k); runLean = 0;
    }

    if (this.down) { leanX = leanZ = headX = headZ = runLean = 0; armL = armR = 0; spread = 0.4; elbow = 0.4; }
    if (this.getUp > 0) {
      // the arms do the work of getting up: press-up from the front, hands
      // behind you from the back, then forward for balance as you rise
      const k = 1 - this.getUp / this.getUpDur();
      leanX = leanZ = headX = headZ = runLean = 0;
      if (k < 0.3) {
        const push = k / 0.3; // elbows straighten as you push
        if (this.getUpFace === 'up') { armL = armR = -0.8; spread = 0.35; elbow = lerp(1.0, 0.1, push); leanX = -0.3; }
        else { armL = armR = 1.3; spread = 0.3; elbow = lerp(1.5, 0.1, push); }
      } else if (k < 0.7) { armL = armR = 0.9; spread = 0.35; elbow = 0.5; leanX = -0.3; }
      else { armL = armR = 0.2; spread = 0.3; elbow = 0.4; }
    }
    if (this.slide) { leanX = SLIDE_LEAN_BACK; runLean = 0; }
    // (diving: the header stick is still yours - flick the head at the ball as you go)
    if (this.dive && !this.dive.side) { leanX = (this.dive.sprung || this.dive.landed ? -0.3 : PLANK_CHEST) + leanX * 0.9; runLean = 0; armL = armR = DIVE_ARMS; spread = 0.45; elbow = 0.3; }
    if (this.dive?.side) { leanX = 0; leanZ = -SIDE_FALL_LEAN * this.dive.side; runLean = 0; armL = armR = 0.6; spread = 1.2; elbow = 0.3; }
    p.spine.x = lerp(p.spine.x, STANCE.spineX - 0.2 * (swingL + swingR) - 0.35 * (backL + backR) + leanX + runLean, t);
    p.spine.z = lerp(p.spine.z, 0.3 * (abdR - abdL) + leanZ, t);
    p.spine.y = lerp(p.spine.y, 0, t);
    p.neck.x = lerp(p.neck.x, headX, t);
    p.neck.z = lerp(p.neck.z, headZ, t);
    // header snap: stronger neck + core for a moment
    this.headerSnap = Math.max(0, (this.headerSnap ?? 0) - dt);
    const fallB = this.fallingNow ? FALL_HEADER_BOOST : 1;
    P.jointBoost.neck = Math.max(fallB, this.headerSnap > 0 ? HEADER_SNAP_BOOST * A.strength.neck : 1);
    P.jointBoost.spine = Math.max(fallB, this.headerSnap > 0 ? HEADER_SNAP_BOOST * A.strength.core : 1);
    if (layer !== 'body') { this.prevHeaderStick = null; this.headerStick = null; }

    p.shoulderL.x = lerp(p.shoulderL.x, armL, t);
    p.shoulderR.x = lerp(p.shoulderR.x, armR, t);
    p.shoulderL.z = lerp(p.shoulderL.z, -spread, t);
    p.shoulderR.z = lerp(p.shoulderR.z, spread, t);
    p.elbowL = lerp(p.elbowL, elbow, t);
    p.elbowR = lerp(p.elbowR, elbow, t);
    // (keeper sandbox: hands, gloves, punches, leg blocks, the star)
    if (this.keeperMode) keeperLimbs(this, p, t, dt, { airborne, busy: this.down || this.getUp > 0 || this.dive || this.slide || this.inJump });
    // (user: "L1 and down diagonally right should bend his knees… but also lean his upper
    // body right down to the right so he's ready to make a quick low save"): a low
    // sideways lean bends the chest down that side and takes the gloves down there
    const kl = this.keeperMode && this.keeperCoiling ? this.keeperLeanNow : null;
    if (kl && !this.hands) {
      const sg = Math.sign(kl.bx) || 1, k = keeperBendK(kl);
      if (k > 0.01) {
        const kt = Math.min(1, t * KL_BEND_QUICK);
        p.spine.z = lerp(p.spine.z, -sg * KL_BEND.side * k, kt);
        p.spine.x = lerp(p.spine.x, STANCE.spineX + KL_BEND.fwd * k, kt);
        for (const [leg, ls] of [['L', -1], ['R', 1]]) {
          const near = ls === sg, sh = p['shoulder' + leg];
          sh.x = lerp(sh.x, KL_BEND.armFwd, k * kt);
          sh.z = lerp(sh.z, sg * (near ? KL_BEND.armOut : KL_BEND.armAcross), k * kt);
          p['elbow' + leg] = lerp(p['elbow' + leg], KL_BEND.elbow, k * kt);
        }
      }
    }
    if (this.keeperMode && this.ks?.fly > 0 && !this.ks.push) {   // (user: the top leg stuck right up) legs together along the body
      for (const leg of ['L', 'R']) { const sg = leg === 'R' ? 1 : -1; p['hip' + leg].z = lerp(p['hip' + leg].z, sg * STANCE.hipZ * (1 - KD_LEGS.together), t); }
    }
    if (this.keeperMode && this.ks?.fly > 0 && this.ks.low > 0) {
      const k = this.ks.low;
      for (const leg of ['L', 'R']) { p['hip' + leg].x = lerp(p['hip' + leg].x, STANCE.hipX + KD_LEGS.hip, k); p['knee' + leg] = lerp(p['knee' + leg], -KD_LEGS.knee, k); }
    }

    // ---------- balance assist ----------
    // The assist only ever helps you stay up; it never follows the sticks.
    // (The pelvis tilts away from a sideways leg lift so side volleys aren't fought.)
    const pelvisTilt = { x: 0, z: 0.3 * (abdR - abdL) + (this.kickSwivel && !airborne ? this.kickSwivel.lean : 0) };
    // (a whole-body lean: the hips tip with the legs, like a column from the ankles)
    if (layer === 'body' && !this.glide && !airborne) {
      pelvisTilt.x -= BODY_LEAN_ANKLE * this.bodyLean.f;
      pelvisTilt.z -= BODY_LEAN_SIDE * this.bodyLean.r;
    }
    // Slide tackle: the body is thrown back (hips + torso tip back) so the legs
    // shoot out in front and the centre of mass carries on along the grass.
    // Without this the legs swinging forward pitch the trunk forward (faceplant).
    if (this.slide) pelvisTilt.x = SLIDE_PELVIS_BACK;
    const torsoTilt = { x: pelvisTilt.x + p.spine.x, z: pelvisTilt.z + p.spine.z };
    // While charging a jump with a whole-body lean, let the weight actually move
    // off the feet: that real lean is what becomes rotation at take-off.
    // (and that real lean sets where the jump goes - see the take-off)
    // (a full lean held too long still goes over, crouching or not)
    const leaningJump = layer === 'body' && jumpHeld && Math.hypot(leanF, leanR) > 0.2;
    // A deliberate whole-body lean makes the assist step aside in proportion, so
    // a full lean really takes you past your balance point (gravity does the rest).
    const leanMag = Math.min(1, Math.hypot(leanF, leanR));
    // The balance help is for small wobbles, not for rescuing big tilts: past
    // TILT_HELP_FROM it fades away, so a body that's really going over goes over
    // (and △ gets you up). Also loose for a moment after an off-balance landing.
    this.landLoose = Math.max(0, (this.landLoose ?? 0) - dt);
    // (charging the next jump in MOVE after a plain jump: the help comes back -
    // loose, the crouched run straight off a running landing toppled him onto
    // his face before he could let go of X. After moving in the air it stays loose.)
    if (this.landLoose > 0 && !this.landLooseMoved && layer === 'walk' && s.jump && this.crouch > 0 && !P.airborne) this.landLoose = 0;
    // (measured on the hips, relative to the tilt they're meant to have - the
    // chest leans on purpose in headers, the hips tip away from a side volley)
    const pr = P.parts.pelvis.body.rotation();
    const pu = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(pr.x, pr.y, pr.z, pr.w));
    const hh = this.heading;
    const pBack = Math.atan2(pu.x * Math.sin(hh) + pu.z * Math.cos(hh), pu.y);
    const pRight = Math.atan2(pu.x * Math.cos(hh) - pu.z * Math.sin(hh), pu.y);
    const tilt = Math.hypot(pBack - pelvisTilt.x, pRight + pelvisTilt.z);
    // (R1 on the ground is the exception: moving your legs should never be what
    // knocks you over - falling is L1's job - so the help there doesn't give up)
    const legsGround = (layer === 'legs' || layer === 'walk') && !airborne && !this.inJump && !this.down;
    // Upper body only (L1 standing, no whole-body lean, header stick): the
    // right stick moves the chest and head and nothing else - the legs stand
    // firm (stronger, hips held at standing height) and the help doesn't fade
    // as the chest swings. The header's forward swing used to buckle the knees,
    // so it came through lower than it started, and a few quick
    // back-and-forths knocked him over.
    const upperOnly = layer === 'body' && !airborne && !this.inJump && !jumpHeld && this.jumpTimer <= 0 && !this.glide && !busy
      && !this.slide && !this.dive && !this.legRaised && leanMag < UPPER_ONLY_LEAN && !(this.landLoose > 0);
    for (const leg of ['L', 'R']) {
      P.jointBoost['ankle' + leg] = upperOnly ? UPPER_ONLY_LEGS : 1;
      if (upperOnly && !(this.snap?.[leg]?.time > 0)) { P.jointBoost['knee' + leg] = UPPER_ONLY_LEGS; P.jointBoost['hip' + leg] = UPPER_ONLY_LEGS; }
    }
    if (upperOnly && P.groundedFeet().length) this.movement.supportHips(dt, UPPER_ONLY_HIPS);
    // (...but only up to a point - user: "sometimes it looks like he should definitely
    // fall over and he self corrects… I'd rather the player had to manually lean back
    // in": past BIG_TILT_FROM that floor fades away, gone by BIG_TILT_GONE)
    const legsFloor = LEGS_TILT_HELP_MIN * clamp(1 - (tilt - BIG_TILT_FROM) / (BIG_TILT_GONE - BIG_TILT_FROM), 0, 1);
    const tiltHelp = clamp(1 - (tilt - TILT_HELP_FROM) / TILT_HELP_FADE, legsGround || upperOnly ? legsFloor : TILT_HELP_MIN, 1) * (this.landLoose > 0 ? LAND_LOOSE_HELP : 1);
    const ownMove = this.getUp > 0 || this.slide || this.dive || this.down;
    // going over in BODY (a committed lean, a dive): the header stick gets
    // quicker and stronger for the next step (see the header code)
    this.fallingNow = layer === 'body' && !this.down && !(this.getUp > 0) && !this.slide && (this.dive || (!airborne && !upperOnly && tilt > TILT_HELP_FROM));
    // Studs in the grass: leaning with L1 (and springing out of it) the planted
    // feet don't skid - the body tips over them from the ankles. They used to
    // slide out behind him as he leant, so a strong lean couldn't be jumped from.
    // (R1 too: moving one leg mustn't shift where you're standing - user)
    // A standing foot (planted, its leg not being moved) stays exactly where it
    // was put: it used to slide ~0.2-0.35 m, and roll over onto its side and
    // pivot, while the other leg was held out - studs alone (90% of the slide
    // taken out each step) still let a steady push creep it along.
    // (and for a moment after letting go of R1 - R1 and the stick are often let
    // go together - as long as you stand still)
    this.legsHomeT = layer === 'legs' ? FOOT_HOME_AFTER : Math.max(0, (this.legsHomeT ?? 0) - dt);
    const homeOn = layer === 'legs' || (layer === 'walk' && this.legsHomeT > 0 && Math.hypot(s.lx, s.ly) < 0.15 && !s.jump && !this.inJump);
    if (homeOn && !this.glide && !busy && !this.slide && !this.dive && !airborne && !this.getUp && !this.down) {
      this.footAnchor ??= {};
      const grounded = P.groundedFeet();
      const usedLeg = (leg) => (layer === 'legs' && Math.hypot(leg === 'L' ? s.lx : s.rx, leg === 'L' ? s.ly : s.ry) > 0.15) || (leg === 'L' ? s.l2 : s.r2) > 0.1 || this.snap?.[leg]?.time > 0;
      for (const leg of ['L', 'R']) {
        const used = usedLeg(leg);
        const b = P.parts['foot' + leg].body, v = b.linvel(), p = b.translation();
        // Each foot keeps a home - where it was planted - while R1 is held: a leg
        // you let go of comes back down onto that spot (it landed 0.15-0.5 m
        // away, as the hips had shifted over the standing foot, so after every
        // swing he stood somewhere new - user: "moving one leg shouldn't affect
        // the overall position of him at all")
        if (used) {   // (a used foot brushing the grass: just the studs)
          // (R1 and the stick are often pressed together - the foot still gets
          // its home from where it stood, or it never had one and he ended up
          // ~0.4 m away after a leg taken back)
          if (grounded.includes(leg) && !this.footAnchor[leg]) this.footAnchor[leg] = { x: p.x, z: p.z };
          if (grounded.includes(leg)) b.setLinvel({ x: v.x * (1 - LEGS_STUD_GRIP), y: v.y, z: v.z * (1 - LEGS_STUD_GRIP) }, true);
          continue;
        }
        if (!grounded.includes(leg)) {
          // (caught mid-step: the leg you want to move is the only one on the
          // grass - it can't lift while he stands on it, the hip just shoved the
          // whole body sideways (~1.8 m/s) until this foot came down, ~0.3 s
          // later (user: "sometimes he takes a second to get his leg up"). So
          // this foot comes straight down, under its hip, to stand on.)
          const other = leg === 'L' ? 'R' : 'L';
          const drop = layer === 'legs' && usedLeg(other) && grounded.length === 1 && grounded[0] === other;
          let h = this.footAnchor[leg];
          if (!h && drop) { const th = P.parts['thigh' + leg].body.translation(); h = { x: th.x, z: th.z }; }
          if (h) {
            const dx = h.x - p.x, dz = h.z - p.z, d = Math.hypot(dx, dz), sp = Math.min(d * FOOT_PIN_RATE, drop ? FOOT_DROP_SPEED : FOOT_HOME_SPEED);
            const vy = drop ? Math.min(v.y, -FOOT_DROP_SPEED) : v.y;
            b.setLinvel(d > 0.005 ? { x: (dx / d) * sp, y: vy, z: (dz / d) * sp } : { x: v.x, y: vy, z: v.z }, true);
          }
          continue;
        }
        const a = this.footAnchor[leg];
        // (far from home - a big hop - this is home now)
        if (!a || Math.hypot(a.x - p.x, a.z - p.z) > FOOT_HOME_MAX) { this.footAnchor[leg] = { x: p.x, z: p.z }; continue; }
        b.setLinvel({ x: (a.x - p.x) * FOOT_PIN_RATE, y: v.y, z: (a.z - p.z) * FOOT_PIN_RATE }, true);
        // (and flat on the grass, lined up with its shin: on one leg, hips rolled
        // ~0.5 rad to balance the other, it rolled right over onto its side)
        const shin = P.parts['shin' + leg].body, q = b.rotation();
        const ux = 2 * (q.x * q.y - q.w * q.z), uz = 2 * (q.y * q.z + q.w * q.x);   // the sole's up vector (x, z)
        const rel = wrapAngle(fwdYaw(shin) - fwdYaw(b));
        b.setAngvel({ x: -uz * FOOT_LEVEL_RATE, y: shin.angvel().y + FOOT_YAW_HOLD * rel, z: ux * FOOT_LEVEL_RATE }, true);
      }
    } else this.footAnchor = null;
    if (layer === 'body' && !this.glide && !busy && !this.slide && !this.dive && (!airborne || this.jumpTimer > 0)) {
      // (and they stay flat while the weight is over them - the ankle motor
      // tipping the shins used to rock the feet up onto their toes at once)
      const wl = P.weightLean(this.heading);
      const past = COM_LEAN_H * Math.sin(Math.hypot(wl.back, wl.right)) - COM_LEAN_FWD;
      const flat = past < FOOT_ROLL_PAST && this.jumpTimer <= 0 ? FOOT_FLAT : 0;
      for (const leg of P.groundedFeet()) {
        const b = P.parts['foot' + leg].body, v = b.linvel(), w = b.angvel();
        b.setLinvel({ x: v.x * (1 - STUD_GRIP), y: v.y, z: v.z * (1 - STUD_GRIP) }, true);
        if (flat) b.setAngvel({ x: w.x * (1 - flat), y: w.y, z: w.z * (1 - flat) }, true);
      }
    }
    // Catch-all: a kick never waits for the right state (user: "consistently
    // not releasing until much after I release the button"). Some states (a
    // jump that ends without really leaving the grass, landings...) never ran
    // snapKick, so a release in one sat frozen - up to ~0.6 s of game time -
    // until a state that kicks came round. Any leg with a strike under way or a
    // trigger just let go that wasn't handled this step is handled here.
    for (const leg of ['L', 'R']) {
      if (this.snapRan?.[leg] === this.stepNo) continue;
      const trig = leg === 'L' ? s.l2 : s.r2, pk = this.trigPeak?.[leg] ?? 0;
      if (this.snap?.[leg]?.time > 0 || (pk > 0.15 && trig < Math.max(0.08, pk * 0.35))) {
        P.unlimp ??= {};
        for (const j of ['hip', 'knee', 'ankle']) P.unlimp[j + leg] = true;
        this.snapKick(leg, trig, p['hip' + leg]);
      }
    }
    P.assist(assistLevel * A.balance, dt, pelvisTilt, torsoTilt, {
      // (+ the side-volley swivel: the hips turn with the sweeping leg)
      heading: this.heading + (this.kickSwivel && !airborne ? this.kickSwivel.yaw : 0),
      // (a slide lets you go down; getting up afterwards gets extra help)
      // (while still running on momentum in BODY, full help - you only lean / fall once the run-up is gone)
      // (get-up: the capped steering does the turning; the assist's upright pull
      // only comes in later - at full strength it threw the chest up at ~9 rad/s)
      // (a right-stick save in goal: no help at all - it pulled small saves back onto his feet)
      helpScale: this.ks?.fly > 0 ? 0 : (this.getUp > 0 ? GET_UP_HELP * clamp(((1 - this.getUp / this.getUpDur()) - 0.15) / 0.35, 0.15, 1) : this.down || this.dive ? 0 : this.slide ? (this.slide.t < SLIDE_THROW_TIME ? SLIDE_THROW_HELP : SLIDE_UPRIGHT_HELP) : this.recover > 0 ? 1.8 : runningOn ? 1 - RUN_LEAN_HELP * Math.min(1, leanMag / fallStick) : this.glide ? (layer === 'legs' && !airborne ? LEGS_HELP : 1) : layer === 'legs' && !airborne ? LEGS_HELP : layer === 'body' && !airborne ? 1 - BODY_LEAN_LETGO * leanMag ** 1.5 : 1) * (ownMove ? 1 : tiltHelp),
      keepWeightOverFeet: !(this.ks?.fly > 0) && !this.slide && !this.dive && !this.down && ((layer !== 'walk' || this.standing) || this.recover > 0 || this.getUp > 0) && this.jumpTimer <= 0 && !leaningJump
        // (no braking while the run carries you - but in R1 with a leg up, once
        // the run has mostly faded the weight comes back over the standing foot:
        // he used to end the glide leaning ~25 deg over it and topple)
        && !(this.glide && !(layer === 'legs' && this.supportLeg && (Math.exp(-this.glide.t / GLIDE_TIME) < 0.5 || speedNow < 1.2))) && !(layer === 'body' && (leanMag > LEAN_COMMIT || (leanMag > 0.3 && (() => { const w = P.weightLean(this.heading); return Math.hypot(w.back, w.right) > WEIGHT_FALL; })()))) && !(this.landLoose > 0),
      // rotating on purpose in the air (BODY layer): don't pull upright
      airControl: inAir && layer === 'body',
      feet: this.supportLeg ? [this.supportLeg] : undefined,
      // (an L1 lean on the ground carries the weight with it, off the feet the
      // way you lean, like a column tipping from the ankles)
      comOffset: layer === 'body' && !this.glide && !airborne && !busy ? (() => {
        // (only as far as the feet can carry it - toes in front, heels behind, edges
        // to the side; past that the lean is committed and the help lets go anyway)
        const h = this.heading;
        const ff = clamp(COM_LEAN_H * Math.sin(BODY_LEAN_ANKLE * this.bodyLean.f), -COM_LEAN_BACK, COM_LEAN_FWD);
        const rr = clamp(COM_LEAN_H * Math.sin(BODY_LEAN_SIDE * this.bodyLean.r), -COM_LEAN_SIDE, COM_LEAN_SIDE);
        return { x: -Math.sin(h) * ff + Math.cos(h) * rr, z: -Math.cos(h) * ff - Math.sin(h) * rr };
      })() : undefined,
      // Falling over: no facing hold once the hips tip well over. Reading the
      // facing of a body going over is meaningless and the hold whipped him
      // round a full 360 on the way down.
      yawScale: clamp((pu.y - FALL_YAW_FROM) / 0.3, 0, 1),
      comBoost: this.supportLeg ? SUPPORT_COM_BOOST : 1,
      // LEGS standing on one foot: a softer, better-damped facing hold - the
      // firm running one overshoots against a heavy raised leg and twists the
      // whole body to and fro
      // lying on the grass (fallen / diving): no facing hold at all - reading the
      // facing of a body lying face down is meaningless and it made him spin
      ...(this.down || this.dive ? { yawHold: 0, yawDamp: 0 } : {}),
      // (a keeper's dive: no facing hold either - read off a body tipped on its side it
      // spun him round ~20 rad/s; keeperFlight keeps him facing out instead)
      ...(this.ks?.fly > 0 ? { yawHold: 0, yawDamp: 0 } : {}),
      // (but firm again during a kick, so the strike doesn't twist you off line)
      ...(layer === 'legs' && !this.glide && !airborne && !kicking ? { yawHold: LEGS_YAW_HOLD, yawDamp: LEGS_YAW_DAMP } : {}),
      // (a sweeping side volley: the hips are turned with the leg - firmly, the
      // facing target itself swivels, see kickSwivel)
      ...(this.kickSwivel && !airborne && !this.down && !this.dive ? { yawHold: YAW_HOLD_KICK, yawDamp: LEGS_YAW_DAMP } : {}),
    });
    // In goal, off the grass with the arms in use: the arms barely move the body (user:
    // "the arms should have very minimal effect on his balance" - waving them in a jump
    // turned him over, and dives went wild). The trunk keeps the spin it had before the
    // physics step (postStep, like an air kick), so it carries on the dive's momentum.
    // (only once he's really in the air: switched on during the take-off - feet just off the
    // grass, legs still pushing - it froze the trunk against the push and flipped him onto
    // his face; user: "in mid-air and upright and the ball hits him" - R1 held for the save)
    if (this.keeperMode && this.hands && !this.trunkHold && !P.touchingGround() && P.airborne && !(this.jumpTimer > 0) && !this.takeoffSpin && !this.ks?.push) {
      const hold = {};
      for (const n of ['pelvis', 'torso', 'head']) { const w = P.parts[n].body.angvel(); hold[n] = { x: w.x, y: w.y, z: w.z }; }
      this.trunkHold = hold;
    }
  }

  // Turn a body part towards a tilt at a capped rate (rad/s) by setting its
  // angular velocity - used by the get-up and the slide. backTilt: rad of lean
  // backwards (relative to the facing) wanted; 0 = upright.
  steerUpright(name, maxRate, backTilt = 0, gain = 5) {
    const body = this.player.parts[name].body, r = body.rotation();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    const h = this.heading;
    const want = new THREE.Vector3(Math.sin(h) * Math.sin(backTilt), Math.cos(backTilt), Math.cos(h) * Math.sin(backTilt));
    const axis = new THREE.Vector3().crossVectors(up, want);
    const sin = axis.length(), ang = Math.atan2(sin, up.dot(want));
    const rate = Math.min(maxRate, ang * gain);
    const w = sin > 1e-4 ? axis.multiplyScalar(rate / sin) : axis.set(0, 0, 0);
    body.setAngvel({ x: w.x, y: body.angvel().y * 0.8, z: w.z }, true);
  }

  // Tip the WHOLE body (as one rigid piece, around its centre of mass) so that
  // `part` leans back by backTilt and stands level sideways, rotating at most
  // maxRate. Rigid rotation never fights the joints, so it can't fling him
  // about the way steering single parts did.
  steerBody(part, backTilt, maxRate, gain = 6) {
    const P = this.player, r = P.parts[part].body.rotation();
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    const h = this.heading;
    const back = Math.atan2(u.x * Math.sin(h) + u.z * Math.cos(h), u.y);
    const right = Math.atan2(u.x * Math.cos(h) - u.z * Math.sin(h), u.y);
    const pitch = clamp((backTilt - back) * gain, -maxRate, maxRate);
    const roll = clamp(-right * gain, -maxRate, maxRate);
    P.steerSpin({ pitch, roll }, h, 0.5);
  }

  // BODY layer: the legs keep exactly the position they had (including the
  // thigh twist), plus the whole-body lean; triggers still bend the knees.
  // L2 / R2 work in every situation (user: "even if his back has already
  // touched the floor he should still be able to swing for a kick"): lying,
  // diving, sliding with L1, getting up. The leg keeps the pose its state gave
  // it, the trigger bends / charges the knee, letting go strikes (snapKick, the
  // same follow-through as anywhere). A leg kicking while lying limp gets its
  // muscles back for the kick (P.unlimp). Returns the legs that are kicking.
  triggerKicks(s, t, legs = ['L', 'R']) {
    const P = this.player, p = P.pose, out = {};
    P.unlimp = {};
    for (const leg of legs) {
      const trig = leg === 'L' ? s.l2 : s.r2;
      if (!(trig > 0.1 || this.snap?.[leg]?.time > 0 || (this.trigPeak?.[leg] ?? 0) > 0.15)) continue;
      out[leg] = true;
      for (const j of ['hip', 'knee', 'ankle']) P.unlimp[j + leg] = true;
      const charge = this.kickCharge(leg, trig);
      if (this.snapKick(leg, trig, p['hip' + leg])) continue;
      p['knee' + leg] = lerp(p['knee' + leg], clamp(STANCE.knee - trig * 1.8 - COCK_KNEE * charge, -2.5, 0), Math.max(t, 0.15));
    }
    return out;
  }

  holdLegs(s, t, legLean) {
    const p = this.player.pose, hold = this.legHold;
    // (knees come up only in a flip tuck in the air - see air control; the
    // header stick alone never moves the legs)
    const tuck = this.player.airborne && this.layer === 'body' ? (this.airTuck ?? 0) : 0;
    const trigs = { L: this.volleyTiming('L', s.l2), R: this.volleyTiming('R', s.r2) };
    for (const leg of ['L', 'R']) {
      const ln = legLean(leg);
      // (on the ground a plain trigger chambers the knee up in front, as in R1 -
      // only the knee folding left the thigh hanging and the foot whipped
      // through at grass height; the release step still counts as held)
      const trC = (this.trigPeak?.[leg] ?? 0) > 0.15 ? Math.max(trigs[leg], this.trigPeak[leg]) : trigs[leg];
      const chamber = this.player.airborne || this.inJump ? 0 : trC * (CHAMBER_HIP + CHAMBER_VOLLEY) * clamp(1 - Math.abs(hold['hip' + leg].x - STANCE.hipX) / 0.4, 0, 1);
      p['hip' + leg].x = lerp(p['hip' + leg].x, hold['hip' + leg].x + ln.hipX + 1.1 * tuck + chamber, t);
      p['hip' + leg].y = lerp(p['hip' + leg].y, hold['hip' + leg].y, t);
      p['hip' + leg].z = lerp(p['hip' + leg].z, hold['hip' + leg].z + ln.hipZ, t);
      p['ankle' + leg].x = lerp(p['ankle' + leg].x, hold['ankle' + leg].x + ln.ankleX, t);
      p['ankle' + leg].z = lerp(p['ankle' + leg].z, hold['ankle' + leg].z + ln.ankleZ, t);
    }
    // knees: triggers bend / charge, releasing fires the snap kick (same as LEGS)
    for (const [leg, trig] of [['L', trigs.L], ['R', trigs.R]]) {
      const charge = this.kickCharge(leg, trig);
      if (this.snapKick(leg, trig, p['hip' + leg])) continue;
      const knee = this.kneeBase[leg] - trig * 1.8 - COCK_KNEE * charge - 1.5 * tuck;
      p['knee' + leg] = lerp(p['knee' + leg], clamp(knee, -2.5, 0), t);
    }
  }

  // Easy-mode kick aim: if the ball is within reach of this leg, return the hip
  // angles that swing the foot through it (x = swing forward incl. follow-
  // through, z = sideways so the foot meets the ball). null = no ball in reach.
  // power (0.4 tap .. 1 full charge) sets the follow-through: a tap's swing is
  // already slowing as it meets the ball, a full-charge swing is still accelerating
  kickAim(leg, power = 1) {
    const ball = this.ball;
    if (!ball) return null;
    // (where the ball WILL be when the foot gets there, ~KICK_AIM_LEAD s on - it used
    // to aim at where the ball was at the release: a ball rolling across at 5 m/s
    // had moved ~0.4 m by then, so only one moment in ~0.025 s connected, user:
    // "he misses it so often when you try to kick a moving ball")
    const { fwd, lat, y } = this.ballFromHip(leg, KICK_AIM_LEAD);
    if (fwd < -0.1 || fwd > KICK_REACH || Math.abs(lat) > 0.6 || y > 0.7) return null;
    // With a kick direction (right stick while moving, a = angle from straight
    // ahead, + = right) the foot sweeps across the ball towards it instead of
    // straight through: less forward swing, more sideways
    const a = this.slowKick ? 0 : clamp(this.kickDirA ?? 0, -KICK_LEG_DIR_MAX, KICK_LEG_DIR_MAX);
    return {
      x: clamp(Math.atan2(fwd, 0.85) + KICK_FOLLOW_THROUGH * (0.6 + 0.4 * power) * Math.max(0.2, Math.cos(a)), 0.4, 1.8),
      // (× KICK_AIM_LAT: with the thigh swinging through, the hip's sideways angle
      // put the foot only ~60% as far across as the plain geometry says - balls
      // rolling in from the kicking side were missed on the inside)
      z: clamp(Math.atan2(lat * KICK_AIM_LAT, 0.85) + KICK_SWEEP * Math.sin(a), -0.8, 0.8), // + = foot to the right (either leg)
    };
  }

  // Where the ball is from this leg's hip: fwd (m ahead along the facing),
  // lat (m to the right), y (height), closing (m/s the gap is shrinking)
  // (ahead: s - where the ball will be then, relative to where your hip will be)
  ballFromHip(leg, ahead = 0) {
    const P = this.player, h = this.heading;
    const hip = P.parts['thigh' + leg].body.translation(); // ~ the hip joint
    const b0 = this.ball.pos, bv = this.ball.vel, pv = P.parts.pelvis.body.linvel();
    const b = ahead ? { x: b0.x + (bv.x - pv.x) * ahead, y: Math.max(BALL_R_C, b0.y + bv.y * ahead - 4.9 * ahead * ahead), z: b0.z + (bv.z - pv.z) * ahead } : b0;
    const dx = b.x - hip.x, dz = b.z - hip.z;
    const fx = -Math.sin(h), fz = -Math.cos(h);
    return {
      fwd: dx * fx + dz * fz,
      lat: dx * Math.cos(h) - dz * Math.sin(h),
      y: b.y,
      closing: (pv.x - bv.x) * fx + (pv.z - bv.z) * fz,
    };
  }

  // Easy-mode kick timing: let go a little early as you run onto the ball and
  // the leg stays cocked until the ball is right there, then strikes.
  // ready = strike now; coming = worth waiting for
  ballTiming(leg) {
    if (!this.ball) return { ready: true, coming: false };
    const { fwd, lat, y, closing } = this.ballFromHip(leg);
    const near = Math.abs(lat) < 0.7 && y < 0.7;
    const ready = near && fwd < KICK_STRIKE_AT + Math.max(0, closing) * KICK_LEAD_TIME && fwd > -0.15;
    // (only if the ball gets there within KICK_WAIT_MAX of REAL time)
    const due = (fwd - KICK_STRIKE_AT - Math.max(0, closing) * KICK_LEAD_TIME) / Math.max(0.1, closing) / Math.max(0.2, this.timeScale ?? 1);
    const coming = near && !ready && fwd > 0 && fwd < KICK_WAIT_RANGE && closing > 0.4 && due < KICK_WAIT_MAX;
    return { ready, coming };
  }

  // Easy-mode timing for R1 / L1 kicks on the ground (like MOVE's): the strike
  // from a chamber is over in ~0.03 s, so let go up to VOLLEY_WAIT_MAX early as
  // a ball comes at you and the leg stays chambered (the trigger counts as
  // still held) until the ball is in range, then strikes. Returns the trigger
  // to use. (Short waits only: a kick that doesn't come when you let go feels broken.)
  volleyTiming(leg, trigger) {
    const P = this.player;
    this.armedV ??= {};
    if (!KICK_TIMING_HELP || !this.ball || !this.isEasy?.() || P.airborne || this.inJump || this.jumpTimer > 0) { this.armedV[leg] = null; return trigger; }
    const arm = this.armedV[leg];
    const tm = () => {
      const { fwd, lat, y, closing } = this.ballFromHip(leg);
      const near = Math.abs(lat) < 0.6 && y < 1.1 && closing > 1;
      const strikeAt = VOLLEY_STRIKE_AT + closing * VOLLEY_LEAD;
      return { ready: near && fwd < strikeAt, coming: near && fwd > strikeAt && (fwd - strikeAt) / closing / Math.max(0.2, this.timeScale ?? 1) < VOLLEY_WAIT_MAX };
    };
    if (arm) {
      arm.t -= this.realDt(this.lastDt);
      const m = tm();
      if (trigger > 0.15 || m.ready || !m.coming || arm.t <= 0) { this.armedV[leg] = null; return trigger; }
      return arm.peak;
    }
    const peak = this.trigPeak?.[leg] ?? 0;
    if (peak > 0.15 && trigger < Math.max(0.08, peak * 0.35) && !(this.snap?.[leg]?.time > 0) && tm().coming) {
      this.armedV[leg] = { peak, t: VOLLEY_WAIT_MAX };
      return peak;
    }
    return trigger;
  }

  // Running kick in MOVE mode, layered on top of the stride. At walking pace
  // (slow) it uses the standing kick instead - a swing-through scrapes the grass
  // when the body isn't carrying the foot forward.
  moveKick(leg, trigger, t, slow = false) {
    const p = this.player.pose;
    // Timing help: released early while running onto the ball? Keep the leg
    // cocked (as if still held) until the ball arrives, then strike.
    this.armed ??= {}; this.mtPeak ??= {};
    const arm = this.armed[leg];
    if (arm) {
      arm.t -= this.realDt(this.lastDt);
      const tm = this.ballTiming(leg);
      if (trigger > 0.15 || tm.ready || !tm.coming || arm.t <= 0) delete this.armed[leg];
      else trigger = arm.peak;
    } else {
      if (trigger > 0.1) this.mtPeak[leg] = Math.max(this.mtPeak[leg] ?? 0, trigger);
      const peak = this.mtPeak[leg] ?? 0;
      if (peak > 0.15 && trigger < Math.max(0.08, peak * 0.35)) {
        this.mtPeak[leg] = 0;
        if (KICK_TIMING_HELP && this.ballTiming(leg).coming) { this.armed[leg] = { peak, t: KICK_WAIT_MAX }; trigger = peak; }
      }
    }
    // kick direction (right stick while moving): cock the foot out on the far side
    // (the leg itself angles at most KICK_LEG_DIR_MAX - a fully sideways swing
    // can't reach a ball in front - and the kick assist bends the ball the rest)
    const a = clamp(this.kickDirA ?? 0, -KICK_LEG_DIR_MAX, KICK_LEG_DIR_MAX);
    if (slow) {
      // (t = 1: set the targets outright - the stride rewrites this leg every step,
      // so easing towards the cocked position would never get there)
      const sign = leg === 'R' ? 1 : -1;
      // (walking pace: no sideways sweep - the hip turn + kick assist aim it)
      this.slowKick = true;
      if (trigger > 0.1 || this.snap?.[leg]?.time > 0 || (this.trigPeak?.[leg] ?? 0) > 0.15) this.manualLeg(leg, 0, 0, trigger, 1, RUN_KICK_SWING);
      this.slowKick = false;
      return;
    }
    const charge = this.kickCharge(leg, trigger);
    if (this.snapKick(leg, trigger, p['hip' + leg], RUN_KICK_SWING)) return;
    if (trigger > 0.3) {
      p['hip' + leg].z = lerp(p['hip' + leg].z, (leg === 'R' ? 1 : -1) * STANCE.hipZ * 0.6 - KICK_SWEEP * Math.sin(a), t);
      p['hip' + leg].x = lerp(p['hip' + leg].x, (-0.2 - 0.4 * charge) * Math.max(0.3, Math.cos(a)), t);
      p['knee' + leg] = lerp(p['knee' + leg], -1.6 - 0.5 * charge, t);
      p['ankle' + leg].x = lerp(p['ankle' + leg].x, -0.3, t);
    }
  }

  // Kick charge (0..1): builds while the trigger is held, like the jump.
  // A firm squeeze (near-full trigger pressure) counts as a full charge at once,
  // so a hard press always gives a big kick - in any mode, in the air, upside down.
  kickCharge(leg, trigger) {
    this.charge ??= { L: 0, R: 0 };
    if (trigger > 0.5) this.charge[leg] = Math.min(1, this.charge[leg] + this.realDt(this.lastDt) * KICK_CHARGE_RATE);
    if (trigger >= FIRM_PRESS) this.charge[leg] = Math.max(this.charge[leg], 1);
    return this.charge[leg];
  }

  // Snap kick: letting go of a held trigger freezes the thigh where it is and
  // fires the shin + foot out from the knee (the striking motion). Power comes
  // from how long the trigger was held. Returns true while the snap is running
  // (it has set this leg's knee / ankle / hip targets).
  // swingTo (optional): instead of freezing the thigh, swing it to this angle
  // (a running kick follows through).
  snapKick(leg, trigger, hip, swingTo = null) {
    const P = this.player, p = P.pose;
    this.snap ??= {}; this.prevTrig ??= {};
    (this.snapRan ??= {})[leg] = this.stepNo;
    // (a LEGS / BODY snap from the foot you're standing on - the other one up -
    // doesn't fire: that would kick your only support away. With both feet
    // down it does - it used to be cancelled then too, leaving the leg doing
    // nothing; the hips' rise is capped instead, KICK_MAX_RISE)
    const other = leg === 'L' ? 'R' : 'L';
    const grounded = P.groundedFeet();
    // (lying / diving / sliding / getting up, your body is on the grass: the foot isn't holding you up)
    const onBody = this.down || this.dive || this.slide || this.getUp > 0 || P.headHeight < DOWN_HEAD;
    // (only when he's really standing on it: on his side in a scissor the low
    // foot brushing the grass counted as "your only support" and the kick was
    // thrown away - user: "his leg just gets stuck back and he never kicks")
    const planted = swingTo == null && !P.airborne && !onBody && P.headHeight > PLANTED_HEAD && grounded.includes(leg) && !grounded.includes(other);
    // Any press counts, not just a hard one: track how deep it went, and fire
    // when it's let go. A gentle press = a gentle, smaller kick.
    this.trigPeak ??= {};
    if (trigger > 0.1) this.trigPeak[leg] = Math.max(this.trigPeak[leg] ?? 0, trigger);
    const peak = this.trigPeak[leg] ?? 0;
    const released = peak > 0.15 && trigger < Math.max(0.08, peak * 0.35);
    if (released) this.trigPeak[leg] = 0;
    if (released && planted) this.charge[leg] = 0;
    else if (released) {
      const c = this.charge?.[leg] ?? 0;
      // a swing-through kick also brings the foot in under the hip (towards the
      // middle, where the ball is); a snap kick keeps the thigh's line and swings
      // it on through (follow-through), more the harder the kick
      let z = swingTo != null ? (leg === 'R' ? 1 : -1) * KICK_SWING_HIPZ + KICK_SWEEP * Math.sin(this.slowKick ? 0 : clamp(this.kickDirA ?? 0, -KICK_LEG_DIR_MAX, KICK_LEG_DIR_MAX)) : hip.z;
      // Easy-mode (MOVE) kicks line the swing up with the ball if it's in reach
      const power = peak < SNAP_GENTLE ? lerp(0.2, KICK_TAP_POWER, peak / SNAP_GENTLE) : lerp(KICK_TAP_POWER, 1, c);
      // (a volley - thigh already up high - instead drives the knee down over
      // the ball as the shin fires: the foot comes through flat, not scooping up)
      const high = clamp((hip.x - 0.6) / 0.6, 0, 1);
      let x = swingTo ?? hip.x;
      // LEGS / BODY / air kicks carry the natural kicking motion on from
      // wherever the leg is (user: "R2 should carry the kick through from where
      // you are"): the thigh drives on through while the knee snaps, then
      // follows through -
      //  - leg behind you: swings all the way through and up in front
      //  - leg up and out to the side: sweeps round to the front at the height
      //    it was (a side volley, like the famous ones)
      //  - leg already up in front: a little further on, over the ball
      // Before, the thigh just froze and only the knee straightened, so a
      // cocked leg never came through.
      let through = null;
      // (the leg's stick still pushed as you let go: the stick decides the strike's line)
      const held = swingTo == null && this.legSwing?.[leg]?.fresh && (this.legSwing[leg].raw ?? 0) > 0.5;
      if (swingTo == null) {
        const sgn = leg === 'R' ? 1 : -1;
        // (a quick press chambers first - the strike then starts from the chamber)
        const quick = peak >= SNAP_GENTLE && P.kneeAngle(leg) > CHAMBER_KNEE;
        const x0 = quick && !held ? Math.min(HIP_SWING_MAX, hip.x + CHAMBER_HIP * 0.5) : hip.x, o0 = sgn * hip.z; // o0: + = out
        const side = clamp((o0 - 0.35) / 0.5, 0, 1);  // how much of a side-volley shape it is
        const r0 = Math.hypot(Math.max(0, x0), Math.max(0, o0));
        const gentle = peak < SNAP_GENTLE ? 0.5 : 1;
        const o1 = lerp(o0, STANCE.hipZ * 0.5, side * (0.5 + 0.5 * power));
        let x1 = Math.max(x0 + THROUGH_ON * power, THROUGH_END * power * gentle, side * r0 * (0.75 + 0.25 * power));
        x1 = Math.min(x1, Math.sqrt(Math.max(0, HIP_SWING_MAX ** 2 - Math.max(0, o1) ** 2)));
        through = { x0, o0, x1, o1, sgn, side, polar: side > 0 && x0 > -0.1,
          // (knee: from behind, the thigh leads and the knee whips once it's coming
          // through; a side volley brings the bent knee round first and whips the
          // shin halfway round, so it fires forwards - straightening it at the
          // start flicked the foot out sideways and the sweep alone was slow, ~8 m/s)
          dur: lerp(THROUGH_TIME[0], THROUGH_TIME[1], power), kneeAt: lerp(clamp(0.5 - 0.5 * x0, 0, 0.5), SIDE_KNEE_AT, side) };
        x = x1;
      }
      const aim = swingTo != null ? this.kickAim?.(leg, power) : null;
      if (aim) { x = aim.x; z = aim.z; }
      const swing = swingTo != null;
      // A quick press (let go before the knee had folded) still gives a whole
      // kick: the leg chambers first, for a moment, then strikes
      // (until the knee has really folded, at most CHAMBER_WINDUP; gentle presses stay gentle)
      const windup = !swing && peak >= SNAP_GENTLE && P.kneeAngle(leg) > CHAMBER_KNEE ? CHAMBER_WINDUP : 0;
      // in the air the kick is just the leg: the rest of the body keeps
      // turning the way it was (a flicking thigh mustn't throw the trunk about)
      const trunk = P.airborne || this.inJump
        ? Object.fromEntries(['pelvis', 'torso', 'head'].map((n) => { const w = P.parts[n].body.angvel(); return [n, { x: w.x, y: w.y, z: w.z }]; }))
        : null;
      // (the thigh untwists as it strikes when the leg is out to the side: a
      // twisted, opened thigh made the knee snap flick the foot UP to ~90 deg
      // instead of sweeping it through the plane the leg sits in)
      const untwist = clamp(Math.abs(hip.z) / SNAP_UNTWIST_OUT, 0, 1);
      this.snap[leg] = { time: (swing ? SWING_KICK_TIME : Math.max(SNAP_TIME, (through?.dur ?? 0) + THROUGH_HOLD)) + windup, windup, elapsed: 0, swing, x, y: swing ? 0 : hip.y * (1 - untwist), z, power, through,
        high: swing ? 0 : high, chamberX: hip.x + (held ? 0 : CHAMBER_HIP * 0.5), held, fromGround: !P.airborne && !this.inJump && !(this.jumpTimer > 0), trunk };
      this.charge[leg] = 0;
      if (this.kneePrev) delete this.kneePrev[leg];
    }
    if (trigger > 0.5) this.snap[leg] = null; // squeezing again cancels it
    this.prevTrig[leg] = trigger;
    const snap = this.snap[leg];
    if (snap && snap.time > 0) {
      snap.time -= this.lastDt;
      snap.elapsed += this.lastDt;
      if (snap.elapsed < snap.windup && P.kneeAngle(leg) < CHAMBER_KNEE) {
        // folded: strike now
        snap.time -= snap.windup - snap.elapsed; snap.windup = snap.elapsed;
      }
      if (snap.elapsed < snap.windup) {
        // (quick press: chamber first - knee folds, thigh lifts a little)
        hip.x = Math.min(HIP_SWING_MAX, snap.chamberX); hip.y = snap.y; hip.z = snap.z;
        p['knee' + leg] = -2.5;
        p['ankle' + leg].x = -0.3;
        P.jointBoost['knee' + leg] = 2.5;
        P.jointBoost['hip' + leg] = 1.5;
        this.holdTrunk(snap);
        return true;
      }
      // Volley technique: let go WHILE swinging the leg with its stick (R1) and
      // the thigh keeps driving through with the stick - hip swing + knee snap
      // together, the most powerful strike there is (front volley: stick back ->
      // up; side volley: stick out -> across, hip open; scissor in the air).
      // Without a swing the thigh holds its line as before (a pure knee snap).
      const sw = this.legSwing?.[leg];
      // (once a live swing, it stays one for the whole strike)
      // (only a stick that's still pushed - letting go of the stick as you kick
      // is not a swing: the kick then carries on through from where the leg was)
      // (user, later: "letting go of R2 should be the complete motion through the
      // kick… the follow-through should happen automatically and in the right
      // direction" - so a stick held still at the release gets the automatic
      // follow-through too; only a stick being SWUNG as you let go drives it)
      const live = !snap.swing && sw?.fresh && (snap.live ? sw.mag > 0.5 : snap.held && snap.elapsed - snap.windup < 0.05 && sw.rate > VOLLEY_SWING_RATE);
      const th = snap.through;
      let prog = 1;
      if (live) {
        // (swinging the stick as you let go: the knee waits for the thigh to come
        // round, as in the automatic side volley - fired at once it flicked the
        // foot out the way the leg pointed, not the way you swung it)
        snap.liveMoving = true;
        snap.live = true;
        if (snap.liveMoving && th) prog = clamp((snap.elapsed - snap.windup) / th.dur, 0, 1);
        hip.x = sw.tx; hip.z = sw.tz; hip.y = snap.y;
      } else if (th) {
        // follow-through: the thigh target travels from where the leg was to the
        // end of the swing (round an arc at the leg's height for a side volley)
        prog = clamp((snap.elapsed - snap.windup) / th.dur, 0, 1);
        const e = prog * prog * (3 - 2 * prog);
        let xx, oo;
        if (th.polar) {
          // (a side volley rises as it comes round - the leg lifts towards a
          // high ball while the body leans away and swivels, see kickSwivel)
          const r0 = Math.hypot(th.x0, th.o0), r1 = Math.min(HIP_SWING_MAX, Math.max(r0, Math.hypot(th.x1, th.o1)) + SIDE_RISE * snap.power * th.side);
          const a0 = Math.atan2(th.x0, th.o0), a1 = Math.atan2(th.x1, th.o1);
          const r = lerp(r0, r1, e), a = lerp(a0, a1, e);
          xx = r * Math.sin(a); oo = r * Math.cos(a);
        } else { xx = lerp(th.x0, th.x1, e); oo = lerp(th.o0, th.o1, e); }
        hip.x = xx; hip.z = th.sgn * oo; hip.y = snap.y;
      } else hip.x = snap.x, hip.y = snap.y, hip.z = snap.z;   // swing: thigh drives through
      // The boot scraping the grass mid-strike (leaning forward over a volley the
      // body tips and the foot came down into the turf - user: "leaning forward
      // volleys still kick the ground and ruin their speed"): the kick adjusts,
      // the thigh lifts and the strike carries on just above the grass.
      if (!onBody && !snap.trunk) {
        // (looking ahead: by the time the boot touches, the strike's speed is gone)
        const fb = P.parts['foot' + leg].body, fy = fb.translation().y, fvy = fb.linvel().y;
        const scraping = snap.elapsed - snap.windup > 0.02 && P.kneeAngle(leg) < -0.25
          && (P.groundedFeet().includes(leg) || fy + Math.min(0, fvy) * SCRAPE_AHEAD < SCRAPE_Y);
        if (scraping) snap.lift = Math.min(SCRAPE_LIFT_MAX, (snap.lift ?? 0) + SCRAPE_LIFT_RATE * this.lastDt);
        if (snap.lift) hip.x = Math.min(HIP_SWING_MAX, hip.x + snap.lift);
      }
      // A swing kick drives the thigh through first with the knee still bent,
      // then the knee whips straight just before contact (like a real kick).
      // (a harder swing reaches the ball sooner, so the knee has to fire sooner too)
      // (follow-through from behind: the thigh leads, the knee whips once it's coming through)
      const kneeFires = th ? prog >= th.kneeAt : !snap.swing || snap.elapsed - snap.windup > SWING_KNEE_DELAY * (1.3 - 0.7 * snap.power);
      p['knee' + leg] = kneeFires ? SNAP_KNEE : th ? Math.min(p['knee' + leg], -1.4) : -2.0; // (knee stays folded so the foot clears the grass)
      // (and it only straightens as far as keeps the boot off the grass, from
      // where the thigh really is: it used to whip straight while the thigh was
      // still hanging down, and the toe dug in under / behind him)
      // (in the air it may only hold the knee back for a moment - on his side
      // in a scissor the foot never "cleared" and the kick never came, user)
      // (a running kick waits at most RUN_CLEAR_HOLD too: some strides the thigh
      // never got far enough through and the kick stalled at ~5-10 m/s)
      // (leaning forward in BODY over a volley counts like a running kick: the
      // standing foot tips off the grass, and with no foot down the knee was
      // let straighten to catch him - straight into the turf, user)
      // (only through the strike itself: afterwards the leg may straighten to catch him again)
      const lowClear = swingTo != null || (this.layer === 'body' && (this.bodyLean?.f ?? 0) > LEAN_KICK_CLEAR && snap.elapsed - snap.windup < LEAN_KICK_CLEAR_TIME);
      if (!onBody && !(snap.trunk && (snap.clearHeld ?? 0) > KNEE_CLEAR_AIR_HOLD) && !(lowClear && (snap.clearHeld ?? 0) > RUN_CLEAR_HOLD)) {
        const want = p['knee' + leg];
        p['knee' + leg] = this.kneeClear(leg, want, lowClear);
        if (kneeFires && p['knee' + leg] < want - 0.3) { snap.clearHeld = (snap.clearHeld ?? 0) + this.lastDt; snap.heldNow = true; } else snap.heldNow = false;
      } else snap.heldNow = false;
      // toe pointed (laces) - more so the higher the leg comes up, so the
      // laces meet a volley facing forward and keep it down instead of lifting it
      p['ankle' + leg].x = -0.45 - VOLLEY_TOE * snap.high;
      P.jointBoost['knee' + leg] = kneeFires ? SNAP_BOOST * A.kickPower * snap.power : 1;
      P.jointBoost['hip' + leg] = snap.swing || live || (th && prog < 1) ? SWING_HIP_BOOST * A.kickPower * (0.4 + 0.6 * snap.power) * (snap.trunk && !live ? THROUGH_AIR_HIP : 1) : SNAP_HIP_HOLD * (0.4 + 0.6 * snap.power) * (snap.trunk ? AIR_SNAP_HIP : 1);
      // (on the ground the whipping shin throws the thigh down ~0.45 rad and the
      // foot dipped into the grass: the hip holds firmer while it whips)
      // (the pelvis also tips back ~0.3 rad from it - a trunk hold after the step,
      // as in the air, didn't help on the ground: the motor pushes it round within the step)
      if (kneeFires && p['knee' + leg] > -0.6 && !snap.trunk && snap.elapsed - (snap.fired ??= snap.elapsed) < KICK_WHIP_HIP_TIME) P.jointBoost['hip' + leg] *= KICK_WHIP_HIP;
      // (running kick waiting for the boot to clear the grass: drive the thigh
      // through harder - it hung straight down and the kick stalled or dug in)
      // ...and the kick adjusts: the thigh comes through higher until the boot
      // can whip clear of the grass (user: "his kick motion should adjust if a
      // natural kick would kick the ground")
      if ((swingTo != null || (this.layer === 'body' && (this.bodyLean?.f ?? 0) > LEAN_KICK_CLEAR)) && snap.heldNow) {
        P.jointBoost['hip' + leg] *= RUN_CLEAR_HIP;
        snap.lift = Math.min(SCRAPE_LIFT_MAX, (snap.lift ?? 0) + RUN_CLEAR_LIFT * this.lastDt); // (works for follow-through kicks too)
      }
      // (the body may turn a little with a sweeping side volley - see the facing hold)
      this.kickSweep = th && prog < 1 && !live ? th.side : 0;
      // Side volley swivel: the hips turn with the leg as it comes round (the
      // power of a real side volley comes from the whole body turning) and the
      // body leans away from it, which lifts the kicking foot higher
      if (th && !snap.trunk && th.side > 0 && !live) {
        const amt = th.side * snap.power;
        this.kickSwivel = { yaw: th.sgn * SWIVEL_YAW * amt * (prog * prog * (3 - 2 * prog)), lean: th.sgn * SWIVEL_LEAN * amt, fresh: true };
      }
      this.holdTrunk(snap);
      return true;
    }
    // (R1: a big, fast stick push moves the leg faster - stronger hip + knee)
    const fast = (this.legSwing?.[leg]?.fresh ? this.legSwing[leg].boost : 1) * (this.layer === 'legs' && swingTo == null ? LEGS_QUICK.strength : 1);
    P.jointBoost['knee' + leg] = fast;
    P.jointBoost['hip' + leg] = fast;
    // A leg you're holding still (R1, stick steady) is held steady: a straight
    // leg out to the side bobbed ~0.4 m up and down for seconds (big hip angles,
    // the per-axis motors fight). Extra damping only while the stick is still,
    // so a fast swing isn't slowed.
    const sw = this.legSwing?.[leg];
    if (this.layer === 'legs' && swingTo == null && sw?.fresh) {
      // (only once the leg's target has caught up with the stick)
      const still = clamp(1 - sw.rate / LEGS_HOLD_RATE, 0, 1) * clamp(1 - (sw.gap ?? 0) / 0.6, 0, 1);
      P.jointDamp['hip' + leg] = 1 + (LEGS_HOLD_DAMP - 1) * still * still;
      P.jointDamp['knee' + leg] = 1 + (LEGS_HOLD_DAMP - 1) * 0.5 * still;
      // (the damping builds up as the stick settles - full from the start, the leg
      // took ~1 s to get up; x4 left a ~0.45 m flick past the target and a leg held
      // forward AND out swung ~0.35 m slowly up and down)
      const tb = P.parts['thigh' + leg].body;
      // (and the hip carries the leg's weight: the motor alone let a raised leg
      // sag ~25 deg below where you put it once the push faded - it flew up, then
      // sank. Hip on the thigh, the opposite on the pelvis: an inner muscle, not
      // a push from outside.)
      const gk = LEGS_HOLD_GRAV * still;
      if (gk > 0) {
        const q = tb.rotation(), c = tb.translation();
        const hx = c.x + 2 * (q.x * q.y - q.w * q.z) * 0.22, hz = c.z + 2 * (q.y * q.z + q.w * q.x) * 0.22;
        let tx = 0, tz = 0;
        for (const part of ['thigh', 'shin', 'foot']) {
          const b = P.parts[part + leg].body, p = b.translation(), mg = b.mass() * 9.81;
          tx -= (p.z - hz) * mg; tz += (p.x - hx) * mg;
        }
        const s = gk * this.lastDt;
        tb.applyTorqueImpulse({ x: tx * s, y: 0, z: tz * s }, true);
        P.parts.pelvis.body.applyTorqueImpulse({ x: -tx * s, y: 0, z: -tz * s }, true);
      }
    }
    return false;
  }

  // A kick is being struck right now (released, until just after the strike):
  // main.js lifts the slow-mo meanwhile so a quick press is a quick kick in
  // real time too (user: "even in slow mo the responsiveness should stay the same")
  // Charging (X, a trigger, the crocodile spring) counts in REAL time, like the
  // pose targets: at 50% speed + slow-mo a full 1 s hold of X used to give a
  // third of a jump (user: "a big hold of X should get him to do a big jump").
  realDt(dt) { return dt / Math.max(0.2, this.timeScale ?? 1); }
  // Easy-mode release cue (user: "the green circle could tell you exactly when
  // to release L2 / R2… dependent on how you're standing, where your leg is and
  // where the ball is"): if this leg's trigger were let go NOW, about how long
  // (game s) until the foot is at its fastest, and where (world). Same shape as
  // the real strike (snapKick's follow-through: the knee whips at kneeAt of the
  // sweep, ~0.025 s to full speed; a leg behind also waits for its boot to
  // clear the grass). Measured: knee up in front ~0.025 s, leg out ~0.1, leg
  // back ~0.2, MOVE ~0.08. The point is where the foot is then, from the thigh.
  strikePlan(leg) {
    const P = this.player, sgn = leg === 'R' ? 1 : -1;
    const th = P.parts['thigh' + leg].body.translation(), h = this.heading;
    const F = { x: -Math.sin(h), z: -Math.cos(h) }, R = { x: Math.cos(h), z: -Math.sin(h) };
    let lead, fwd, out, down;
    let yScale = 1, before, after;
    if (this.layer === 'walk' && !P.airborne) {
      // (MOVE kicks aim at the ball - kickAim - so the foot goes where it is: the
      // ring looks for the ball passing through the strike zone in front of the
      // hip, low, a little ahead; height matters less, the aim lifts the foot)
      // (measured, ball rolled across / at him / jogging / chasing: releases connect
      // from ~0.06 s before to ~0.09 s after 0.085 - centred on 0.07, green ±0.05)
      lead = 0.07; fwd = 0.35; out = 0; down = th.y - 0.15; yScale = 0.5; before = 0.05; after = 0.055;
    } else {
      const hip = P.pose['hip' + leg], x0 = hip.x, o0 = sgn * hip.z;
      const side = clamp((o0 - 0.35) / 0.5, 0, 1);
      const peak = Math.max(this.trigPeak?.[leg] ?? 0, 0.15);
      const power = peak < SNAP_GENTLE ? lerp(0.2, KICK_TAP_POWER, peak / SNAP_GENTLE) : lerp(KICK_TAP_POWER, 1, this.charge?.[leg] ?? 0);
      const dur = lerp(THROUGH_TIME[0], THROUGH_TIME[1], power);
      const kneeAt = lerp(clamp(0.5 - 0.5 * x0, 0, 0.5), SIDE_KNEE_AT, side);
      const windup = peak >= SNAP_GENTLE && P.kneeAngle(leg) > CHAMBER_KNEE ? CHAMBER_WINDUP : 0;
      lead = windup + kneeAt * dur + 0.025 - 0.02 * side + 0.1 * clamp(-x0 / 0.8, 0, 1);   // (side: tested best ~0.02 s later)
      fwd = lerp(0.2, 0.05, side); out = 0.5 * side; down = lerp(0.52, 0.2, side);
    }
    // (measured: the best release is ~CUE_EARLY before this estimate. The ring
    // allows for your reaction itself - deliveries.updateCue, `ts` below)
    lead = Math.max(0, lead + CUE_EARLY);
    // (vel: you're moving - by the time the foot strikes it's further on; user: "if
    // your body and momentum shifts... the circle's position and timing might have to shift")
    const pv = P.parts.pelvis.body.linvel();
    return { lead, before, after, ts: this.timeScale ?? 1, yScale, vel: { x: pv.x, y: 0, z: pv.z }, point: { x: th.x + F.x * fwd + R.x * sgn * out, y: th.y - down, z: th.z + F.z * fwd + R.z * sgn * out } };
  }

  // a kick being struck, through its whole sweep (user: scissor / flying volleys
  // 'quite consistently delayed': the lift ended after KICK_RUSH, ~0.12 s, but a leg
  // swinging up from hanging takes the follow-through's 0.16-0.3 s - the rest of it
  // played in slow-mo, up to ~0.8 s real at 50% speed)
  get strikeRush() {
    // (back to KICK_RUSH only - user: lifting it for the whole follow-through,
    // with the game speed too, made time lurch faster on every release; the
    // real delay was a bug, see the catch-all in step)
    for (const s of Object.values(this.snap ?? {})) if (s && s.time > 0 && s.elapsed - s.windup < KICK_RUSH) return true;
    return false;
  }
  get kickRush() {
    if (this.strikeRush) return true;
    // (and an R1 leg being moved quickly: in slow-mo a fast push to get the leg
    // out took ~4x as long in real time - "incredibly unresponsive", user)
    // (it used to last only while the stick moved, ~0.18 s real: the rest of the
    // raise played in deep slow-mo - near the ball 'it takes like a second', user)
    if (this.layer === 'legs') for (const sw of Object.values(this.legSwing ?? {})) if (sw?.fresh && sw.rate > LEGS_RUSH_RATE) { this.legRush = LEGS_RUSH_HOLD; this.legRushMax = LEGS_RUSH_MAX; return true; }
    // (...and on until the pushed leg's foot is really up - a stick pressed a
    // moment before / after R1 took ~0.2 s of game time to lift, longer than the
    // fixed hold, and the end of it played in slow-mo: user "quick press of R1
    // and right stick right are sometimes still slow")
    if (this.layer === 'legs' && this.legRushMax > 0) {
      for (const leg of ['L', 'R']) {
        const sw = this.legSwing?.[leg];
        if (sw?.fresh && sw.mag > 0.5 && this.player.parts['foot' + leg].body.translation().y < LEGS_RUSH_FOOT_UP) return true;
      }
    }
    if (this.layer === 'legs' && this.legRush > 0) return true;
    // (user: "sometimes reactions are still slow to my button presses" - near the
    // ball the slow-mo stretched a header flick and a jump's take-off to ~1 s real;
    // the press has to show at once, the slow-mo comes back after)
    if (this.headerSnap > 0 || this.jumpTimer > 0) return true;
    return false;
  }

  // Foot clearance for a kick: the most the knee may straighten (towards
  // `target`) without the ankle passing below FOOT_CLEAR on the way - the shin
  // swings through its lowest point as it passes under the knee, so the thigh
  // has to be up in front first (from the thigh's real angle, so it holds when
  // leaning / mid-air too). A foot already lower than that may stay level.
  kneeClear(leg, target, running = false) {
    const P = this.player, th = P.parts['thigh' + leg].body;
    const q = th.rotation(), c = th.translation(), w = th.angvel();
    const Q = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const U = new THREE.Vector3(0, 1, 0).applyQuaternion(Q), F = new THREE.Vector3(0, 0, 1).applyQuaternion(Q);
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(Q);   // knee axis (+ = thigh swinging forward)
    const hipY = c.y + THIGH_TO_KNEE * U.y;
    // ankle height with the thigh swung on by d and the knee at k (leg geometry
    // from the thigh's real orientation, so leaning / mid-air are included)
    const ankleY = (d, k) => hipY - 2 * THIGH_TO_KNEE * (Math.cos(d) * U.y + Math.sin(d) * F.y)
      - SHIN_LEN * (Math.cos(d + k) * U.y + Math.sin(d + k) * F.y);
    const kc = P.kneeAngle(leg);
    // (how fast the knee is straightening: a whipping knee carries on past its
    // target, so brake it early)
    this.kneePrev ??= {};
    const kRate = this.kneePrev[leg] != null && this.lastDt > 0 ? (kc - this.kneePrev[leg]) / this.lastDt : 0;
    this.kneePrev[leg] = kc;
    if (target <= kc) return target;      // folding: always fine
    // (a foot still on the grass is holding him up, not swinging: holding that
    // knee bent sank him onto it - fell in 12 of 32 one-leg tests)
    // (nor with no foot down at all on the ground - he's sinking and the leg
    // straightening is what catches him: holding it folded he went down in 12/32)
    const gr = P.groundedFeet();
    // (running kicks (MOVE) are the exception: between strides both feet are off
    // the grass all the time and the run holds him up - with the check off there
    // the knee whipped straight under him and the toe dug in, ~half of all
    // running kicks - user: "he's still kicking the ground when you kick and run")
    if (gr.includes(leg) || (!running && !P.airborne && !gr.includes(leg === 'L' ? 'R' : 'L'))) return target;
    // (the thigh is still swinging forward: the bent leg sweeps the foot down
    // through the bottom as it comes - look ahead along its swing)
    const ahead = clamp((w.x * X.x + w.y * X.y + w.z * X.z) * KNEE_CLEAR_AHEAD, 0, 0.6);
    // (a running kick is at a ball on the grass: the boot only has to skim it, not clear volley height)
    const floor = Math.min(running ? RUN_FOOT_CLEAR : FOOT_CLEAR, ankleY(0, kc) - 0.01);
    const clear = (k) => { for (let d = 0; d <= ahead + 1e-6; d += 0.1) if (ankleY(d, k) < floor) return false; return true; };
    let ok = kc;
    for (let k = kc; ; k = Math.min(target, k + 0.05)) {
      if (!clear(k)) break;
      ok = k;
      if (k >= target) break;
    }
    if (ok >= target) return ok;
    // (not clear all the way yet: stay folded and whip all at once when it is -
    // opening part-way dropped the foot to the grass, where it stalled ~0.1 s)
    if (ok < target - KNEE_CLEAR_PART) ok = kc;
    return ok - Math.max(0, kRate) * KNEE_BRAKE_AHEAD;
  }

  // Kicking in the air: keep the trunk (hips, chest, head) turning the way it
  // was when the kick was let go, so the strike is just the leg - the thigh
  // flicking through no longer jerks the whole body round (overhead kicks)
  // (the joint solver hands the reaction to the trunk inside the physics step,
  // so this runs AFTER world.step - see postStep - and the leg takes it instead)
  holdTrunk(snap) {
    if (!snap.trunk) return;
    this.trunkHold = snap.trunk;
  }

  // In goal (user's scheme v4): L1 + left stick = LEAN that way, in the plane of his
  // chest (sideways + up / down as you see him, never forward / back), from the ankles,
  // down on the stick = lower (knees bend: `low`); X while leaning = the spring, bigger
  // the longer X is held (KC_*); a full lean held without X tips him over a little way.
  // Then the flight (KS_*). s = this step's input, sticks screen-relative (= world x, z).
  // Returns the lean while leaning ({ x, z } world sideways part, low 0..1, x held) or null.
  keeperSaveStep(s, dt) {
    const P = this.player, real = this.realDt(dt), m = Math.min(1, Math.hypot(s.lx, s.ly));
    const ks = this.ks ??= { push: null, fly: 0, cool: 0, coil: null };
    ks.cool = Math.max(0, ks.cool - real);
    const ready = !P.airborne && !this.inJump && !(this.jumpTimer > 0) && !this.down && !(this.getUp > 0) && !this.dive
      && !ks.push && ks.fly <= 0 && ks.cool <= 0;
    const go = (dx, dz, hs, up, sp, setUp = false, low = false) => {
      ks.low = +low;   // (0..1 how low: the knees stay that folded all the way - KD_LEGS; straightening out of the squat sprang him back up)
      // (the spring SETS the upward speed: leaning hard he's already falling a little,
      // which ate a high dive's lift)
      const cm = P.centreOfMass().vel;
      const vy = setUp ? Math.max(0, up - cm.y) : up;
      // (user: "diving a bit imprecise especially when you're already side stepping"):
      // the dive SETS his speed along the ground - what he already has along the dive
      // is kept (up to KC_KEEP_MAX), drift the other way / towards the pitch is cancelled
      let tx, tz;
      if (hs > 0) { const keep = Math.max(0, Math.min(KC_KEEP_MAX, cm.x * dx + cm.z * dz)); tx = dx * (hs + keep); tz = dz * (hs + keep); }
      else { tx = cm.x * KC_KEEP_UP; tz = cm.z * KC_KEEP_UP; }
      // tipping that way = spin about up × dir - also SET, not added: a shuffle leaves him
      // toppling the way he was going, which carried a dive back against it (a tap dive
      // the other way out of a shuffle still went 1.4 m the shuffle's way)
      const F = { x: -Math.sin(this.heading), z: -Math.cos(this.heading) };
      let rx = 0, rz = 0, ms = 0;
      for (const part of Object.values(P.parts)) { const w = part.body.angvel(), pm = part.body.mass(); rx += w.x * pm; rz += w.z * pm; ms += pm; }
      const roll = ms > 0 ? (rx * F.x + rz * F.z) / ms : 0;
      ks.push = { left: KS_TIME, vx: tx - cm.x, vy, vz: tz - cm.z, wx: dz * sp - roll * F.x, wz: -dx * sp - roll * F.z };
      // (committed: keeperFlight keeps the dive's speed and tip while the feet are still on the grass)
      // - only when he was moving against the dive: on standing up-diagonal taps it tipped him over short)
      const pq = P.parts.pelvis.body.rotation();
      const leanTo = 2 * (pq.x * pq.y - pq.w * pq.z) * dx + 2 * (pq.y * pq.z + pq.w * pq.x) * dz;   // pelvis up · dive direction
      ks.dir = hs > 0 && (cm.x * dx + cm.z * dz < -KS_COMMIT.against || leanTo < -KS_COMMIT.leanAway) ? { x: dx, z: dz, v: Math.hypot(tx, tz), w: sp, t: 0 } : null;
      // (and no more than that: the legs straightening out of the crouch added their own push on top - hips 1.86 m on a straight-up spring vs 1.44 for a jump)
      ks.capVy = setUp ? up : null; ks.capT = KS_CAP_TIME;
      ks.fly = KS_FLY; ks.tilt = KS_TILT; ks.prevTilt = null; this.airMoved = true; this.crouch = 0; this.fallSpring = null; this.glide = null;
      ks.coil = null;
    };
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
    const right = { x: ch, z: -sh };   // his right (world)
    // the stick in his chest plane: bx = his right, v = up the screen (= up)
    const chest = (x, y) => { const d = Math.hypot(x, y) || 1; return { bx: (ch * x - sh * y) / d, v: -(sh * x + ch * y) / d }; };
    // (user, 2026-12-07: "low dives and high dives all integrated nicely so it felt like
    // there was no clear distinction"): ONE dive, every part a smooth curve of the stick's
    // angle in his chest plane (s = sin of it: -1 straight down .. 0 flat .. 1 straight up)
    // and the power. Mapped before: lift jumped 1.2 -> 3.1 m/s between flat and 10° up
    // (an ^0.6 on the up share: full dives 3.8 m flat, 5.1 m at 10°), and a steep-down
    // stick went further than a down-diagonal one (a minimum sideways share for low dives).
    //   lift  = KC_LIFT (a + b·s − c·s²: ~0.3 straight down, 2.6 flat, 3.8 straight up) × power share
    //   along = KC_H by power × (down: KC_ALONG_DOWN + (1 − it)·cos; up: cos) - a low dive
    //           still goes out, less far; straight up none
    //   tip   = KC_SPIN × (down: 1 + KC_TIP_DOWN·|s|, up: 1 − KC_TIP_UP·s) - low = over quicker
    //   all three fade in with the sideways share (KC_SIDE_FADE) so straight up / down has no seam
    const spring = (c, pw) => {
      const { bx, v } = chest(c.x, c.y);
      const s = Math.max(-1, Math.min(1, v)), co = Math.sqrt(Math.max(0, 1 - s * s)), sg = Math.sign(bx) || 1;
      const sideK = Math.min(1, Math.abs(bx) / KC_SIDE_FADE);
      const ease = sideK * sideK * (3 - 2 * sideK);
      const along = s < 0 ? KC_ALONG_DOWN + (1 - KC_ALONG_DOWN) * co : co;
      // (career keeper upgrades: A.keeperDive further, A.jumpPower higher)
      const hs = (KC_H[0] + KC_H[1] * pw) * along * ease * (A.keeperDive ?? 1);
      const up = Math.min(KC_UP_MAX * A.jumpPower, (KC_LIFT[0] + KC_LIFT[1] * s - KC_LIFT[2] * s * s) * (KC_LIFT_TAP + (1 - KC_LIFT_TAP) * pw) * A.jumpPower);
      const sp = KC_SPIN[0] * (s < 0 ? 1 - KC_TIP_DOWN * s : 1 - KC_TIP_UP * s) * ease;
      go(right.x * sg, right.z * sg, hs, up, sp, true, Math.max(0, -s));
      ks.tilt = KS_TILT - KS_TILT_UP * Math.max(0, s);   // how far over the spring tips him - then the roll stops (no side flips)
    };
    // ---- X (knees bend) + left stick = coiled that way (L1 + stick leans the same) ----
    // (user: "holding X should bend his knees and then moving the left stick round
    // should get him ready to spring in any direction") X with the stick in the middle
    // is a plain jump; pushed, he leans that way from the ankles in the crouch.
    const leanOn = s.body && !s.legs && m > KL_STICK;   // (user: without L1 X + stick is a jump - the shuffle hop - never a dive)
    if (!ks.coil && leanOn && ready && P.headHeight > KEEPER_UPRIGHT_HEAD) ks.coil = { x: s.lx, y: s.ly, m, xT: s.jump ? this.crouch * KC_FULL : 0, fullT: 0, wasX: false };   // (X already held: its charge so far counts)
    const c = ks.coil;
    // (tried and scrapped: stepping the near foot out into the dive - user: "looks so
    // unnatural", dive like a normal person.) (Planting into the lean stops him: carrying a shuffle into the crouch, he
    // toppled over the way he'd been going before X was let go - dives out of a shuffle
    // went anywhere from 3 m the right way to the wrong way). On the grass while leaning:
    // speed against the lean / towards the pitch is braked, along it kept up to
    // KC_KEEP_MAX, and toppling away from the lean is damped
    if (c && !P.airborne) {
      const cv = chest(c.x, c.y), k = Math.min(1, COIL_BRAKE * dt), cm = P.centreOfMass().vel;
      let dx = 0, dz = 0;
      if (Math.abs(cv.bx) > 0.3) { const sg = Math.sign(cv.bx); dx = right.x * sg; dz = right.z * sg; }
      const along = cm.x * dx + cm.z * dz, keep = Math.max(0, Math.min(KC_KEEP_MAX, along));
      P.addVelocity({ x: ((keep - along) * dx - (cm.x - along * dx)) * k, y: 0, z: ((keep - along) * dz - (cm.z - along * dz)) * k });
      // (weight onto the near foot, user: low and high dives one mechanism): the chest
      // bending down that side shoved the hips ~0.12-0.18 m the other way, so low taps
      // sprang from behind and went short (1.3 m vs 2.2 either side of 50° down). The
      // hips are eased to KL_SHIFT that side of the feet's middle (× the sideways share)
      if (dx || dz) {
        const fl = P.parts.footL.body.translation(), fr = P.parts.footR.body.translation(), pv = P.parts.pelvis.body.translation();
        const off = (pv.x - (fl.x + fr.x) / 2) * dx + (pv.z - (fl.z + fr.z) / 2) * dz;
        const want = KL_SHIFT * Math.min(1, Math.abs(cv.bx) / KC_SIDE_FADE);
        if (off < want) { const v = Math.min(KL_SHIFT_MAX, (want - off) * KL_SHIFT_RATE) * k; P.addVelocity({ x: dx * v, y: 0, z: dz * v }); }
      }
      if (dx || dz) {
        let wx = 0, wz = 0, ms = 0;
        for (const part of Object.values(P.parts)) { const w = part.body.angvel(), pm = part.body.mass(); wx += w.x * pm; wz += w.z * pm; ms += pm; }
        const tip = (wx * dz - wz * dx) / ms;   // spin tipping him towards the lean (+) or away (-)
        if (tip < 0) P.addSpin(new THREE.Vector3(dz, 0, -dx).multiplyScalar(-tip * Math.min(1, COIL_ROLL_BRAKE * dt)));
        // (and no further over than COIL_TILT while coiled: a long X hold toppled him
        // while it charged - head 0.6 m by the release 10° down vs 0.9 at 5°, so full
        // low dives went 3.2 m vs 4.2 - a cliff, not a slope. Past it the tip towards
        // the lean and the drift along it (over COIL_DRIFT) are braked: he stays
        // coiled on his feet until X is let go.) Not before the lean has had time to go.
        const pq = P.parts.pelvis.body.rotation();
        const toward = 2 * (pq.x * pq.y - pq.w * pq.z) * dx + 2 * (pq.y * pq.z + pq.w * pq.x) * dz;
        const over = (toward - Math.sin(COIL_TILT)) / 0.1;
        if (over > 0) {
          const kk = Math.min(1, over) * Math.min(1, COIL_ROLL_BRAKE * dt);
          if (tip > 0) P.addSpin(new THREE.Vector3(dz, 0, -dx).multiplyScalar(-tip * kk));
          const al = P.centreOfMass().vel; const a2 = al.x * dx + al.z * dz;
          if (a2 > COIL_DRIFT) P.addVelocity({ x: -dx * (a2 - COIL_DRIFT) * kk, y: 0, z: -dz * (a2 - COIL_DRIFT) * kk });
        }
      }
    }
    if (c) {
      if (m > 0.2) { c.x = s.lx; c.y = s.ly; c.m = m; }
      const xHeld = s.jump;
      if (xHeld) c.xT += real;
      if (P.airborne || this.down || this.getUp > 0 || s.legs) { ks.coil = null; this.crouch = 0; }
      else if (xHeld && m < 0.15 && !s.body) ks.coil = null;   // stick back to the middle: just a jump again (the crouch stays)
      else if (c.xT > 0 && !xHeld) {
        // let go of X: spring along the lean - a tap a little way, a long hold a full dive
        spring(c, KC_MIN + (1 - KC_MIN) * Math.min(1, c.xT / KC_FULL));
      } else if (!s.body) { ks.coil = null; if (!xHeld) this.crouch = 0; }   // let go of L1: no dive (X still held = a plain jump)
      else {
        const cv = chest(c.x, c.y);   // (never for an upward lean: leaning to the top corner and then pressing X tipped him over at no power first)
        c.fullT = !xHeld && c.m > KL_FULL && Math.abs(cv.bx) > 0.3 && cv.v < 0.2 ? c.fullT + real : 0;
        if (c.fullT > KL_TIP_AFTER) {   // leaned right over: a little fall that way, no lift
          spring(c, 0);   // (the same dive at no power)
        }
      }
    }
    if (!ks.coil) return null;
    const { bx, v } = chest(ks.coil.x, ks.coil.y);
    const k = Math.min(1, ks.coil.m);
    return { x: ch * bx * k, z: -sh * bx * k, low: Math.max(0, -v) * k, held: !!s.jump, bx };
  }

  // the flight after a keeper's spring: tipping (rolled aside, the push), then flattened
  // out, and kept in the goal's plane - no twisting round towards / away from the pitch
  keeperFlight(dt) {
    const ks = this.ks, P = this.player;
    if (!ks) return;
    if (ks.push) {
      const f = ks.push, share = Math.min(1, dt / Math.max(dt, f.left));
      P.addVelocity({ x: f.vx * share, y: f.vy * share, z: f.vz * share });
      P.addSpin(new THREE.Vector3(f.wx * share, 0, f.wz * share));
      for (const k of ['vx', 'vy', 'vz', 'wx', 'wz']) f[k] *= 1 - share;
      if ((f.left -= dt) <= 1e-6) ks.push = null;
    }
    // (a dive against a shuffle stalled ~1 in 5 times - feet still on the grass, the legs
    // ate the tip and he skated along upright, or the shuffle's way): until he's tipped
    // KS_COMMIT.tilt towards the dive (or KS_COMMIT.time is up / the feet are off), the
    // dive's speed along the ground and its tip are kept up to KS_COMMIT.v / .w of the push
    const d = ks.dir;
    if (d && !ks.push && ks.fly > 0 && (d.t += dt) < KS_COMMIT.time && P.groundedFeet().length) {
      const q = P.parts.pelvis.body.rotation();
      const toward = 2 * (q.x * q.y - q.w * q.z) * d.x + 2 * (q.y * q.z + q.w * q.x) * d.z;   // pelvis up · dive direction
      if (toward < Math.sin(KS_COMMIT.tilt)) {
        const k = Math.min(1, KS_COMMIT.rate * dt), v = P.centreOfMass().vel, along = v.x * d.x + v.z * d.z;
        if (along < d.v * KS_COMMIT.v) P.addVelocity({ x: d.x * (d.v * KS_COMMIT.v - along) * k, y: 0, z: d.z * (d.v * KS_COMMIT.v - along) * k });
        let rx = 0, rz = 0, ms = 0;
        for (const part of Object.values(P.parts)) { const w = part.body.angvel(), pm = part.body.mass(); rx += w.x * pm; rz += w.z * pm; ms += pm; }
        const r = ms > 0 ? (rx * d.z - rz * d.x) / ms : 0, want = d.w * KS_COMMIT.w;   // tip rate about (dz, 0, -dx)
        if (r < want) P.addSpin(new THREE.Vector3(d.z * (want - r) * k, 0, -d.x * (want - r) * k));
      }
    }
    if (ks.capT > 0 && ks.capVy != null) {
      ks.capT -= dt;
      const vy = P.centreOfMass().vel.y;
      if (!ks.push && vy > ks.capVy) P.addVelocity({ y: ks.capVy - vy });
    }
    if (ks.fly > 0) {
      ks.fly -= dt; this.airMoved = true;
      // (user: "the dive needs to carry through the momentum, not just freeze in the
      // air") nothing steers the flight any more - no facing fix, no stopping the tip
      // once flat, no landing damping: he flies and lands on what the push gave him.
      // Only a gentle hold against twisting OUT of the goal's plane (chest rolling to face
      // the sky / the grass, drifting towards / away from the pitch); the roll of the
      // dive itself is left alone, never slowed or stopped.
      const F = new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
      let wx = 0, wy = 0, wz = 0, ms = 0;
      for (const part of Object.values(P.parts)) { const w = part.body.angvel(), pm = part.body.mass(); wx += w.x * pm; wy += w.y * pm; wz += w.z * pm; ms += pm; }
      if (ms > 0 && ks.fly > 0) {
        const w = new THREE.Vector3(wx / ms, wy / ms, wz / ms);
        const off = w.clone().addScaledVector(F, -w.dot(F));
        const tq = P.parts.torso.body.rotation();
        const chest = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(tq.x, tq.y, tq.z, tq.w));
        const fix = chest.clone().cross(F).multiplyScalar(KS_FACE);
        fix.addScaledVector(F, -fix.dot(F));
        const k = Math.min(1, KS_STEADY * dt);
        P.addSpin(fix.sub(off).multiplyScalar(k));
        // the roll stops where the spring said (only while it's still tipping him further)
        const pq = P.parts.pelvis.body.rotation(), tilt = Math.acos(clamp(1 - 2 * (pq.x * pq.x + pq.z * pq.z), -1, 1));
        const along = w.dot(F), rising = ks.prevTilt != null && tilt > ks.prevTilt;
        ks.prevTilt = tilt;
        const over = clamp((tilt - (ks.tilt ?? KS_TILT) + KS_TILT_EASE) / KS_TILT_EASE, 0, 1);
        if (rising && over > 0 && !ks.push) P.addSpin(F.clone().multiplyScalar(-along * over * Math.min(1, KS_ROLL_STOP * dt)));
        const v = P.centreOfMass().vel, vf = v.x * F.x + v.z * F.z;
        P.addVelocity({ x: -k * vf * F.x, y: 0, z: -k * vf * F.z });
      }
      if (ks.fly <= 0) ks.cool = KS_COOL;
    }
  }

  // Called by main.js right after each world.step
  postStep() {
    const hold = this.trunkHold;
    this.trunkHold = null;
    if (!hold) return;
    for (const [n, w0] of Object.entries(hold)) {
      const b = this.player.parts[n].body, w = b.angvel();
      b.setAngvel({ x: lerp(w.x, w0.x, AIR_KICK_STEADY), y: lerp(w.y, w0.y, AIR_KICK_STEADY), z: lerp(w.z, w0.z, AIR_KICK_STEADY) }, true);
    }
  }

  // out: + = leg opens outwards, stickY: stick Y (up is negative), trigger: knee bend
  // swingTo: MOVE (easy) kicks swing the whole leg through instead of the snap
  manualLeg(leg, out, stickY, trigger, t, swingTo = null) {
    const p = this.player.pose;
    // (R1 legs follow the stick quicker, to adjust a volley at the last moment)
    if (swingTo == null && this.layer === 'legs') t = Math.min(1, t * LEGS_QUICK.lerp);
    const sign = leg === 'R' ? 1 : -1;
    const rawStick = Math.hypot(out, stickY);   // (the thumb's real push, before the latch below)
    if (swingTo == null) trigger = this.volleyTiming(leg, trigger);
    // While the trigger is squeezed the leg stays where you last pushed it:
    // let go of the stick and it doesn't drop back - the kick goes from there.
    // (pushing the stick still moves it, so a swing-and-release volley works)
    if (swingTo == null) {
      this.legLatch ??= {}; this.legLast ??= {};
      // (incl. the very step the trigger is let go - the strike starts after this)
      if (trigger > 0.1 || this.snap?.[leg]?.time > 0 || (this.trigPeak?.[leg] ?? 0) > 0.15) {
        // (thumb off the stick at the same moment as the press: start from where
        // the leg was pushed a moment ago)
        if (!this.legLatch[leg] && Math.hypot(out, stickY) <= 0.3 && this.legLast[leg]?.age < LATCH_RECENT) this.legLatch[leg] = { out: this.legLast[leg].out, stickY: this.legLast[leg].stickY };
        // (a thumb coming off the stick shrinks it towards the middle over a few
        // frames - that's letting go, not a new position: only a push as big as
        // before, or in a new direction, moves the latched leg)
        const L = this.legLatch[leg], m = Math.hypot(out, stickY);
        const lm = L ? Math.hypot(L.out, L.stickY) : 0;
        const newDir = L && lm > 0.3 && m > 0.3 && (out * L.out + stickY * L.stickY) / (m * lm) < Math.cos(0.5);
        if (!L || (m > 0.3 && (m >= 0.85 * lm || newDir))) this.legLatch[leg] = { out, stickY };
        else ({ out, stickY } = L);
      } else {
        this.legLatch[leg] = null;
        // remember the last real push (and how long ago, in real time)
        const rd = this.lastDt / Math.max(0.3, this.timeScale ?? 1);
        if (Math.hypot(out, stickY) > 0.5) this.legLast[leg] = { out, stickY, age: 0 };
        else if (this.legLast[leg]) this.legLast[leg].age += rd;
      }
    }
    const fwd = -stickY;
    const mag = Math.min(1, Math.hypot(out, fwd));

    // With the knee bent (trigger held) the leg can go much further behind and
    // across the body, and the thigh twists so the heel / shin leads:
    // sweep the stick round for a roundhouse, back + across for a scorpion / heel flick.
    const bent = clamp((trigger - 0.2) / 0.6, 0, 1);
    const backMax = lerp(HIP_BACK, HIP_BACK_BENT, bent);
    const inMax = lerp(HIP_IN, HIP_IN_BENT, bent);
    const flex = A.flexibility;
    const pitch = (fwd > 0 ? fwd * HIP_FWD : fwd * backMax) * flex;
    const abd = (out > 0 ? out * HIP_OUT : out * inMax) * flex;
    const hip = p['hip' + leg];
    // charging the kick draws the thigh back (ground kicks; less so for volleys)
    const charge = this.kickCharge(leg, trigger);
    const otherBusy = clamp(2 * (this.legSticks?.[leg === 'L' ? 'R' : 'L'] ?? 0), 0, 1);
    // (easy-mode swing kicks take a bigger backswing - the thigh draws well back)
    // (easy-mode swing kicks: the same backswing whatever the charge - reached
    // within ~0.2 s - so the foot always meets the ball the same way; the charge
    // only sets the power. LEGS-mode kicks cock further the longer you hold.)
    // (user: "the R2 hold shouldn't change the angle of his leg… that should be
    // entirely decided by the stick": with the leg's stick pushed, the trigger
    // only bends the knee and charges the kick - no thigh lift / draw-back, no
    // narrower opening, no twist. A full stick out with R2 used to pull the leg
    // forward and back in. With the stick left alone R2 still chambers.)
    const byStick = swingTo == null ? clamp((mag - 0.2) / 0.3, 0, 1) : 0;
    const cock = swingTo != null
      ? (trigger > 0.3 ? SWING_BACKSWING * Math.min(1, charge * 3) : 0)
      : COCK_HIP * charge * lerp(Math.max(0, -fwd), 1 - Math.max(0, fwd), otherBusy) * (1 - byStick);
    // (R1 / L1: a plain R2 - stick left alone - chambers the knee up in front,
    // ready to volley a ball coming at you; it used to draw the thigh back as
    // for a ground kick, and the foot whipped through just above the grass.
    // Take the leg back with the stick for that wind-up. Only with the other
    // leg free to stand on: with its stick pushed too the leg stays low as
    // before - lifting it high then fell in 20 of 32 tests.)
    // Targets, kept inside the range the hip motor holds steadily: past a
    // combined swing of ~HIP_SWING_MAX (forward + out together), or a bent,
    // twisted leg opened past HIP_OUT_BENT_MAX, the motor fights itself and the
    // whole body shakes (tested) - so the leg just stops at the edge of its range.
    // Chamber: squeezing the trigger lifts the thigh as the knee folds (the
    // foot comes up off the grass, ready to kick) instead of bending the leg
    // into a squat. Less so when the leg is taken back (that's a wind-up).
    // (stick left alone: the knee comes up higher - a volley chamber, so the
    // shin whips through at the ball's height and clears the grass at once)
    // (the release step itself still counts as chambered - the strike starts
    // from here, and dropping the thigh on that step lowered the whole kick)
    const trigC = (this.trigPeak?.[leg] ?? 0) > 0.15 ? Math.max(trigger, this.trigPeak[leg]) : trigger;
    const chamber = swingTo == null ? trigC * (CHAMBER_HIP * (1 - Math.max(0, -fwd)) + CHAMBER_VOLLEY * Math.max(0, 1 - 2 * mag) * (1 - otherBusy)) * (1 - byStick) : 0;
    let tx = clamp(STANCE.hipX + pitch - cock + chamber, -1.5, 2.0);
    let tz = clamp(STANCE.hipZ + abd, -1.1, lerp(1.5, HIP_OUT_BENT_MAX, bent * (1 - byStick)));
    const swingMax = HIP_SWING_MAX;
    const swingNow = Math.hypot(tx, Math.max(0, tz));
    if (swingNow > swingMax) { const f = swingMax / swingNow; tx *= f; if (tz > 0) tz *= f; }
    hip.x = lerp(hip.x, tx, t);
    hip.z = lerp(hip.z, sign * tz, t);
    const twist = bent * (HIP_TWIST_OUT * Math.max(0, out) * (1 - byStick) - HIP_TWIST_IN * Math.max(0, -out) + HIP_TWIST_BACK * Math.max(0, -fwd));
    hip.y = lerp(hip.y, sign * twist, t);

    // A lifted leg straightens by itself; the trigger bends it. Holding the
    // trigger longer charges the kick: the leg cocks further back (thigh draws
    // back on a ground kick, knee folds tighter).
    // LEGS mode: the knee follows the hip naturally - a leg taken back bends
    // (heel up), it eases straight as it comes through under you and extends in
    // front - so stick back -> forward is a normal kicking swing.
    const swingKnee = fwd <= 0 ? -0.5 + 1.1 * fwd : (fwd < 0.4 ? lerp(-0.5, -0.15, fwd / 0.4) : -0.15);
    this.kneeBase[leg] = swingTo != null
      ? lerp(STANCE.knee, -0.15, mag)
      : lerp(STANCE.knee, swingKnee, Math.min(1, mag * 3));
    // (an easy-mode wind-up keeps a natural knee bend, so the foot comes
    // through just above the grass; LEGS mode folds the knee right up)
    let knee = this.kneeBase[leg] - trigger * 1.8 - COCK_KNEE * charge;
    // (R1: a leg pushed out / up while its foot is still on the grass picks the
    // foot up first, knee bending - with his weight on it, the straight leg
    // just shoved the whole body sideways for ~0.25 s before it could lift,
    // e.g. moving left then R1 + stick left: user "sometimes he takes a second")
    if (this.layer === 'legs' && swingTo == null && mag > 0.5 && !this.player.airborne
      && this.player.parts['foot' + leg].body.translation().y < PICKUP_FOOT_Y) {
      knee -= PICKUP_KNEE * Math.min(1, (mag - 0.5) / 0.35);   // (a half push stays low for ground balls)
    }

    // How fast the stick is moving this leg (stick units per REAL second,
    // smoothed): a quick, big push moves the leg faster (stronger muscles), and
    // letting go of the trigger mid-swing turns the strike into a volley with
    // the whole leg (see snapKick)
    if (swingTo == null) {
      this.legSwing ??= {}; this.prevLegStick ??= {};
      const prev = this.prevLegStick[leg] ?? { x: 0, y: 0 };
      const realDt = this.lastDt / Math.max(0.3, this.timeScale ?? 1);
      const inst = Math.hypot(out - prev.x, fwd - prev.y) / realDt;
      this.prevLegStick[leg] = { x: out, y: fwd };
      const old = this.legSwing[leg]?.rate ?? 0;
      const rate = lerp(old, inst, Math.min(1, realDt / 0.08));
      this.legSwing[leg] = {
        rate, fresh: true, tx, tz: sign * tz, pitch, mag, raw: rawStick, gap: Math.hypot(tx - hip.x, sign * tz - hip.z),
        boost: 1 + LEGS_FAST_BOOST * clamp(rate / LEGS_FAST_RATE, 0, 1) * mag,
      };
    }
    if (this.snapKick(leg, trigger, hip, swingTo)) return;
    p['knee' + leg] = lerp(p['knee' + leg], clamp(knee, -2.5, 0), t);

    // Ankle: keeps the foot flat while standing, points the toe (laces) when the leg is up
    const ankle = p['ankle' + leg];
    // (a leg swung up in front points its toe further: laces facing the ball)
    ankle.x = lerp(ankle.x, lerp(STANCE.ankleX, -0.4 - 0.3 * Math.max(0, fwd), mag), t);
    ankle.z = lerp(ankle.z, -sign * STANCE.hipZ * (1 - mag), t);
  }
}

// yaw of a body's forward (-Z) axis in the world, and an angle wrapped to -PI..PI
function fwdYaw(body) {
  const q = body.rotation();
  const x = -2 * (q.x * q.z + q.w * q.y), z = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return Math.atan2(-x, -z);
}
function wrapAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }

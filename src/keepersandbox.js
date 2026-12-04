// KEEPER SANDBOX (only on the dev server for now - user: "so I can test it out
// without Sam getting it"): you're in goal, a striker runs up and shoots, over
// and over. Try the hands (R1 + sticks, L2 / R2 gloves), dives (L1 lean + X),
// leg blocks (L2 / R2) and the star (both).
//
// A catch: both gloves closed (L2 and R2 squeezed, R1 held) round the ball,
// both within CATCH_R of it, and it isn't coming too fast for the difficulty.
// Then it's held to your chest until you let go of both, and rolled out.
import { launchVelocity } from './deliveries.js';
import { handPoints } from './keeperplayer.js';
import { BALL_R } from './ball.js';
import { WINGER_WINDUP } from './scramble.js';

export const KINDS = ['Mixed', 'Low', 'Mid height', 'High', 'At you', 'Penalty', 'Close range'];
// shot speeds (m/s) by difficulty: easy / medium / hard
const SPEEDS = [[12, 16], [16, 21], [20, 26]];
const CATCH_SPEED = [20, 15, 11];   // m/s at most (ball vs gloves) to hold on to it
const CATCH_R = 0.32;               // m from one glove to the ball's centre...
const CATCH_R2 = 0.45;              // ...and the other glove at most this far
const READY_TIME = 1.0;             // s on your line before the striker starts his run
const RESULT_WAIT = 1.6;            // s after the result before the next shot
const ROLL_OUT = 7;                 // m/s a caught ball is rolled out at
export const KEEPER_SPOT = 0.6;     // m in front of the goal line he starts

const rnd = (r, a, b) => a + (b - a) * r();
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class KeeperSandbox {
  // ctx: { world, ball, player, controller, wingers, goal: { z, halfW, h }, toast(t, s), sound }
  constructor(ctx) {
    Object.assign(this, ctx);
    this.kind = 0; this.n = 0; this.base = 1;
    this.tally = { shots: 0, saves: 0, catches: 0, goals: 0 };
    this.s = null;
  }

  // a new shot (n = which one: the same n is the same shot)
  setup(n = this.n) {
    this.n = n;
    this.release();
    this.onShot?.();   // (main.js: back on your line, facing out)
    const r = rng(this.base * 7919 + n * 104729 + this.kind * 31), G = this.goal;
    let kind = KINDS[this.kind];
    if (kind === 'Mixed') kind = KINDS[1 + Math.floor(r() * (KINDS.length - 1))];
    const pen = kind === 'Penalty', close = kind === 'Close range';
    const d = pen ? 11 : close ? rnd(r, 6, 8.5) : rnd(r, 12, 20);
    const ang = pen ? 0 : rnd(r, -0.6, 0.6);
    const spot = { x: Math.sin(ang) * d, z: G.z + Math.cos(ang) * d };
    // where in the goal it's going
    const kp = this.player.pelvisPos;
    let tx = rnd(r, -1, 1) * (G.halfW - 0.4), ty;
    if (kind === 'Low') ty = rnd(r, 0.12, 0.3);
    else if (kind === 'Mid height') ty = rnd(r, 0.7, 1.4);
    else if (kind === 'High') ty = rnd(r, 1.7, G.h - 0.25);
    else if (kind === 'At you') { tx = kp.x + rnd(r, -0.5, 0.5); ty = rnd(r, 0.3, 1.6); }
    else ty = rnd(r, 0.12, G.h - 0.3);
    const [lo, hi] = SPEEDS[this.difficulty ?? 0];
    const v = rnd(r, lo, hi) * (close ? 0.85 : 1);
    const target = { x: tx, y: ty, z: G.z };
    const dist = Math.hypot(target.x - spot.x, target.z - spot.z);
    this.s = { kind, spot, target, T: dist / v, speed: v, t: -READY_TIME, launched: false, result: '', resultT: 0, touched: false, caught: false, held: 0 };
    this.release();
    this.ball.place(spot.x, BALL_R, spot.z);
    // the striker: stands behind the ball, runs up and hits it
    const w = this.wingers.men[0];
    w.home = { x: spot.x, z: spot.z + 1.8, number: 9 };
    w.x = w.home.x; w.z = w.home.z; w.kick = -1;
  }

  // a ball held to your chest goes back to being a ball
  release(throwIt = false) {
    if (!this.holding) return;
    this.holding = false; this.controller.holding = false;
    this.ball.collider.setCollisionGroups(this.ballGroups);
    if (throwIt) {
      const h = this.controller.heading;
      this.ball.body.setLinvel({ x: -Math.sin(h) * ROLL_OUT, y: 1.5, z: -Math.cos(h) * ROLL_OUT }, true);
    }
  }

  // every physics step, after world.step
  step(dt) {
    const s = this.s;
    if (!s) return;
    s.t += dt;
    const w = this.wingers.men[0];
    // run-up, then the shot
    if (!s.launched && s.t >= -WINGER_WINDUP && w.kick < 0 && !s.ranUp) { this.wingers.runUp(0, s.spot, s.target); s.ranUp = true; }
    if (!s.launched && s.t < 0) this.ball.place(s.spot.x, BALL_R, s.spot.z);
    if (!s.launched && s.t >= 0) {
      s.launched = true; this.tally.shots++;
      const p0 = { x: s.spot.x, y: BALL_R, z: s.spot.z };
      const v0 = launchVelocity({ x: s.target.x - p0.x, y: s.target.y - p0.y, z: s.target.z - p0.z }, s.T);
      this.ball.place(p0.x, p0.y, p0.z, v0);
      this.sound?.kick?.(s.speed);
    }
    if (!s.launched) return;
    const b = this.ball.pos, bv = this.ball.vel;

    // touched by you (any part, hands included)?
    if (!s.touched && this.touchesPlayer()) {
      s.touched = true;
      const u = s.prevV ?? bv; s.hitV = Math.hypot(u.x, u.y, u.z); s.hitT = s.t;   // its pace as it reached you
    }

    // a catch: both gloves closed round it, not too fast
    const g = this.controller.gloves;
    if (!this.holding && !s.result && g && g.L > 0.5 && g.R > 0.5) {
      const hp = handPoints(this.player);
      const dL = Math.hypot(hp.L.x - b.x, hp.L.y - b.y, hp.L.z - b.z), dR = Math.hypot(hp.R.x - b.x, hp.R.y - b.y, hp.R.z - b.z);
      if (Math.min(dL, dR) < CATCH_R && Math.max(dL, dR) < CATCH_R2) {
        // judged on the ball's speed coming in (the step before: a ball already off your chest reads slow)
        const hv = this.player.parts.lowerArmL.body.linvel(), hv2 = this.player.parts.lowerArmR.body.linvel(), pv = s.prevV ?? bv;
        const rel = Math.max(s.hitT != null && s.t - s.hitT < 0.25 ? s.hitV : 0, ...[bv, pv].map((u) => Math.hypot(u.x - (hv.x + hv2.x) / 2, u.y - (hv.y + hv2.y) / 2, u.z - (hv.z + hv2.z) / 2)));
        s.lastCatchTry = rel;
        if (rel < CATCH_SPEED[this.difficulty ?? 0]) {
          this.holding = true; this.controller.holding = true; s.caught = true; s.touched = true;
          this.ballGroups = this.ball.collider.collisionGroups();
          this.ball.collider.setCollisionGroups(0);
          this.result('CAUGHT!', 'held on to it');
        } else if (!s.tooFast) { s.tooFast = true; this.toast?.('Too hot to hold', `${Math.round(rel * 3.6)} km/h - punch or parry that one`); }
      }
    }
    if (this.holding) {
      // into the chest, between the gloves
      const hp = handPoints(this.player), h = this.controller.heading, pv = this.player.parts.pelvis.body.linvel();
      this.ball.body.setTranslation({ x: (hp.L.x + hp.R.x) / 2 - Math.sin(h) * 0.06, y: (hp.L.y + hp.R.y) / 2, z: (hp.L.z + hp.R.z) / 2 - Math.cos(h) * 0.06 }, true);
      this.ball.body.setLinvel(pv, true);
      s.held += dt;
      // let go of both gloves: roll it out
      if (s.held > 0.4 && g && g.L < 0.15 && g.R < 0.15) this.release(true);
    }

    s.prevV = { x: bv.x, y: bv.y, z: bv.z };

    // how it ended (a goal is reported by main.js: conceded())
    if (!s.result) {
      const past = b.z < this.goal.z - BALL_R;
      const away = bv.z > 1 && s.touched;
      const slow = Math.hypot(bv.x, bv.z) < 1.5 && b.y < 0.3;
      if (past && !(Math.abs(b.x) < this.goal.halfW && b.y < this.goal.h)) this.result(s.touched ? 'SAVED!' : 'Wide', s.touched ? 'turned it round the post' : 'it missed');
      else if (s.touched && (away || slow) && s.t > 0.15) this.result('SAVED!', away ? 'kept it out' : 'smothered it');
      else if (!s.touched && slow && s.t > s.T + 0.5) this.result('Stopped', 'it never got there');
      else if (s.t > s.T + 4) this.result(s.touched ? 'SAVED!' : 'Missed', '');
    } else if (!this.holding && (s.resultT += dt) > RESULT_WAIT) this.setup(this.n + 1);
    else if (this.holding) s.resultT = 0;
  }

  result(what, sub) {
    const s = this.s;
    if (s.result) return;
    s.result = what;
    if (what === 'SAVED!') this.tally.saves++;
    if (what === 'CAUGHT!') { this.tally.saves++; this.tally.catches++; }
    this.toast?.(what, `${sub ? sub + ' · ' : ''}${Math.round(s.speed * 3.6)} km/h ${s.kind.toLowerCase()} · ${this.tally.saves} / ${this.tally.shots} kept out`);
  }
  // main.js: the ball went in
  conceded() {
    const s = this.s;
    if (!s || s.result) return;
    this.release();
    s.result = 'GOAL'; this.tally.goals++;
    this.toast?.('GOAL', `${s.touched ? 'got a touch, not enough' : 'beaten'} · ${Math.round(s.speed * 3.6)} km/h ${s.kind.toLowerCase()} · ${this.tally.saves} / ${this.tally.shots} kept out`);
  }

  touchesPlayer() {
    let hit = false;
    const handles = this.playerHandles ??= new Set(Object.values(this.player.parts).map((p) => p.collider.handle));
    this.world.contactPairsWith(this.ball.collider, (other) => {
      if (hit || !handles.has(other.handle)) return;
      this.world.contactPair(this.ball.collider, other, (m) => { if (m.numContacts() > 0) hit = true; });
    });
    return hit;
  }
}

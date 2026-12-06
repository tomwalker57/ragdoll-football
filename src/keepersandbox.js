// KEEPER SANDBOX (only on the dev server for now - user: "so I can test it out
// without Sam getting it"): you're in goal, a striker runs up and shoots, over
// and over. Try the hands (R1 + sticks, L2 / R2 gloves), dives (L1 lean + X),
// leg blocks (L2 / R2) and the star (both).
//
// A catch: both elbows squeezed (L2 and R2, R1 held) with the ball between the
// gloves (CATCH_R of the line joining them, gloves ≤ CATCH_SPAN apart), and it
// isn't coming too fast for the difficulty (pace at the first touch).
// Then it's held to your chest until you let go of both, and rolled out.
import { launchVelocity } from './deliveries.js';
import { handPoints } from './keeperplayer.js';
import { BALL_R } from './ball.js';
import { WINGER_WINDUP } from './scramble.js';

export const KINDS = ['Mixed', 'Low', 'Mid height', 'High', 'At you', 'Penalty', 'Close range'];
// shot speeds (m/s) by difficulty: easy / medium / hard
const SPEEDS = [[12, 16], [16, 21], [20, 26]];
const CATCH_SPEED = [20, 15, 11];   // m/s at most (ball vs gloves) to hold on to it
const CATCH_R = 0.22;               // m from the ball's centre to the line between the gloves...
const CATCH_SPAN = 0.85;            // ...with the gloves at most this far apart
const READY_TIME = 1.0;             // s on your line before the striker starts his run
const RESULT_WAIT = 1.6;            // s after the result before the next shot
const PARRY_E = 0.35;               // how much of its pace into the glove comes back off it
const DANGER_AT = 0.8;             // s after a parry it's judged (away from danger or not)...
const DANGER_LOOK = 0.5;            // ...from where it'll be this much later
const ROLL_OUT = 7;                // m/s a caught ball is rolled out at
export const KEEPER_SPOT = 0.6;     // m in front of the goal line he starts

const rnd = (r, a, b) => a + (b - a) * r();
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class KeeperSandbox {
  // ctx: { world, ball, player, controller, wingers, goal: { z, halfW, h }, toast(t, s), sound }
  constructor(ctx) {
    Object.assign(this, ctx);
    this.kind = 0; this.n = 0; this.base = 1;
    this.tally = { shots: 0, saves: 0, catches: 0, goals: 0, safe: 0 };
    this.s = null;
  }

  // a new shot (n = which one: the same n is the same shot)
  setup(n = this.n) {
    this.n = n;
    this.release();
    this.onShot?.();   // (main.js: back on your line, facing out)
    // shots off (D-pad ↓, user: "literally just practice diving and movement"): no
    // shot, the ball and the striker wait out on the pitch
    if (this.noShots) {
      this.s = null;
      this.ball.place(0, BALL_R, this.goal.z + 22);
      const w = this.wingers.men[0];
      w.home = { x: 0, z: this.goal.z + 24, number: 9 };
      w.x = w.home.x; w.z = w.home.z; w.kick = -1;
      return;
    }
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

    // off a glove: a braced hand. The light glove alone was just pushed back and the
    // ball carried on into the net, so the ball's incoming velocity (last step's) is
    // bounced off the glove's surface here: PARRY_E back along the contact, the rest kept.
    if (!s.parried && !this.holding) {
      const gl = this.gloveHit();
      if (gl) {
        const u = s.prevV ?? bv, c = gl.translation();
        let nx = b.x - c.x, ny = b.y - c.y, nz = b.z - c.z; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const vn = u.x * nx + u.y * ny + u.z * nz;
        if (vn < 0) {
          s.parried = true;
          const k = (1 + PARRY_E) * vn;
          this.ball.body.setLinvel({ x: u.x - k * nx, y: u.y - k * ny, z: u.z - k * nz }, true);
        }
      }
    }

    // touched by you (any part, hands included)?
    if (!s.touched && this.touchesPlayer()) {
      s.touched = true;
      const u = s.prevV ?? bv; s.hitV = Math.hypot(u.x, u.y, u.z); s.hitT = s.t;   // its pace as it reached you
    }

    // a catch: both gloves closed round it, not too fast
    const g = this.controller.gloves;
    if (!this.holding && !s.result && g && g.L > 0.5 && g.R > 0.5) {
      const hp = handPoints(this.player);
      // the ball between the gloves: near the line from one to the other, the gloves not too far apart
      const ex = hp.R.x - hp.L.x, ey = hp.R.y - hp.L.y, ez = hp.R.z - hp.L.z, span = Math.hypot(ex, ey, ez);
      const u = Math.max(0, Math.min(1, ((b.x - hp.L.x) * ex + (b.y - hp.L.y) * ey + (b.z - hp.L.z) * ez) / (span * span || 1)));
      const off = Math.hypot(hp.L.x + ex * u - b.x, hp.L.y + ey * u - b.y, hp.L.z + ez * u - b.z);
      if (span < CATCH_SPAN && off < CATCH_R) {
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
    } else if (s.result === 'SAVED!' && s.safe == null && s.resultT > DANGER_AT) {
      // (user's keeper stars: 1 save it, 2 away from danger, 3 catch it) - where's the
      // parry going? A little ahead along its path, in the six-yard box or in front of
      // goal (to the penalty spot) is danger; out of play or out wide is safe.
      const G = this.goal, px = b.x + bv.x * DANGER_LOOK, pz = b.z + bv.z * DANGER_LOOK, d = pz - G.z;
      const danger = b.z > G.z && d > 0 && ((Math.abs(px) < G.halfW + 5.5 && d < 5.5) || (Math.abs(px) < G.halfW + 2 && d < 12));
      s.safe = !danger; if (s.safe) this.tally.safe++;
      this.toast?.(s.safe ? 'Away from danger' : 'Parried into danger', s.safe ? 'out of the danger area' : 'it\'s still in front of goal - push it wide or over');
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

  // the glove collider the ball is touching (ragdoll setGloves), or null
  gloveHit() {
    let hit = null;
    for (const gc of this.player.gloveColliders ?? []) {
      if (hit) break;
      this.world.contactPair(this.ball.collider, gc, (m) => { if (m.numContacts() > 0) hit = gc; });
    }
    return hit;
  }

  touchesPlayer() {
    let hit = false;
    const handles = new Set([...Object.values(this.player.parts).map((p) => p.collider.handle), ...(this.player.gloveColliders ?? []).map((c) => c.handle)]);
    this.world.contactPairsWith(this.ball.collider, (other) => {
      if (hit || !handles.has(other.handle)) return;
      this.world.contactPair(this.ball.collider, other, (m) => { if (m.numContacts() > 0) hit = true; });
    });
    return hit;
  }
}

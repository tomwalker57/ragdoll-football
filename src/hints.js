// Contextual hints: watch what the player is doing and show one short tip
// at a time. A tip stays up for a moment after its cause goes away so it can
// be read.
import * as THREE from 'three';

const LINGER = 2.5;      // seconds a hint stays after its condition stops
const LAYER_INTRO = 4;   // seconds of holding a layer button before its explainer stops showing

export class Hints {
  constructor(player, controller) {
    this.player = player;
    this.controller = controller;
    this.time = 0;
    this.hasWalked = false;
    this.hasKicked = false;
    this.hasJumped = false;
    this.layerTime = { upper: 0, body: 0 };
    this.current = null;
    this.lingerLeft = 0;
  }

  torsoLean() {
    // How far the torso leans relative to the way the player faces:
    // + = leaning back, - = leaning forward
    const r = this.player.parts.torso.body.rotation();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    const h = this.controller.heading;
    return up.x * Math.sin(h) + up.z * Math.cos(h);
  }

  // Returns the hint text to show (or '')
  update(s, dt) {
    this.time += dt;
    const p = this.player.pose;
    const layer = this.controller.layer;
    if (s.move && Math.hypot(s.lx, s.ly) > 0.3) this.hasWalked = true;
    if (layer === 'legs' && (p.hipL.x > 1.2 || p.hipR.x > 1.2 || p.hipR.z > 0.8 || p.hipL.z < -0.8)) this.hasKicked = true;
    if (s.jump) this.hasJumped = true;
    if (layer in this.layerTime) this.layerTime[layer] += dt;

    const fallen = this.player.headHeight < 0.7;
    const lean = this.torsoLean();
    const airborne = !this.player.touchingGround(); // leaning in the air is intended (scissor kicks)
    const deliberateLean = layer === 'upper' || layer === 'body';
    // Leg asked to swing high but the foot is still stuck on the grass
    const straightSwing = layer === 'legs' && !s.jump && ['L', 'R'].some((leg) =>
      p['hip' + leg].x > 1.2 && this.player.parts['foot' + leg].body.translation().y < 0.09);

    // Highest priority first
    const rules = [
      [fallen, "You're down! Press Options (or R) to get back up."],
      [layer === 'upper' && this.layerTime.upper < LAYER_INTRO,
        'UPPER BODY: left stick leans, right stick twists (sideways) and nods the head (up/down), L2/R2 raise the arms.'],
      [layer === 'body' && this.layerTime.body < LAYER_INTRO,
        'WHOLE BODY: left stick leans you from the ankles and hips (arch / pike in the air). Jump while leaning to rotate. Right stick turns you round.'],
      [lean > 0.3 && !airborne && !deliberateLean, 'Tipping backwards! Hold L1 (or Z) and push the left stick up to lean forward.'],
      [lean < -0.45 && !airborne && !deliberateLean, 'Leaning too far forward. Hold L1 (or Z) and pull the left stick back.'],
      [straightSwing, 'Foot stuck on the grass? Squeeze R2 / L2 to lift it, then swing and let go to strike.'],
      [!this.hasWalked && this.time < 20, 'Hold X (or Shift) + left stick to walk, right stick to turn. Let go of X to control your legs again.'],
      [this.hasWalked && !this.hasKicked && layer === 'legs',
        'Kick: hold R2, push the right stick up (or out to the side for a side volley), then let go of R2.'],
      [this.hasKicked && !this.hasJumped && layer === 'legs', 'Jump: tap Triangle (or Space) for a hop, hold it longer for a bigger jump.'],
      [this.hasJumped && this.layerTime.body === 0 && layer === 'legs',
        'Hold R1 (or C) for WHOLE BODY control: turn round, dive, or spin in the air.'],
      [this.hasJumped && this.layerTime.body > 0 && this.layerTime.upper === 0 && layer === 'legs',
        'Hold L1 (or Z) for UPPER BODY control: lean, twist, head the ball, use your arms.'],
    ];

    const active = rules.find(([cond]) => cond);
    if (active) {
      this.current = active[1];
      this.lingerLeft = LINGER;
      this.shownInLayer = layer;
    } else if (this.lingerLeft > 0 && this.shownInLayer === layer) {
      this.lingerLeft -= dt;
    } else {
      this.current = null;
    }
    return this.current || '';
  }
}

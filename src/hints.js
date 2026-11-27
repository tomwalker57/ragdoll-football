// Contextual hints: watch what the player is doing and show one short tip
// at a time. A tip stays up for a moment after its cause goes away so it can
// be read.
import * as THREE from 'three';

const LINGER = 2.5; // seconds a hint stays after its condition stops

export class Hints {
  constructor(player) {
    this.player = player;
    this.time = 0;
    this.hasWalked = false;
    this.hasKicked = false;
    this.current = null;
    this.lingerLeft = 0;
  }

  torsoLean() {
    // z of the torso's up vector: + = leaning back (player faces -Z), - = forward
    const r = this.player.parts.torso.body.rotation();
    return new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).z;
  }

  // Returns the hint text to show (or '')
  update(s, dt) {
    this.time += dt;
    const p = this.player.pose;
    if (s.move && Math.hypot(s.lx, s.ly) > 0.3) this.hasWalked = true;
    if (!s.move && (p.hipL.x > 1.2 || p.hipR.x > 1.2 || p.hipR.z > 0.8 || p.hipL.z < -0.8)) this.hasKicked = true;
    if (s.jump) this.hasJumped = true;

    const fallen = this.player.headHeight < 0.7;
    const lean = this.torsoLean();
    const airborne = this.player.groundedFeet().length === 0; // leaning in the air is intended (scissor kicks)
    // Leg asked to swing high but the foot is still stuck on the grass
    const straightSwing = !s.move && !s.jump && ['L', 'R'].some((leg) =>
      p['hip' + leg].x > 1.2 && this.player.parts['foot' + leg].body.translation().y < 0.09);

    // Highest priority first
    const rules = [
      [fallen, "You're down! Press Options (or R) to get back up."],
      [lean > 0.3 && !airborne, 'Tipping backwards! Hold R1 (or C) to lean forward into it.'],
      [lean < -0.4 && !airborne,'Leaning too far forward. Ease off R1, or tap L1 (or Z).'],
      [straightSwing, 'Foot stuck on the grass? Squeeze R2 / L2 to lift it, then swing and let go to strike.'],
      [!this.hasWalked && this.time < 20, 'Hold X (or Shift) + left stick to walk. Let go of X to control your legs again.'],
      [this.hasWalked && !this.hasKicked && !s.move,
        'Kick: hold R2, push the right stick up (or out to the side for a side volley), then let go of R2.'],
      [this.hasKicked && !this.hasJumped && !s.move, 'Jump: hold Triangle (or Space) to crouch, let go to spring up.'],
    ];

    const active = rules.find(([cond]) => cond);
    if (active) {
      this.current = active[1];
      this.lingerLeft = LINGER;
    } else if (this.lingerLeft > 0) {
      this.lingerLeft -= dt;
    } else {
      this.current = null;
    }
    return this.current || '';
  }
}

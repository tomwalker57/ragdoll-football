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
    if (!s.move && (p.hipL.x > 1.0 || p.hipR.x > 1.0)) this.hasKicked = true;

    const fallen = this.player.headHeight < 0.7;
    const lean = this.torsoLean();
    const straightSwing = !s.move && ['L', 'R'].some((leg) =>
      p['hip' + leg].x > 0.6 && p['knee' + leg] > -0.3 &&
      this.player.parts['foot' + leg].body.translation().y < 0.09);

    // Highest priority first
    const rules = [
      [fallen, "You're down! Press Options (or R) to get back up."],
      [lean > 0.3, 'Tipping backwards! Hold R1 (or C) to lean forward into it.'],
      [lean < -0.4, 'Leaning too far forward. Ease off R1, or tap L1 (or Z).'],
      [straightSwing, 'Your foot is stuck on the grass. Bend the knee first (R2 / L2), then swing the leg.'],
      [!this.hasWalked && this.time < 20, 'Hold X (or Shift) + left stick to walk. Let go of X to control your legs again.'],
      [this.hasWalked && !this.hasKicked && !s.move,
        'Kick: hold R2 to bend the right knee, push the right stick up, then let go of R2.'],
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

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
    this.layerTime = { body: 0, walk: 0 };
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
    if (layer === 'walk' && Math.hypot(s.lx, s.ly) > 0.3) this.hasWalked = true;
    if (layer === 'legs' && (p.hipL.x > 1.2 || p.hipR.x > 1.2 || p.hipR.z > 0.8 || p.hipL.z < -0.8)) this.hasKicked = true;
    if (s.jump) this.hasJumped = true;
    if (layer in this.layerTime) this.layerTime[layer] += dt;

    const fallen = this.player.headHeight < 0.7;
    const lean = this.torsoLean();
    const airborne = this.player.airborne; // leaning in the air is intended (scissor kicks)
    const c = this.controller;
    const deliberateLean = layer === 'body' || c.getUp > 0 || c.down || c.slide || c.dive;
    // Leg asked to swing high but the foot is still stuck on the grass
    const straightSwing = layer === 'legs' && !s.jump && ['L', 'R'].some((leg) =>
      p['hip' + leg].x > 1.2 && this.player.parts['foot' + leg].body.translation().y < 0.09);

    // first few deliveries: explain the flight line
    const dl = this.deliveries?.live;
    if (dl && dl !== this.lastDelivery) { this.lastDelivery = dl; this.deliveriesSeen = (this.deliveriesSeen ?? 0) + 1; }
    const deliveryTip = !!dl && !dl.touched && this.deliveries.easy && this.deliveriesSeen <= 3;

    // Highest priority first
    const rules = [
      [deliveryTip, `${this.deliveries?.situation.name}: follow the dashed line - meet the ball at the yellow ghost ball. It slows down as it arrives.`],
      [fallen, "You're down! Press △ (or G) to get back up."],
      [layer === 'body' && this.layerTime.body < LAYER_INTRO,
        'BODY: left stick leans your whole body any way (lean then jump to dive; in the air: dive / flip; while running you keep going and a big lean makes you fall that way - forward = dive, back = slide). Right stick = header / chest - flick it for power.'],
      [lean > 0.3 && !airborne && !deliberateLean, 'Tipping backwards! Hold L1 (or Z) and push the right stick up to lean forward.'],
      [lean < -0.45 && !airborne && !deliberateLean, 'Leaning too far forward. Hold L1 (or Z) and pull the right stick back.'],
      [straightSwing, 'Foot stuck on the grass? Squeeze R2 / L2 to lift it, then swing and let go to strike.'],
      [!this.hasWalked && this.time < 20, 'Left stick to run (push further to go faster). Point the right stick where you want to face. X to jump.'],
      [this.hasWalked && this.time < 45 && !this.hasKicked && layer === 'walk',
        'Hold R2 or L2 and let go to kick the ball. ○ puts the ball at your feet, □ plays a ball in (D-pad ↑ ↓ picks header / volley / overhead...).'],
      [this.hasWalked && !this.hasKicked && layer === 'walk' && this.controller.standing,
        'Hold R1 (or Shift) to control your LEGS. Kick: hold R2, push the right stick up, let go of R2.'],
      [this.hasKicked && !this.hasJumped && layer !== 'body', 'Jump: tap X (or Space) for a hop, hold it longer for a bigger jump - or run and jump.'],
      [this.hasJumped && this.layerTime.body === 0 && layer !== 'body',
        'Hold L1 (or Z) for BODY control: headers, leaning, and diving / flipping in the air.'],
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

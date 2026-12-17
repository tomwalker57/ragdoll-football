// Player attributes: every physical ability in one place, so a future
// character-customisation / upgrade system only has to change these numbers.
// Multipliers: 1.0 = the standard player. Speeds are in m/s.

export const DEFAULT_ATTRIBUTES = {
  // Muscle strength per body area (multiplies joint motor stiffness)
  strength: {
    legs: 1.0,   // hips, knees, ankles: holding positions, kicking, jumping
    core: 1.0,   // spine: leaning, heading power, staying upright
    neck: 1.0,
    arms: 1.0,
  },
  flexibility: 1.0,     // range of motion for legs and torso (higher volleys, deeper leans)
  kickPower: 1.0,       // how hard the shin snaps out when you release L2 / R2

  // Movement
  walkSpeed: 1.4,       // m/s at ~3/4 stick
  jogSpeed: 3.0,        // m/s at full stick, before momentum builds
  sprintSpeed: 5.0,     // m/s top speed after running straight for a while
  acceleration: 1.0,    // how quickly running momentum builds towards a sprint
  agility: 1.0,         // turning speed, and how much momentum survives a turn
  footwork: 0,          // 0..1: side steps / back steps closer to forward speed (career Agility upgrade)

  // Jumping
  jumpPower: 1.0,       // standing jump
  runningJumpPower: 1.0,// jump from a run (gets bigger the faster you go)

  // In goal
  keeperDive: 1.0,      // how far the keeper's spring carries him (career upgrades)
  keeperRecover: 1.0,   // how quickly he gets up off the grass (career upgrade)
  keeperAgility: 1.0,   // side steps / back steps in goal (career upgrade)

  // In the air
  airControl: 1.0,      // how fast you can build flips / rolls

  // Balance
  balance: 1.0,         // multiplies the balance assist's strength
};

// The live attributes used by the game (a copy, so upgrades can modify it)
export const ATTRIBUTES = structuredClone(DEFAULT_ATTRIBUTES);

# Ragdoll Football

A 3D physics-based football game. The player controls the joints/muscles of an
active ragdoll footballer and tries to score volleys and headers past a keeper.
The fun comes from clumsy-but-expressive control: scoring a wobbly scissor kick
should feel earned and funny.

## Tech
- Browser game: **Three.js** (rendering) + **Rapier** (`@dimforge/rapier3d-compat`, physics) + **Vite** (dev server/build).
- Run: `npm run dev` (Vite, http://localhost:5173). Node lives at `C:\Program Files\nodejs`.
- Plain JavaScript ES modules, no framework. Source in `src/`.

## Conventions
- Units: metres, kilograms, seconds. Gravity -9.81 on Y.
- The player faces **-Z** (towards the goal); camera sits behind at +Z. Player's left is -X.
- Physics runs at a fixed 120 Hz step (`world.timestep = 1/120`), rendering at display rate.
- Ragdoll parts don't collide with each other (collision groups); they collide with the world/ball.
- Joints are driven by Rapier joint motors (position targets) — the "pose". Controls change pose targets; physics does the rest.
- Rapier quirk: in this build the JS `SphericalImpulseJoint` has no motor methods, so spherical motors are set via `joint.rawSet.jointConfigureMotorPosition(handle, JointAxis.AngX, …)` (see `applyPose` in `src/ragdoll.js`). Revolute joints use the normal `configureMotorPosition`.
- Overall stiffness is `MUSCLE_STRENGTH` in `src/ragdoll.js` (3 = very floppy, 8 = current default, stays up through a full kick).
- Gameplay note: a straight planted leg can't swing (foot grips the grass) — bend the knee first, then swing the hip. This is intended.
- For testing, `window.game` exposes `player`, `world`, `input` and `assist` in the browser console.
- `src/controller.js` (BodyController) builds the pose every step: ready stance (`STANCE` in ragdoll.js: wide, knees soft, low centre of gravity), manual legs, walking, jumping, and automatic counterbalance (torso leans forward over kicks / away from a sideways leg; arms swing opposite and spread). Counterbalance only applies to manual leg moves.
- Balance assist (`Ragdoll.assist`): tilts pelvis/torso towards a *target* tilt (follows leans and side-volley shapes), keeps the centre of mass over the planted feet, and relaxes to 20% in the air.
- Design goal: flexible AND easy. Every new move (bicycle kick, diving header…) should be reachable with practice, with the assist making the basics forgiving.
- "Balance assist" is an optional helper torque keeping pelvis/torso upright. It's adjustable and should be able to fade to zero for expert play.

## Controls (PS4 controller via browser Gamepad API, standard mapping)
- Hold X + left stick: assisted walking (`src/movement.js` — automatic step cycle, a push towards the target speed, and hip-height support). Releasing X returns the legs to manual control. Walking is deliberately easy; the skill is in striking.
- Left stick: left leg (up = swing forward up to ~110 deg, outwards = open the hip up to ~80 deg for side volleys)
- Right stick: right leg
- L2 / R2: bend left / right knee (analog). A lifted leg straightens on its own, so releasing the trigger snaps it through the ball.
- L1 / R1: lean torso back / forward
- Triangle (Space): hold to crouch, release to jump (~0.5 m). Legs stay controllable in the air (scissor kicks).
- D-pad up/down: balance assist more/less
- Options: reset
Keyboard fallback is listed in the on-screen HUD (Shift = X).

Contextual hints (`src/hints.js`) show one tip at a time at the bottom of the screen based on what the player is doing (falling, leaning, straight-leg swing, first walk, first kick). A full guided tutorial is planned once the ball exists.

## Design rules
- Controls stay grouped by joint (hip, knee, ankle, torso, neck, arms), not individual muscles.
- Keep the core loop tight: ball crossed in -> one attempt -> score/reset.
- Original game: no real clubs, players, kits or branding.

## Milestones
1. [x] Ragdoll that stands using joint motors (+ balance assist)
2. [ ] Full leg controls (hip, knee, ankle), torso and head
3. [ ] Ball you can kick and head
4. [ ] Goal and a simple keeper
5. [ ] Crossed balls for volleys and headers
6. [ ] Scoring, replays, difficulty, polish

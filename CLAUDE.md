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
- **Player attributes** live in `src/attributes.js` (`ATTRIBUTES`): strength per body area (legs/core/neck/arms → joint motor gains), flexibility (ranges), kickPower (snap kick), walk/jog/sprint speeds, acceleration (momentum build), agility (turn rate, momentum kept in turns), jumpPower, runningJumpPower, airControl, balance (multiplies the assist). Any new physical ability should be a value here so a future customisation / upgrade system can change it. After changing strength call `player.applyAttributes()`.
- **Testing:** `window.game` exposes `player`, `world`, `input`, `controller`, `movement`, `attributes`, `assist`, `reset()` and **`sim(seconds, inputs, onStep)`**, which steps the physics directly (deterministic, fast, works while the page is hidden — a hidden pane pauses the normal loop, so never test via real-time timers). `inputs` is an input-state object (`{lx, ly, rx, ry, l2, r2, body, move, jump}`) or `t => state`.
- `src/controller.js` (BodyController) builds the pose every step: ready stance (`STANCE` in ragdoll.js: wide, knees soft, low centre of gravity), manual legs, walking, jumping, and automatic counterbalance (torso leans forward over kicks / away from a sideways leg; arms swing opposite and spread). Counterbalance only applies to manual leg moves.
- Balance assist (`Ragdoll.assist`): tilts pelvis/torso towards a *target* tilt (follows leans and side-volley shapes), keeps the centre of mass over the planted feet, and relaxes to 20% in the air.
- Design goal: flexible AND easy. Every new move (bicycle kick, diving header…) should be reachable with practice, with the assist making the basics forgiving.
- "Balance assist" is an optional helper torque keeping pelvis/torso upright. It's adjustable and should be able to fade to zero for expert play.

## Controls (PS4 controller via browser Gamepad API, standard mapping)
Control **layers**: hold a button to change what the sticks do (shown as a coloured badge at the top of the screen). **MOVE is the default (no button), R1 = LEGS, L1 = BODY; L1 wins if both are held** (set a leg with R1, add L1 to lean / spin). While in BODY the legs hold their last position, so moves can be chained (raise leg -> L1 lean back = overhead kick). Internally the layers are `walk` (MOVE), `legs`, `body`. Input fields: `s.legs` (R1), `s.body` (L1), `s.jump` (X).
- **MOVE right stick = facing direction** (camera-relative: up = goal, down = camera). `faceTarget = atan2(-rx, -ry)`; he turns towards it at `TURN_RATE` without overshooting and keeps stepping until the body (not just `heading`) faces it; releasing keeps the facing. Run with the left stick in any direction while facing another (e.g. backpedal facing the camera).
- **Twist (vertical axis) in the air is held at zero in every mode** from the moment of take-off (`jumpTimer`) — the one-footed running take-off used to kick in 50–150° spins. In MOVE the right stick twists you in the air (`AIR_TWIST_RATE`); on the ground it's the facing direction. Note `P.yaw()` is meaningless when the body is horizontal (forward points at the ground) — only trust it when roughly upright (landing re-reads heading only then).
- **Standing still in MOVE** (`controller.standing`) uses the normal athletic stance with full balance assist. **In the air in MOVE** the legs come under you for landing and a jump eases you upright (`AIR_UPRIGHT`) — no rotation without L1.
- **Hold R1, LEGS:** left/right stick = left/right leg (up = swing forward up to ~110 deg, outwards = open the hip up to ~80 deg for side volleys). L2/R2 bend the knees; a lifted leg straightens on its own, so releasing the trigger snaps it through the ball. **Charged snap kick** (`kickCharge` / `snapKick`, shared by LEGS and BODY): holding a trigger builds charge (`KICK_CHARGE_RATE`, ~0.6 s to full) that cocks the leg further (`COCK_HIP` draws the thigh back on ground kicks, `COCK_KNEE` folds the knee); releasing freezes the thigh target and fires the knee straight with boosted knee + hip strength for `SNAP_TIME`. Power = `KICK_TAP_POWER`..1 by charge × kickPower (foot ~7 m/s tap, ~25 m/s full). With the trigger held (knee bent) the leg reaches much further behind (`HIP_BACK_BENT`) and across (`HIP_IN_BENT`) and the thigh twists (`HIP_TWIST_*`) for heel kicks, roundhouses and scorpions; the torso tips forward to balance a leg taken behind.
- **Stick rule across modes: left stick = your whole mass, right stick = smaller parts.** In BODY the sticks are swapped at the top of `BodyController.step` (`s = {...s, lx: s.rx, ...}`), so the code below still says "right stick" for whole-body moves — on the controller that's the LEFT stick. The descriptions below use the code's names.
- **Hold L1, BODY:** left stick = upper-body lean (back ~40 deg, forward ~60 deg, sideways; `LEAN_*`), head nods along (`HEAD_FOLLOW`) — this is the on-the-ground header. Right stick y = whole-body lean made *only from joint angles* (ankles + hips + spine, `BODY_LEAN_*`); the balance assist steps aside in proportion (`helpScale`), so a small push is a controlled lean and a full push takes you past your balance point and gravity tips you over. Right stick x = turn on the spot (shuffle steps) — or, if a leg is raised / out / cocked on a trigger (`legRaised`, sticky while L1 is held), the legs keep their exact pose (incl. thigh twist) and he hops round on the standing foot (`PIVOT_*`).
  **In the air (BODY layer) — air control, rate-controlled:** the stick sets a rotation *rate* on top of the take-off spin (`AIR_FLIP_RATE`, `AIR_ROLL_RATE`, tuck multiplies by up to 1 + `AIR_TUCK_BOOST`); centred = hold the current angle. So a small push = lean into a header, half ≈ 100° (horizontal diving header), full ≈ 300°, full + tuck ≈ flip. Held firmly (`AIR_HOLD`) so torso moves (headers) don't tip the legs the other way. Starts the moment the feet leave the ground. Rotation is measured on the pelvis (`getSpin`/`steerSpin`), and the facing (`heading`) is frozen while airborne (re-read on landing) because reading it mid-flip jumps 180°. L2/R2 = knees / tuck. Arms and head follow automatically (no manual arm/neck control).
- **MOVE (default):** speed follows the stick (walk up to 75%, then jog). Running flat out in a straight line builds `momentum` (~2 s) towards a sprint (~4.5 m/s); turning sharply or easing off loses it (`MOMENTUM_*` in movement.js; speeds from attributes). Backwards is 55% and sideways 75% of forward speed (`BACK_SPEED`, `SIDE_SPEED`); momentum only builds running forwards. Stopping at speed triggers a few run-out steps (stick amount shrinks along the direction of travel — never feed current velocity back in as a target, that ran away to 390 m/s once). Running form: knee drive, heel kick and toe push in the gait; `upperBodyForm()` gives arm swing (opposite arm to leg), elbow bend and forward lean, all scaling with speed. Right stick x = turn. Automatic step cycle in the body's frame, push towards target speed, hip-height support, brake on release. While walking, the body never counts as airborne (the support carries it).
- **X: jump.** Power = hold time (tap = ~10 cm hop, ~0.7 s hold = ~75 cm hip rise). Works in any layer.
- **Running jump:** charging X while moving keeps you running in a crouched run that deepens with hold time (`SQUAT` in movement.js; no braking) and takes off from the stride with the run-up (`runningJump`, `JUMP_SPEED_RUN`); it counts as running if you were moving while it charged, whichever button is released first. No walking push, support or brake while airborne (momentum only). Landing with speed runs it out with a few automatic steps (`RUN_OUT_TIME`). Lift grows with running speed (`RUN_SPEED_TO_LIFT`), so running jumps are the biggest (peak hip: standing ~1.63 m; jog ~1.65–1.8 m / ~3 m long; sprint ~1.8–2.05 m / ~4.2 m long; varies with stride phase). One-footed take-off: the leg further forward drives its knee up (`driveLeg`), the other pushes off the toes, arms throw up (`RUN_JUMP_ARMS`).
- **Rule: movement comes from muscles/joints only.** No stick input may push or spin the body directly on the ground. The only helpers are the balance assist (which only ever resists falling and never follows the sticks), walking support, the jump's upward help, the take-off spin below, and (at the user's request) the BODY-layer air control.
- **Running jumps never get take-off spin** (running form leans you and that shouldn't become a flip); rotate after a running jump with L1 + left stick. Backwards (backpedal) running jumps work and reach at least standing-jump height thanks to the higher running base lift — e.g. backpedal to the back post, jump, then L1 + right stick forward for a looping header.
- **Rotation is earned (standing jumps):** at take-off the body's pitch/roll spin is set from the lean the whole body agrees on (the smaller of the *weight lean* — centre of mass vs feet, `Ragdoll.weightLean` — and the torso lean, if both point the same way; so a running stride doesn't trigger flips) × jump power (`TAKEOFF_SPIN` in controller.js); this also cancels stray spin from the legs extending. A neutral jump doesn't rotate. Holding an L1 whole-body lean while charging a jump lets the weight move off the feet. Tucking (L2/R2 in the air) speeds up a spin physically.
- "Airborne" (`Ragdoll.airborne`) = no body part touching the ground for > 0.1 s (`updateContact`), and never while walking.
- Controls panel is HTML in `index.html` (sections per layer, the active one highlights); keep it in sync when controls change.
- D-pad up/down (keys 2/1): balance assist more/less. D-pad left/right (9/0): game speed 100/75/50%. Both are shown with their buttons in the top status card, and changing them pops up a big toast. Planned: automatic slow-motion when the ball is near (milestone 3+). Options: reset. Share (H): hide/show the controls panel.
Keyboard: WASD/IJKL = sticks, Q/E = L2/R2, Z = L1 (body), Shift or C = R1 (legs), Space = X (jump).

Facing: the controller keeps a `heading` (0 = towards goal). The balance assist turns the pelvis towards it on the ground; in the air the heading follows the body. Camera stays looking at the goal (by design, revisit when the ball arrives).

Contextual hints (`src/hints.js`) show one tip at a time at the bottom of the screen based on what the player is doing (falling, leaning, straight-leg swing, first walk, first kick). A full guided tutorial is planned once the ball exists.

## Design rules
- Controls stay grouped by joint (hip, knee, ankle, torso, neck, arms), not individual muscles, organised into hold-to-switch layers (L1 body, R1 move, X jump).
- Lots of freedom, not too easy: every football motion (volleys, headers, scissor/overhead kicks, dives) must be achievable with practice; the assist makes basics forgiving but shouldn't do the move for you.
- Keep the core loop tight: ball crossed in -> one attempt -> score/reset.
- Original game: no real clubs, players, kits or branding.

## Milestones
1. [x] Ragdoll that stands using joint motors (+ balance assist)
2. [ ] Full leg controls (hip, knee, ankle), torso and head
3. [ ] Ball you can kick and head
4. [ ] Goal and a simple keeper
5. [ ] Crossed balls for volleys and headers
6. [ ] Scoring, replays, difficulty, polish

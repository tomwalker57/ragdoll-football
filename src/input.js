// Reads a PS4 (or any standard-mapping) gamepad plus a keyboard fallback,
// and turns them into one simple control state.

const DEADZONE = 0.12;

// Standard gamepad button indices (PS4 names)
export const BTN = {
  CROSS: 0, CIRCLE: 1, SQUARE: 2, TRIANGLE: 3,
  L1: 4, R1: 5, L2: 6, R2: 7, SHARE: 8, OPTIONS: 9,
  L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15, PS: 16,
};

function dz(v) {
  if (Math.abs(v) < DEADZONE) return 0;
  return Math.sign(v) * (Math.abs(v) - DEADZONE) / (1 - DEADZONE);
}

export class Input {
  constructor() {
    this.keys = new Set();
    this.prevButtons = {};
    this.padName = null;
    // (typing into a text box - naming a replay - isn't playing)
    window.addEventListener('keydown', (e) => { if (!e.target.closest?.('input, textarea')) this.keys.add(e.code); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  key(code) { return this.keys.has(code) ? 1 : 0; }

  read() {
    const s = {
      // default = MOVE (run with the left stick); legs = hold R1 (LEGS layer),
      // body = hold L1 (BODY layer), jump = X
      lx: 0, ly: 0, rx: 0, ry: 0, l2: 0, r2: 0, body: false, legs: false, jump: false,
      pressed: { reset: false, getUp: false, toggleHelp: false, ballFeet: false, cross: false, dLeft: false, dRight: false, dUp: false, dDown: false, rename: false },
    };

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = [...pads].find((p) => p && p.connected);
    this.padName = pad ? pad.id : null;

    const buttons = {};
    if (pad) {
      s.lx = dz(pad.axes[0] || 0);
      s.ly = dz(pad.axes[1] || 0);
      s.rx = dz(pad.axes[2] || 0);
      s.ry = dz(pad.axes[3] || 0);
      const b = (i) => (pad.buttons[i] ? pad.buttons[i].value : 0);
      s.l2 = b(BTN.L2); s.r2 = b(BTN.R2);
      s.body = b(BTN.L1) > 0.5;
      s.legs = b(BTN.R1) > 0.5;
      s.jump = b(BTN.CROSS) > 0.5;
      buttons.reset = b(BTN.OPTIONS) > 0.5;
      buttons.toggleHelp = b(BTN.SHARE) > 0.5;
      buttons.getUp = b(BTN.TRIANGLE) > 0.5;
      buttons.ballFeet = b(BTN.CIRCLE) > 0.5;  // (levels: next level)
      buttons.cross = b(BTN.SQUARE) > 0.5;
      buttons.rename = b(BTN.R1) > 0.5;    // (REPLAYS list: name a replay; in play R1 is the LEGS layer)
      // D-pad = the game / level controls (main.js), never the player
      buttons.dLeft = b(BTN.LEFT) > 0.5;
      buttons.dRight = b(BTN.RIGHT) > 0.5;
      buttons.dUp = b(BTN.UP) > 0.5;
      buttons.dDown = b(BTN.DOWN) > 0.5;
      s.cam = b(BTN.R3) > 0.5;             // camera: hold R3 + move the right stick = orbit, click = reset
    }

    // Keyboard fallback (adds on top of the pad)
    const k = (c) => this.key(c);
    s.ly += k('KeyS') - k('KeyW');
    s.lx += k('KeyD') - k('KeyA');
    s.ry += k('KeyK') - k('KeyI');
    s.rx += k('KeyL') - k('KeyJ');
    s.l2 = Math.max(s.l2, k('KeyQ'));
    s.r2 = Math.max(s.r2, k('KeyE'));
    s.body = s.body || !!k('KeyZ');
    s.legs = s.legs || !!(k('ShiftLeft') || k('ShiftRight') || k('KeyC'));
    s.jump = s.jump || !!k('Space');
    buttons.reset = buttons.reset || !!k('KeyR');
    buttons.toggleHelp = buttons.toggleHelp || !!k('KeyH');
    buttons.ballFeet = buttons.ballFeet || !!k('KeyT');
    buttons.cross = buttons.cross || !!k('KeyF');
    buttons.getUp = buttons.getUp || !!k('KeyG');
    buttons.rename = buttons.rename || !!k('KeyN');
    buttons.dLeft = buttons.dLeft || !!k('ArrowLeft');
    buttons.dRight = buttons.dRight || !!k('ArrowRight');
    buttons.dUp = buttons.dUp || !!k('ArrowUp');
    buttons.dDown = buttons.dDown || !!k('ArrowDown');
    s.cam = s.cam || !!k('KeyX');

    // (menus: X / Space / Enter picks)
    buttons.confirm = s.jump || !!k('Enter');
    for (const name of Object.keys(buttons)) {
      s.pressed[name] = buttons[name] && !this.prevButtons[name];
    }
    this.prevButtons = buttons;

    for (const a of ['lx', 'ly', 'rx', 'ry']) s[a] = Math.max(-1, Math.min(1, s[a]));
    return s;
  }
}

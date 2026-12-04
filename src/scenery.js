// Looks only (no physics): grass, pitch markings, the goal net, stands with a
// crowd, advertising boards, floodlights and the sky. All textures are drawn
// on canvases at start-up (no image files). Everything here is original - no
// real clubs, sponsors or stadiums.
import * as THREE from 'three';

const PITCH_HALF_W = 34;       // touchlines at x = +-34 (68 m wide pitch)
const HALF_LEN = 52.5;         // goal line to halfway line
const STRIPE = 5;              // m per mowing stripe

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

// Mown grass: two stripes per tile, with fine blade noise so it doesn't look flat
function grassTexture(renderer) {
  const N = 1024;
  const [c, g] = canvas(N, N);
  g.fillStyle = '#3e8c37'; g.fillRect(0, 0, N, N / 2);
  g.fillStyle = '#479b3f'; g.fillRect(0, N / 2, N, N / 2);
  const img = g.getImageData(0, 0, N, N), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    d[i] += n * 0.6; d[i + 1] += n; d[i + 2] += n * 0.4;
  }
  g.putImageData(img, 0, 0);
  // blades: short light / dark strokes, mostly up and down the pitch
  for (let i = 0; i < 26000; i++) {
    const x = Math.random() * N, y = Math.random() * N, l = 2 + Math.random() * 5;
    const light = Math.random() < 0.5;
    g.strokeStyle = light ? 'rgba(150,210,120,0.18)' : 'rgba(20,60,15,0.18)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 2, y + l); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

// Net mesh: a square grid of white cord on transparent
function netTexture() {
  const N = 64;
  const [c, g] = canvas(N, N);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 4;
  g.strokeRect(0, 0, N, N);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Crowd: rows of seats with people in all sorts of colours
function crowdTexture() {
  const W = 1024, H = 1024, ROWS = 32; // (rows ~0.8 m deep on the stand)
  const [c, g] = canvas(W, H);
  g.fillStyle = '#2b2f38'; g.fillRect(0, 0, W, H);
  const rowH = H / ROWS;
  const shirts = ['#d8d8d8', '#c43c3c', '#3b6fc4', '#e2c044', '#2f8f4a', '#7a3fb5', '#e07a2e', '#222', '#f0f0f0', '#9b2d2d', '#4aa0d8'];
  const skins = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
  for (let r = 0; r < ROWS; r++) {
    const y0 = r * rowH;
    g.fillStyle = r % 2 ? '#353a45' : '#30343e';
    g.fillRect(0, y0 + rowH * 0.7, W, rowH * 0.3);           // seat row
    for (let x = 4; x < W; x += 13 + Math.random() * 5) {
      if (Math.random() < 0.08) continue;                      // an empty seat
      const sx = x + (Math.random() - 0.5) * 2;
      g.fillStyle = shirts[(Math.random() * shirts.length) | 0];
      g.fillRect(sx - 4.5, y0 + rowH * 0.45, 9, rowH * 0.42);  // body
      g.fillStyle = skins[(Math.random() * skins.length) | 0];
      g.beginPath(); g.arc(sx, y0 + rowH * 0.3, 3.6, 0, Math.PI * 2); g.fill(); // head
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Advertising boards (made-up names only)
function boardTexture() {
  const W = 1024, H = 64;
  const [c, g] = canvas(W, H);
  const ads = [['#1d3f8f', '#fff', 'RAGDOLL FOOTBALL'], ['#f2f2f2', '#c42c2c', 'VOLLEY · HEADER · SCISSOR'], ['#2a7a3a', '#fff', 'WOBBLE SPORTS'], ['#e0a21e', '#1a1a1a', 'TOP BINS CO.']];
  const w = W / ads.length;
  ads.forEach(([bg, fg, text], i) => {
    g.fillStyle = bg; g.fillRect(i * w, 0, w, H);
    g.fillStyle = fg; g.font = 'bold 30px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, i * w + w / 2, H / 2 + 1, w - 16);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function skyTexture() {
  const [c, g] = canvas(4, 512);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#3d7fd1');
  grad.addColorStop(0.45, '#8ec5ff');
  grad.addColorStop(0.5, '#cfe6fb');
  grad.addColorStop(1, '#cfe6fb');
  g.fillStyle = grad; g.fillRect(0, 0, 4, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildScenery(scene, renderer, { goalZ, goalHalfW, goalH, netDepth }) {
  // stadium-only things (boards, stands, floodlights) go in their own group, so
  // the warm-up can be on a plain training ground instead (see trainingGround)
  const stadium = new THREE.Group();
  scene.add(stadium);
  // ---- sky ----
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(450, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  scene.add(sky);
  scene.background = new THREE.Color(0xcfe6fb);
  scene.fog = new THREE.Fog(0xcfe6fb, 90, 320);

  // ---- grass (stripes run across the pitch, 5 m each) ----
  const tex = grassTexture(renderer);
  const SIZE = 200;
  tex.repeat.set(SIZE / (STRIPE * 2), SIZE / (STRIPE * 2));
  // (the plane's far edge is a whole number of stripes from the goal line, so a stripe edge sits on it)
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  grass.rotation.x = -Math.PI / 2;
  grass.position.z = goalZ + SIZE / 2 - 30;
  grass.receiveShadow = true;
  scene.add(grass);

  // ---- rest of the pitch markings (the boxes are drawn in main.js) ----
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const W = 0.12;
  const line = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.005, z);
    scene.add(m);
  };
  const arc = (r, x, z, a0, a1) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(r - W / 2, r + W / 2, 64, 1, a0, a1 - a0), lineMat);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.005, z);
    scene.add(m);
  };
  line(PITCH_HALF_W * 2 + W, W, 0, goalZ);                                   // goal line, full width
  for (const s of [-1, 1]) line(W, HALF_LEN, s * PITCH_HALF_W, goalZ + HALF_LEN / 2); // touchlines
  line(PITCH_HALF_W * 2 + W, W, 0, goalZ + HALF_LEN);                        // halfway line
  arc(9.15, 0, goalZ + HALF_LEN, 0, Math.PI);                                // centre circle (our half)
  // penalty arc ("the D"): the part of the 9.15 m circle round the spot outside the box
  const dA = Math.acos(5.5 / 9.15);
  arc(9.15, 0, goalZ + 11, 1.5 * Math.PI - dA, 1.5 * Math.PI + dA);
  for (const s of [-1, 1]) arc(1, s * PITCH_HALF_W, goalZ, s > 0 ? Math.PI : 1.5 * Math.PI, s > 0 ? 1.5 * Math.PI : 2 * Math.PI); // corner arcs

  // ---- goal net (looks only: the colliders are flat boxes in main.js) ----
  const ntex = netTexture(), netMats = [];
  const netMat = (w, h) => {
    const t = ntex.clone(); t.needsUpdate = true;
    t.repeat.set(w / 0.14, h / 0.14);
    const m = new THREE.MeshStandardMaterial({ map: t, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 1, color: 0xf4f4f4 });
    netMats.push(m);
    return m;
  };
  // back (sags out a little in the middle)
  const backGeo = new THREE.PlaneGeometry(goalHalfW * 2, goalH, 24, 8);
  const pos = backGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / goalHalfW, v = pos.getY(i) / (goalH / 2);
    pos.setZ(i, -0.08 * (1 - u * u) * (1 - v * v));
  }
  backGeo.computeVertexNormals();
  const back = new THREE.Mesh(backGeo, netMat(goalHalfW * 2, goalH));
  back.position.set(0, goalH / 2, goalZ - netDepth);
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(goalHalfW * 2, netDepth), netMat(goalHalfW * 2, netDepth));
  roof.rotation.x = -Math.PI / 2; roof.position.set(0, goalH, goalZ - netDepth / 2);
  scene.add(back, roof);
  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(netDepth, goalH), netMat(netDepth, goalH));
    side.rotation.y = Math.PI / 2; side.position.set(s * goalHalfW, goalH / 2, goalZ - netDepth / 2);
    scene.add(side);
  }
  // net supports: thin poles at the back corners and along the top
  const supMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.5 }), netPoles = [];
  const pole = (len, x, y, z, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, len, 8), supMat);
    m.position.set(x, y, z); m.rotation.set(rx, 0, rz); m.castShadow = true;
    scene.add(m); netPoles.push(m);
  };
  for (const s of [-1, 1]) {
    pole(goalH, s * goalHalfW, goalH / 2, goalZ - netDepth);
    pole(netDepth, s * goalHalfW, goalH, goalZ - netDepth / 2, Math.PI / 2);
    pole(netDepth, s * goalHalfW, 0.02, goalZ - netDepth / 2, Math.PI / 2);
  }
  pole(goalHalfW * 2, 0, goalH, goalZ - netDepth, 0, Math.PI / 2);
  pole(goalHalfW * 2, 0, 0.02, goalZ - netDepth, 0, Math.PI / 2);

  // ---- advertising boards round the pitch ----
  const btex = boardTexture();
  const board = (len, x, z, ry) => {
    const t = btex.clone(); t.needsUpdate = true; t.repeat.set(len / 24, 1);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.9, 0.08), [
      0, 0, 0, 0, 0, 0].map((_, i) => (i === 4 ? new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }) : new THREE.MeshStandardMaterial({ color: 0x222222 }))));
    m.position.set(x, 0.45, z); m.rotation.y = ry;
    m.castShadow = true;
    stadium.add(m);
  };
  const behind = goalZ - 4.5;
  board(PITCH_HALF_W * 2 + 6, 0, behind, 0);
  for (const s of [-1, 1]) board(HALF_LEN + 10, s * (PITCH_HALF_W + 4), goalZ + HALF_LEN / 2, -s * Math.PI / 2);

  // ---- stands ----
  const ctex = crowdTexture();
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8a8d93, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a4f58, roughness: 0.7, side: THREE.DoubleSide });
  // a stand along the x axis facing +z, centred on (x, z), then turned by ry
  const stand = (len, x, z, ry) => {
    const grp = new THREE.Group();
    const DEPTH = 22, RISE = 13, FRONT = 2.2;
    const t = ctex.clone(); t.needsUpdate = true; t.repeat.set(len / 40, 1);
    const tierLen = Math.hypot(DEPTH, RISE);
    const tier = new THREE.Mesh(new THREE.PlaneGeometry(len, tierLen), new THREE.MeshStandardMaterial({ map: t, roughness: 1 }));
    tier.rotation.x = -(Math.PI / 2 - Math.atan2(RISE, DEPTH)); // faces the pitch, rising away from it
    tier.position.set(0, FRONT + RISE / 2, -DEPTH / 2);
    grp.add(tier);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(len, FRONT, 0.4), concrete);
    wall.position.set(0, FRONT / 2, 0); grp.add(wall);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(len, FRONT + RISE + 6, 0.6), concrete);
    backWall.position.set(0, (FRONT + RISE + 6) / 2, -DEPTH - 0.3); grp.add(backWall);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len, 0.4, DEPTH * 0.75), roofMat);
    roof.position.set(0, FRONT + RISE + 6, -DEPTH + DEPTH * 0.375); roof.rotation.x = -0.06; grp.add(roof);
    grp.position.set(x, 0, z); grp.rotation.y = ry;
    stadium.add(grp);
  };
  stand(PITCH_HALF_W * 2 + 20, 0, goalZ - 9, 0);                                  // behind the goal
  for (const s of [-1, 1]) stand(HALF_LEN * 2 + 30, s * (PITCH_HALF_W + 8), goalZ + HALF_LEN, -s * Math.PI / 2); // sides
  stand(PITCH_HALF_W * 2 + 20, 0, goalZ + HALF_LEN * 2 + 8, Math.PI);             // far end (behind the camera)

  // ---- floodlights at the corners ----
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.8 });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x9a9da3, roughness: 0.6 });
  for (const [x, z] of [[-1, goalZ - 14], [1, goalZ - 14], [-1, goalZ + HALF_LEN * 2 + 14], [1, goalZ + HALF_LEN * 2 + 14]]) {
    const px = x * (PITCH_HALF_W + 20);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 42, 10), towerMat);
    tower.position.set(px, 21, z); stadium.add(tower);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(7, 4, 0.6), lampMat);
    lamp.position.set(px, 43, z);
    lamp.lookAt(0, 0, goalZ + 20);
    stadium.add(lamp);
  }
  const training = trainingGround(goalZ);
  training.visible = false;
  scene.add(training);
  // (in goal the camera looks through the net: netSeeThrough(0.25) fades it and hides
  // its support poles (the back one ran right across the view), 1 = normal)
  const netSeeThrough = (k) => { for (const m of netMats) m.opacity = k; for (const m of netPoles) m.visible = k >= 1; };
  return { stadium, training, netSeeThrough };
}

// A plain training ground (the warm-up): a low fence round the pitch, a tree
// line, a little clubhouse, a bench and some poles / cones lying about.
function trainingGround(goalZ) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 0.9 });
  const rail = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.6 });
  // low rail fence
  const fence = (len, x, z, ry) => {
    const f = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.06), rail); bar.position.y = 1.0; f.add(bar);
    const bar2 = bar.clone(); bar2.position.y = 0.55; f.add(bar2);
    for (let a = -len / 2; a <= len / 2 + 0.01; a += 3) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 0.1), rail); post.position.set(a, 0.55, 0); f.add(post);
    }
    f.position.set(x, 0, z); f.rotation.y = ry; f.traverse((m) => { m.castShadow = true; });
    g.add(f);
  };
  fence(PITCH_HALF_W * 2 + 8, 0, goalZ - 6, 0);
  for (const s of [-1, 1]) fence(HALF_LEN + 12, s * (PITCH_HALF_W + 4), goalZ + HALF_LEN / 2 + 1, Math.PI / 2);
  // tree line (simple trunks + round crowns), deterministic spacing
  const trunk = new THREE.MeshStandardMaterial({ color: 0x5b4330, roughness: 1 });
  const leaf = [0x2f6b2f, 0x3a7a35, 0x2a5e2c].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1 }));
  const tree = (x, z, h) => {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, h * 0.45, 8), trunk); t.position.set(x, h * 0.22, z); g.add(t);
    const c = new THREE.Mesh(new THREE.SphereGeometry(h * 0.32, 12, 10), leaf[Math.abs(Math.round(x * 7 + z * 3)) % 3]);
    c.position.set(x, h * 0.62, z); c.scale.y = 1.25; g.add(c);
  };
  for (let x = -70; x <= 70; x += 6.5) tree(x + ((x * 13) % 3), goalZ - 22 - ((x * 7) % 5), 9 + ((x * 3) % 4));
  for (const s of [-1, 1]) for (let z = goalZ - 15; z <= goalZ + 90; z += 7) tree(s * (PITCH_HALF_W + 22 + ((z * 5) % 6)), z, 8 + ((z * 11) % 5));
  // clubhouse + bench by the touchline
  const house = new THREE.Mesh(new THREE.BoxGeometry(12, 4, 7), new THREE.MeshStandardMaterial({ color: 0xd9cfbf, roughness: 0.9 }));
  house.position.set(-(PITCH_HALF_W + 13), 2, goalZ + 12); house.castShadow = true; g.add(house);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(13, 0.4, 8), new THREE.MeshStandardMaterial({ color: 0x8b3a32, roughness: 0.8 }));
  roof.position.set(-(PITCH_HALF_W + 13), 4.2, goalZ + 12); g.add(roof);
  const bench = new THREE.Mesh(new THREE.BoxGeometry(4, 0.12, 0.5), wood); bench.position.set(-(PITCH_HALF_W + 2), 0.5, goalZ + 14); g.add(bench);
  for (const a of [-1.8, 1.8]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.45), wood); l.position.set(-(PITCH_HALF_W + 2) + a, 0.25, goalZ + 14); g.add(l); }
  // a few training poles and cones lying about
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xffd23a, roughness: 0.5 });
  for (const [x, z] of [[-14, goalZ + 22], [-12, goalZ + 24], [-10, goalZ + 22], [-8, goalZ + 24]]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 8), poleMat); p.position.set(x, 0.8, z); p.castShadow = true; g.add(p);
  }
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6 });
  for (const [x, z] of [[14, goalZ + 20], [15, goalZ + 21], [16, goalZ + 20], [15, goalZ + 23]]) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.3, 12), coneMat); c.position.set(x, 0.15, z); c.castShadow = true; g.add(c);
  }
  return g;
}

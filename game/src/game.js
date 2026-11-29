// CRASHLAB YARD — the game itself.
// Owns the DOM (toolbar, top bar, challenge card), the fixed-step loop,
// pointer and keyboard input, the live counters (parts, peak height, top
// speed, topples, booms), the three challenge goals, the preset scenes,
// and the deterministic staged scenes the screenshots are taken from
// (?shot=cover|build|vehicle|boom&seed=N): a staged scene builds a fixed
// world, steps it a fixed number of steps and freezes on the exact frame
// the screenshot shows, so the pictures are real renders of this code.

import {
  createWorld, stepWorld, makeSegment, resetIds, METER,
} from './engine.js';
import {
  PARTS, MATERIALS, partById, spawnPart, spawnRamp,
  buildRocketCart, buildTower, buildPyramid, buildBalloonLifter, buildWreckingCrane,
} from './parts.js';
import { TOOLS, toolById, bodyAt, toolBuild, toolRope, toolPin, toolErase, toolBomb, detonateTnt, grabStart, grabMove, grabEnd } from './tools.js';
import { createParticles, spawnDebris, spawnFlash, stepParticles, renderWorld } from './render.js';
import {
  initAudio, setMuted, soundPlace, soundClick, soundThud, soundBoom, soundPop, soundIgnite, soundWin,
} from './audio.js';

const canvas = document.getElementById('yard');
const ctx = canvas.getContext('2d');
const debugBox = document.getElementById('debug');
window.__errors = [];
window.addEventListener('error', (event) => {
  window.__errors.push(String(event.message));
  if (debugBox) debugBox.textContent = 'error: ' + event.message;
});

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || 7);

let W = 1184;
let H = 436;
let groundY = H - 26;

let world = createWorld(SEED);
let particles = createParticles();
let tool = 'build';
let partId = 'crate';
let buildAngle = 0;
let paused = false;
let mouse = { x: -100, y: -100, inside: false };
let grab = null;
let ropeFirst = null;
let booms = 0;
let peakHeight = 0;
let peakSpeed = 0;
let chainQueue = [];
let keys = {};
let wonChallenges = new Set();

const CHALLENGES = [
  { id: 'tall', text: 'Reach 6 m with any part', test: () => peakHeight >= 6 },
  { id: 'topple', text: 'Topple 10 parts', test: () => countToppled() >= 10 },
  { id: 'fast', text: 'Hit 22 m/s with any part', test: () => peakSpeed >= 22 },
];

function countToppled() {
  let n = 0;
  for (const b of world.bodies) {
    if (b.invMass === 0) continue;
    let d = Math.abs(b.angle - b.bornAngle) % (Math.PI * 2);
    if (d > Math.PI) d = Math.PI * 2 - d;
    if (d > 0.95 || b.y > b.bornY + 42) n++;
  }
  return n;
}

function rebuildGround() {
  world.segments = world.segments.filter((s) => s.isRamp);
  world.segments.push(makeSegment(-40, groundY, W + 40, groundY, 0.85));
  world.segments.push(makeSegment(-6, -200, -6, groundY, 0.4));
  world.segments.push(makeSegment(W + 6, -200, W + 6, groundY, 0.4));
}

function resize() {
  const wrap = document.getElementById('wrap');
  W = Math.max(640, wrap.clientWidth);
  H = Math.max(320, wrap.clientHeight);
  canvas.width = W;
  canvas.height = H;
  groundY = H - 26;
  rebuildGround();
}

function clearWorld() {
  resetIds();
  world = createWorld(SEED);
  particles = createParticles();
  booms = 0;
  peakHeight = 0;
  peakSpeed = 0;
  chainQueue = [];
  wonChallenges = new Set();
  rebuildGround();
  renderChallenges();
}

// ---- preset scenes --------------------------------------------------------

function sceneYard(towerFloors = 6) {
  clearWorld();
  buildTower(world, W * 0.56, groundY, towerFloors, 0);
  buildPyramid(world, W * 0.86, groundY, 3, 0);
  buildRocketCart(world, W * 0.16, groundY, 0);
  spawnRamp(world, W * 0.335, groundY - 34, -0.42, 200);
  buildBalloonLifter(world, W * 0.72, groundY, 0);
  spawnPart(world, 'tnt', W * 0.56 - 66, groundY - 20, 0, 0);
  spawnPart(world, 'ball', W * 0.44, groundY - 120, 0, 0);
}

function sceneTower() {
  clearWorld();
  buildTower(world, W * 0.5, groundY, 8, 0);
  buildWreckingCrane(world, W * 0.16, groundY, 0);
  spawnPart(world, 'tnt', W * 0.5 + 88, groundY - 20, 0, 0);
  spawnPart(world, 'tnt', W * 0.5 - 88, groundY - 20, 0, 0);
  buildPyramid(world, W * 0.85, groundY, 4, 0);
}

function sceneLaunch() {
  clearWorld();
  spawnRamp(world, W * 0.3, groundY - 52, -0.5, 300);
  buildRocketCart(world, W * 0.13, groundY - 118, 0);
  buildPyramid(world, W * 0.88, groundY, 3, 0);
  spawnPart(world, 'balloon', W * 0.66, groundY - 160, 0, 0);
  spawnPart(world, 'ball', W * 0.6, groundY - 60, 0, 0);
}

// ---- one simulation step with game effects --------------------------------

function stepOnce() {
  stepWorld(world, 1 / 60);
  // drive: A/D (or arrows) spin every axle wheel
  const dir = (keys['a'] || keys['arrowleft'] ? -1 : 0) + (keys['d'] || keys['arrowright'] ? 1 : 0);
  if (dir !== 0) {
    for (const j of world.joints) {
      if (j.kind !== 'axle') continue;
      for (const b of [j.a, j.b]) {
        if (b.kind === 'wheel') b.va = Math.max(-14, Math.min(14, b.va + dir * 0.55));
      }
    }
  }
  // chained TNT timers
  for (const item of chainQueue) item.at--;
  const due = chainQueue.filter((i) => i.at <= 0);
  chainQueue = chainQueue.filter((i) => i.at > 0);
  for (const item of due) {
    if (world.bodies.includes(item.body)) detonate(item.body);
  }
  // impact fuses: hard-hit TNT cooks off, hard-hit balloons pop
  for (const body of [...world.bodies]) {
    const impact = body.lastImpact || 0;
    body.lastImpact = 0;
    if (impact > 15) soundThud(impact);
    if (body.kind === 'tnt' && impact > 30) detonate(body);
    if (body.kind === 'balloon' && impact > 34) {
      spawnDebris(particles, body.x, body.y, 10, body.color, world.rng, 160);
      soundPop();
      toolErase(world, body);
    }
  }
  // counters
  for (const body of world.bodies) {
    if (body.invMass === 0) continue;
    const h = (groundY - body.y) / METER;
    if (h > peakHeight) peakHeight = h;
    const s = Math.hypot(body.vx, body.vy) / METER;
    if (s > peakSpeed) peakSpeed = s;
  }
  stepParticles(particles, 1 / 60);
  updateHud();
  checkChallenges();
}

function detonate(body) {
  const fx = {
    boom: (x, y, r) => {
      spawnFlash(particles, x, y, r);
      spawnDebris(particles, x, y, 26, '#ffb03a', world.rng, 340);
      spawnDebris(particles, x, y, 14, '#5b4a38', world.rng, 220);
    },
  };
  const result = detonateTnt(world, body, fx);
  booms++;
  soundBoom();
  for (const chained of result.chained) chainQueue.push({ body: chained, at: 7 });
}

function checkChallenges() {
  for (const c of CHALLENGES) {
    if (!wonChallenges.has(c.id) && c.test()) {
      wonChallenges.add(c.id);
      soundWin();
      renderChallenges();
    }
  }
}

// ---- HUD ------------------------------------------------------------------

const hud = {
  parts: document.getElementById('hud-parts'),
  height: document.getElementById('hud-height'),
  speed: document.getElementById('hud-speed'),
  toppled: document.getElementById('hud-toppled'),
  booms: document.getElementById('hud-booms'),
};

function updateHud() {
  hud.parts.textContent = String(world.bodies.length);
  hud.height.textContent = peakHeight.toFixed(1) + ' m';
  hud.speed.textContent = peakSpeed.toFixed(1) + ' m/s';
  hud.toppled.textContent = String(countToppled());
  hud.booms.textContent = String(booms);
}

function renderChallenges() {
  const box = document.getElementById('challenges');
  box.innerHTML = '';
  for (const c of CHALLENGES) {
    const row = document.createElement('div');
    row.className = 'challenge' + (wonChallenges.has(c.id) ? ' won' : '');
    row.textContent = (wonChallenges.has(c.id) ? '✓ ' : '○ ') + c.text;
    box.appendChild(row);
  }
}

// ---- input ------------------------------------------------------------------

function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

canvas.addEventListener('pointermove', (event) => {
  const p = canvasPos(event);
  mouse = { ...p, inside: true };
  if (grab) grabMove(grab, p.x, p.y);
});

canvas.addEventListener('pointerleave', () => { mouse.inside = false; });

canvas.addEventListener('pointerdown', (event) => {
  initAudio();
  const p = canvasPos(event);
  if (tool === 'build') {
    const body = toolBuild(world, partId, p.x, p.y, buildAngle, world.stepCount);
    if (body.kind === 'rocket') soundIgnite();
    soundPlace();
  } else if (tool === 'grab') {
    grab = grabStart(world, p.x, p.y);
  } else if (tool === 'rope') {
    const body = bodyAt(world, p.x, p.y);
    if (body && !ropeFirst) {
      ropeFirst = { body, point: p };
    } else if (body && ropeFirst && body !== ropeFirst.body) {
      toolRope(world, ropeFirst.body, body, ropeFirst.point, p);
      soundClick();
      ropeFirst = null;
    }
  } else if (tool === 'pin') {
    const body = bodyAt(world, p.x, p.y);
    if (body) { toolPin(world, body); soundClick(); }
  } else if (tool === 'erase') {
    const body = bodyAt(world, p.x, p.y);
    if (body) { toolErase(world, body); soundClick(); }
  } else if (tool === 'bomb') {
    const body = bodyAt(world, p.x, p.y);
    if (body && body.kind === 'tnt') {
      detonate(body);
    } else {
      toolBomb(world, p.x, p.y, 120, 26);
      spawnFlash(particles, p.x, p.y, 120);
      spawnDebris(particles, p.x, p.y, 20, '#ffb03a', world.rng, 300);
      booms++;
      soundBoom();
    }
  }
});

window.addEventListener('pointerup', () => {
  if (grab) { grabEnd(grab); grab = null; }
});

window.addEventListener('keydown', (event) => {
  const k = event.key.toLowerCase();
  keys[k] = true;
  if (k === 'r') buildAngle += Math.PI / 12;
  if (k === ' ') {
    event.preventDefault();
    for (const b of world.bodies) if (b.kind === 'rocket' && b.fuseLeft > 1) b.fuseLeft = 1;
    soundIgnite();
  }
  const part = PARTS.find((p) => p.key === k);
  if (part) { partId = part.id; tool = 'build'; syncToolbar(); }
  const t = TOOLS.find((x) => x.key.toLowerCase() === k);
  if (t) { tool = t.id; syncToolbar(); }
});

window.addEventListener('keyup', (event) => { keys[event.key.toLowerCase()] = false; });

// ---- toolbar / top bar ------------------------------------------------------

function syncToolbar() {
  document.querySelectorAll('.part-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.part === partId && tool === 'build');
  });
  document.querySelectorAll('.tool-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.tool === tool);
  });
  const def = partById(partId);
  const t = toolById(tool);
  document.getElementById('hint').textContent =
    tool === 'build' ? `${def.name} — ${def.blurb}. ${t.hint}` : t.hint;
}

function buildToolbar() {
  const partsBox = document.getElementById('parts');
  for (const part of PARTS) {
    const btn = document.createElement('button');
    btn.className = 'part-btn';
    btn.dataset.part = part.id;
    btn.innerHTML = `<span class="p-icon p-${part.id}"></span><span class="p-name">${part.name}</span><span class="p-key">${part.key}</span>`;
    btn.addEventListener('click', () => { partId = part.id; tool = 'build'; soundClick(); syncToolbar(); });
    partsBox.appendChild(btn);
  }
  const toolsBox = document.getElementById('tools');
  for (const t of TOOLS) {
    const btn = document.createElement('button');
    btn.className = 'tool-btn';
    btn.dataset.tool = t.id;
    btn.textContent = `${t.name} ${t.key}`;
    btn.addEventListener('click', () => { tool = t.id; soundClick(); syncToolbar(); });
    toolsBox.appendChild(btn);
  }
  document.querySelectorAll('[data-scene]').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.scene;
      if (name === 'yard') sceneYard();
      if (name === 'tower') sceneTower();
      if (name === 'launch') sceneLaunch();
      if (name === 'empty') clearWorld();
      soundClick();
    });
  });
  document.querySelectorAll('[data-gravity]').forEach((el) => {
    el.addEventListener('click', () => {
      const mode = el.dataset.gravity;
      if (mode === 'earth') world.gravityScale = 1;
      if (mode === 'moon') world.gravityScale = 0.32;
      if (mode === 'zero') world.gravityScale = 0;
      if (mode === 'flip') world.gravityScale = -1;
      document.querySelectorAll('[data-gravity]').forEach((x) => x.classList.toggle('active', x === el));
      soundClick();
    });
  });
  document.getElementById('pause-btn').addEventListener('click', (e) => {
    paused = !paused;
    e.target.textContent = paused ? '▶ Play' : '⏸ Pause';
  });
  document.getElementById('mute-btn').addEventListener('click', (e) => {
    const next = e.target.textContent.includes('🔊');
    setMuted(next);
    e.target.textContent = next ? '🔇 Muted' : '🔊 Sound';
  });
}

// ---- staged scenes for screenshots -------------------------------------------

function trackPeaks() {
  for (const b of world.bodies) {
    if (b.invMass === 0) continue;
    peakHeight = Math.max(peakHeight, (groundY - b.y) / METER);
    peakSpeed = Math.max(peakSpeed, Math.hypot(b.vx, b.vy) / METER);
  }
}

function stageShot(name) {
  if (name === 'cover') {
    // shorter than the live yard's six floors: at the shot size a
    // six-floor tower's top ball spawns already out of frame, and at
    // five floors the base blast still lifts it out — at four floors
    // it stays fully in shot through the collapse (measured: the
    // frozen frame's topmost body sits 66 px below the canvas top).
    sceneYard(4);
    // a boulder let loose at the top of the ramp: by the frozen frame
    // it is rolling down toward the cart, a seventh part type in
    // motion in the cover scene
    spawnPart(world, 'boulder', W * 0.335 + 62, groundY - 108, 0, 0);
    // the tower's TNT cooks off: freeze mid-collapse with the cart's
    // rocket burning and the lifter already airborne
    for (let i = 0; i < 42; i++) stepWorld(world, 1 / 60);
    const tnt = world.bodies.find((b) => b.kind === 'tnt');
    if (tnt) {
      const fx = { boom: (x, y, r) => { spawnFlash(particles, x, y, r); spawnDebris(particles, x, y, 30, '#ffb03a', world.rng, 360); spawnDebris(particles, x, y, 16, '#8a5a24', world.rng, 240); } };
      detonateTnt(world, tnt, fx);
      booms++;
    }
    const rocket = world.bodies.find((b) => b.kind === 'rocket');
    if (rocket) { rocket.fuseLeft = 0; rocket.burnLeft = 120; }
    for (let i = 0; i < 10; i++) { stepWorld(world, 1 / 60); stepParticles(particles, 1 / 60); trackPeaks(); }
  } else if (name === 'build') {
    // The build showcase: every blueprint on one skyline, everything
    // inside the frame. Five tower floors is the tallest structure
    // that fits the shot height whole — at eight floors the old
    // staging ran 152 px past the top of the canvas, so the tower
    // read as a cut-off column with no top and no ball. The wrecking
    // crane (never shown in v1) fills the left third, its boulder
    // caught mid-swing on its chain; the ice stack and the rising
    // balloon lifter put two more materials and the rope joints in
    // the same frame.
    clearWorld();
    buildWreckingCrane(world, W * 0.15, groundY, 0);
    buildTower(world, W * 0.44, groundY, 5, 0);
    spawnPart(world, 'iceblock', W * 0.64, groundY - 16, 0, 0);
    spawnPart(world, 'iceblock', W * 0.64, groundY - 48, 0, 0);
    buildPyramid(world, W * 0.8, groundY, 4, 0);
    buildBalloonLifter(world, W * 0.95, groundY, 0);
    const wreckingBall = world.bodies.find((b) => b.kind === 'boulder');
    if (wreckingBall) wreckingBall.vx = -150;
    spawnPart(world, 'ball', W * 0.64, groundY - 320, 0, 0);
    for (let i = 0; i < 34; i++) { stepWorld(world, 1 / 60); trackPeaks(); }
    const trackedSpeed = peakSpeed;
    peakHeight = 0;
    for (const b of world.bodies) peakHeight = Math.max(peakHeight, (groundY - b.y) / METER);
    peakSpeed = trackedSpeed;
  } else if (name === 'vehicle') {
    // The flight shot, restaged denser than v1 (which froze just 12
    // bodies in a mostly empty sky): the cart crosses mid-frame over
    // a yard that is visibly built in — the lifter rising at the left,
    // a boulder and an ice block on the ground line, a TNT charge
    // waiting at the landing and the pyramid behind it. The cart is
    // faster, so its speed trail draws and the counter shows it.
    clearWorld();
    spawnRamp(world, W * 0.24, groundY - 52, -0.5, 300);
    buildBalloonLifter(world, W * 0.08, groundY, 0);
    buildPyramid(world, W * 0.9, groundY, 3, 0);
    spawnPart(world, 'tnt', W * 0.78, groundY - 20, 0, 0);
    spawnPart(world, 'boulder', W * 0.62, groundY - 27, 0, 0);
    spawnPart(world, 'iceblock', W * 0.7, groundY - 16, 0, 0);
    // let the yard settle and the lifter climb before the cart is
    // launched into it, so the frozen frame is a lived-in yard, not
    // a fresh spawn (the cart itself is built after the settle —
    // built before, it would fall out of the sky while waiting)
    for (let i = 0; i < 30; i++) stepWorld(world, 1 / 60);
    const cart = buildRocketCart(world, W * 0.42, groundY - 185, 0);
    cart.chassis.vx = 430; cart.chassis.vy = -150;
    for (const w of cart.wheels) { w.vx = 430; w.vy = -150; }
    cart.rocket.fuseLeft = 0;
    cart.rocket.burnLeft = 140;
    cart.cargo.vx = 430; cart.cargo.vy = -150;
    spawnPart(world, 'ball', W * 0.58, groundY - 215, 0, 0).vx = 300;
    for (let i = 0; i < 12; i++) { stepWorld(world, 1 / 60); stepParticles(particles, 1 / 60); trackPeaks(); }
  } else if (name === 'boom') {
    clearWorld();
    buildPyramid(world, W * 0.52, groundY, 5, 0);
    buildTower(world, W * 0.82, groundY, 5, 0);
    const t1 = spawnPart(world, 'tnt', W * 0.52 - 40, groundY - 20, 0, 0);
    spawnPart(world, 'tnt', W * 0.52 + 44, groundY - 20, 0, 0);
    spawnPart(world, 'boulder', W * 0.2, groundY - 27, 0, 0);
    for (let i = 0; i < 30; i++) stepWorld(world, 1 / 60);
    const fx = { boom: (x, y, r) => { spawnFlash(particles, x, y, r + 30); spawnDebris(particles, x, y, 40, '#ffb03a', world.rng, 420); spawnDebris(particles, x, y, 22, '#c98d4b', world.rng, 280); } };
    detonateTnt(world, t1, fx);
    booms++;
    for (let i = 0; i < 9; i++) { stepWorld(world, 1 / 60); stepParticles(particles, 1 / 60); trackPeaks(); }
  }
  // mark any challenge the staged frame genuinely meets, the same
  // check the live loop runs — the card must agree with the counters
  checkChallenges();
  updateHud();
  renderChallenges();
}

// Test handle: the playtest drives the real game through this, the same
// way a player's hands do — spawn, step, read the counters back.
window.__crashlab = {
  world: () => world,
  counts: () => ({
    bodies: world.bodies.length,
    joints: world.joints.length,
    booms,
    peakHeight,
    peakSpeed,
    toppled: countToppled(),
  }),
  setTool: (name) => { tool = name; syncToolbar(); },
  setPart: (id) => { partId = id; },
};

// ---- boot ---------------------------------------------------------------------

buildToolbar();
resize();
window.addEventListener('resize', resize);

if (SHOT) {
  stageShot(SHOT);
  renderWorld(ctx, world, { w: W, h: H, groundY }, particles, {});
  window.__shotReady = SHOT;
  document.title = 'shot:' + SHOT;
} else {
  sceneYard();
  syncToolbar();
  let acc = 0;
  let last = performance.now();
  function frame(now) {
    acc += Math.min(100, now - last);
    last = now;
    while (acc >= 1000 / 60) {
      if (!paused) stepOnce();
      acc -= 1000 / 60;
    }
    let ghost = null;
    if (tool === 'build' && mouse.inside) {
      const def = partById(partId);
      ghost = {
        x: mouse.x, y: mouse.y, angle: buildAngle,
        shape: def.shape === 'circle' ? { type: 'circle', r: def.r } : { type: 'box', hw: def.hw, hh: def.hh },
        color: MATERIALS[def.material].color,
      };
    }
    renderWorld(ctx, world, { w: W, h: H, groundY }, particles, { ghost });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

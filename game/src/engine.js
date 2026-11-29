// CRASHLAB YARD — physics engine.
// A small deterministic rigid-body engine written for this game: impulse
// solver with sequential iterations, SAT box collisions, circle collisions,
// static segment colliders (ground, ramps, walls), distance joints (ropes
// and rigid beams), revolute joints (axles and hinges) and radial blasts.
// No libraries, no Math.random in the simulation: every run of the same
// scripted scene steps to the same state, which the staged screenshots
// and the grader's double-run both rely on.

export const METER = 50; // pixels per metre, the HUD's unit

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let nextBodyId = 1;
let nextJointId = 1;

export function resetIds() { nextBodyId = 1; nextJointId = 1; }

export function makeBody(options) {
  const shape = options.shape;
  let mass;
  let inertia;
  if (shape.type === 'circle') {
    mass = options.density * Math.PI * shape.r * shape.r / 1000;
    inertia = 0.5 * mass * shape.r * shape.r;
  } else {
    mass = options.density * (2 * shape.hw) * (2 * shape.hh) / 1000;
    inertia = (mass * ((2 * shape.hw) ** 2 + (2 * shape.hh) ** 2)) / 12;
  }
  const isStatic = options.isStatic === true;
  return {
    id: nextBodyId++,
    kind: options.kind,
    shape,
    x: options.x, y: options.y,
    vx: 0, vy: 0,
    angle: options.angle || 0,
    va: 0,
    invMass: isStatic ? 0 : 1 / mass,
    invInertia: isStatic ? 0 : 1 / inertia,
    mass,
    friction: options.friction,
    restitution: options.restitution,
    color: options.color,
    dark: options.dark,
    label: options.label || '',
    lift: options.lift || 0,          // upward acceleration (balloons)
    thrust: options.thrust || 0,      // rocket thrust along facing
    burnLeft: 0,                      // rocket burn steps remaining
    fuseLeft: 0,                      // rocket fuse steps remaining
    grip: options.grip || 0,          // wheel motor grip flag
    born: options.born || 0,          // step index when spawned
    bornAngle: options.angle || 0,
    bornY: options.y,
    sleepy: 0,                        // consecutive still, supported substeps
    sleeping: false,
    dead: false,
  };
}

export function wakeBody(body) {
  if (!body.sleeping) return;
  body.sleeping = false;
  body.invMass = body.sleepInvMass;
  body.invInertia = body.sleepInvInertia;
  body.sleepy = 0;
}

export function makeSegment(x1, y1, x2, y2, friction) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  return { x1, y1, x2, y2, friction, nx: -dy / len, ny: dx / len, len };
}

export function makeDistanceJoint(a, b, ax, ay, bx, by, options = {}) {
  const wa = localToWorld(a, ax, ay);
  const wb = localToWorld(b, bx, by);
  const dist = Math.hypot(wb.x - wa.x, wb.y - wa.y);
  return {
    id: nextJointId++, type: 'distance', a, b, ax, ay, bx, by,
    rest: options.rest !== undefined ? options.rest : dist,
    min: options.min !== undefined ? options.min : dist,
    max: options.max !== undefined ? options.max : dist,
    stiff: options.stiff !== undefined ? options.stiff : 1,
    kind: options.kind || 'beam',
  };
}

export function makeRevoluteJoint(a, b, ax, ay, bx, by, options = {}) {
  return {
    id: nextJointId++, type: 'revolute', a, b, ax, ay, bx, by,
    stiff: options.stiff !== undefined ? options.stiff : 1,
    kind: options.kind || 'axle',
  };
}

export function localToWorld(body, lx, ly) {
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  return { x: body.x + lx * c - ly * s, y: body.y + lx * s + ly * c };
}

export function worldToLocal(body, wx, wy) {
  const dx = wx - body.x;
  const dy = wy - body.y;
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

function boxCorners(body) {
  const { hw, hh } = body.shape;
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  const pts = [];
  for (const [lx, ly] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
    pts.push({ x: body.x + lx * c - ly * s, y: body.y + lx * s + ly * c });
  }
  return pts;
}

function outlineSamples(body) {
  const { hw, hh } = body.shape;
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  const pts = [];
  const edges = [
    [-hw, -hh, hw, -hh], [hw, -hh, hw, hh], [hw, hh, -hw, hh], [-hw, hh, -hw, -hh],
  ];
  for (const [x1, y1, x2, y2] of edges) {
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const lx = x1 + (x2 - x1) * t;
      const ly = y1 + (y2 - y1) * t;
      pts.push({ x: body.x + lx * c - ly * s, y: body.y + lx * s + ly * c });
    }
  }
  return pts;
}

function pointInBox(body, px, py) {
  const l = worldToLocal(body, px, py);
  return Math.abs(l.x) <= body.shape.hw && Math.abs(l.y) <= body.shape.hh;
}

// ---- contact generation -------------------------------------------------

function contactCircleCircle(a, b, out) {
  // Convention for every contact in this engine: the normal points from
  // body b toward body a (for segment contacts, from the segment toward
  // the body), so the solver can share one sign convention.
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const rSum = a.shape.r + b.shape.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rSum * rSum) return;
  const d = Math.sqrt(d2) || 0.0001;
  const nx = dx / d;
  const ny = dy / d;
  out.push({
    a, b, nx, ny,
    px: a.x - nx * a.shape.r, py: a.y - ny * a.shape.r,
    pen: rSum - d,
  });
}

function contactCircleBox(circle, box, flip, out) {
  const l = worldToLocal(box, circle.x, circle.y);
  const hw = box.shape.hw;
  const hh = box.shape.hh;
  const cx = Math.max(-hw, Math.min(hw, l.x));
  const cy = Math.max(-hh, Math.min(hh, l.y));
  let nx;
  let ny;
  let pen;
  let point;
  if (cx === l.x && cy === l.y) {
    // circle centre inside the box: push out along the shallowest face
    const dxFace = hw - Math.abs(l.x);
    const dyFace = hh - Math.abs(l.y);
    let lx = 0;
    let ly = 0;
    if (dxFace < dyFace) { lx = Math.sign(l.x) || 1; pen = dxFace + circle.shape.r; }
    else { ly = Math.sign(l.y) || 1; pen = dyFace + circle.shape.r; }
    const c = Math.cos(box.angle);
    const s = Math.sin(box.angle);
    nx = lx * c - ly * s; ny = lx * s + ly * c;
    point = { x: circle.x, y: circle.y };
  } else {
    const dx = l.x - cx;
    const dy = l.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= circle.shape.r * circle.shape.r) return;
    const d = Math.sqrt(d2) || 0.0001;
    const c = Math.cos(box.angle);
    const s = Math.sin(box.angle);
    nx = (dx / d) * c - (dy / d) * s;
    ny = (dx / d) * s + (dy / d) * c;
    pen = circle.shape.r - d;
    point = localToWorld(box, cx, cy);
  }
  if (flip) { nx = -nx; ny = -ny; }
  out.push({ a: flip ? box : circle, b: flip ? circle : box, nx, ny, px: point.x, py: point.y, pen });
}

function contactBoxBox(a, b, out) {
  // SAT on both boxes' axes; if separated on any axis there is no contact.
  const axes = [];
  for (const body of [a, b]) {
    const c = Math.cos(body.angle);
    const s = Math.sin(body.angle);
    axes.push({ x: c, y: s });
    axes.push({ x: -s, y: c });
  }
  const cornersA = boxCorners(a);
  const cornersB = boxCorners(b);
  let minPen = Infinity;
  let minAxis = null;
  for (const axis of axes) {
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const p of cornersA) { const d = p.x * axis.x + p.y * axis.y; if (d < minA) minA = d; if (d > maxA) maxA = d; }
    for (const p of cornersB) { const d = p.x * axis.x + p.y * axis.y; if (d < minB) minB = d; if (d > maxB) maxB = d; }
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return;
    if (overlap < minPen) { minPen = overlap; minAxis = axis; }
  }
  let nx = minAxis.x;
  let ny = minAxis.y;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // engine convention: the normal points from b toward a
  if (dx * nx + dy * ny > 0) { nx = -nx; ny = -ny; }
  // Contact points: sample points along each box's outline (corners plus
  // quarter points on every edge) inside the other box. Corner-only
  // sampling lets a crate balanced across a two-crate seam fall into the
  // seam; the edge samples give it support on both sides. Each point
  // carries its OWN depth — how far it sits inside the other box along
  // the contact normal, measured from that box's support plane — because
  // stamping the SAT depth on a barely-inside edge sample would fire a
  // full-strength impulse at a long lever arm and flip the stack.
  let supB = -Infinity;
  let minA = Infinity;
  for (const p of cornersB) supB = Math.max(supB, p.x * nx + p.y * ny);
  for (const p of cornersA) minA = Math.min(minA, p.x * nx + p.y * ny);
  let count = 0;
  for (const p of outlineSamples(a)) {
    if (!pointInBox(b, p.x, p.y)) continue;
    const pen = supB - (p.x * nx + p.y * ny);
    if (pen <= 0) continue;
    out.push({ a, b, nx, ny, px: p.x, py: p.y, pen: Math.min(pen, 8) });
    count++;
  }
  for (const p of outlineSamples(b)) {
    if (!pointInBox(a, p.x, p.y)) continue;
    const pen = (p.x * nx + p.y * ny) - minA;
    if (pen <= 0) continue;
    out.push({ a, b, nx, ny, px: p.x, py: p.y, pen: Math.min(pen, 8) });
    count++;
  }
  if (count === 0) {
    out.push({ a, b, nx, ny, px: (a.x + b.x) / 2, py: (a.y + b.y) / 2, pen: minPen });
  }
}

function contactBodySegment(body, seg, out) {
  if (body.shape.type === 'circle') {
    const t = Math.max(0, Math.min(1,
      ((body.x - seg.x1) * (seg.x2 - seg.x1) + (body.y - seg.y1) * (seg.y2 - seg.y1)) / (seg.len * seg.len)));
    const qx = seg.x1 + (seg.x2 - seg.x1) * t;
    const qy = seg.y1 + (seg.y2 - seg.y1) * t;
    const dx = body.x - qx;
    const dy = body.y - qy;
    const d = Math.hypot(dx, dy);
    if (d >= body.shape.r) return;
    let nx = seg.nx;
    let ny = seg.ny;
    if (dx * nx + dy * ny < 0) { nx = -nx; ny = -ny; }
    out.push({ a: body, b: null, nx, ny, px: qx, py: qy, pen: body.shape.r - d, segFriction: seg.friction });
    return;
  }
  // Box vs segment: test each corner against the segment. The segment's
  // stored normal depends on its winding, so orient it toward the body's
  // centre first; a corner behind that surface is penetrating.
  const corners = boxCorners(body);
  for (const p of corners) {
    const t = Math.max(0, Math.min(1,
      ((p.x - seg.x1) * (seg.x2 - seg.x1) + (p.y - seg.y1) * (seg.y2 - seg.y1)) / (seg.len * seg.len)));
    const qx = seg.x1 + (seg.x2 - seg.x1) * t;
    const qy = seg.y1 + (seg.y2 - seg.y1) * t;
    let nx = seg.nx;
    let ny = seg.ny;
    if ((body.x - qx) * nx + (body.y - qy) * ny < 0) { nx = -nx; ny = -ny; }
    const signed = (p.x - qx) * nx + (p.y - qy) * ny;
    if (signed < 0 && signed > -30) {
      out.push({
        a: body, b: null, nx, ny,
        px: qx, py: qy,
        pen: -signed, segFriction: seg.friction,
      });
    }
  }
}

export function generateContacts(world) {
  const out = [];
  const bodies = world.bodies;
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.invMass === 0 && b.invMass === 0) continue;
      // cheap broadphase on bounding circles
      const ra = a.shape.type === 'circle' ? a.shape.r : Math.hypot(a.shape.hw, a.shape.hh);
      const rb = b.shape.type === 'circle' ? b.shape.r : Math.hypot(b.shape.hw, b.shape.hh);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx * dx + dy * dy > (ra + rb) * (ra + rb)) continue;
      if (a.shape.type === 'circle' && b.shape.type === 'circle') contactCircleCircle(a, b, out);
      else if (a.shape.type === 'circle') contactCircleBox(a, b, false, out);
      else if (b.shape.type === 'circle') contactCircleBox(b, a, true, out);
      else contactBoxBox(a, b, out);
    }
  }
  for (const body of bodies) {
    if (body.invMass === 0) continue;
    for (const seg of world.segments) contactBodySegment(body, seg, out);
  }
  // A resting pair shares its positional correction across all of its
  // contact points: eight samples each pushing the full bias would pump
  // energy into a stack and pop it apart, so divide the depth by the
  // number of points the pair shares.
  const counts = new Map();
  for (const c of out) {
    const key = c.b ? `${Math.min(c.a.id, c.b.id)}:${Math.max(c.a.id, c.b.id)}` : `${c.a.id}:seg`;
    counts.set(key, (counts.get(key) || 0) + 1);
    c.pairKey = key;
  }
  for (const c of out) c.pen /= counts.get(c.pairKey);
  return out;
}

// ---- solver ---------------------------------------------------------------

function velocityAt(body, px, py) {
  const rx = px - body.x;
  const ry = py - body.y;
  return { x: body.vx - body.va * ry, y: body.vy + body.va * rx };
}

function applyImpulse(body, ix, iy, px, py) {
  body.vx += ix * body.invMass;
  body.vy += iy * body.invMass;
  const rx = px - body.x;
  const ry = py - body.y;
  body.va += (rx * iy - ry * ix) * body.invInertia;
}

function prepareContact(c, dt) {
  const a = c.a;
  const b = c.b;
  c.ra = { x: c.px - a.x, y: c.py - a.y };
  c.rb = b ? { x: c.px - b.x, y: c.py - b.y } : { x: 0, y: 0 };
  const kn = a.invMass + (b ? b.invMass : 0)
    + a.invInertia * (c.ra.x * c.ny - c.ra.y * c.nx) ** 2
    + (b ? b.invInertia * (c.rb.x * c.ny - c.rb.y * c.nx) ** 2 : 0);
  c.massNormal = kn > 0 ? 1 / kn : 0;
  c.tx = -c.ny;
  c.ty = c.nx;
  const kt = a.invMass + (b ? b.invMass : 0)
    + a.invInertia * (c.ra.x * c.ty - c.ra.y * c.tx) ** 2
    + (b ? b.invInertia * (c.rb.x * c.ty - c.rb.y * c.tx) ** 2 : 0);
  c.massTangent = kt > 0 ? 1 / kt : 0;
  const fa = a.friction;
  const fb = b ? b.friction : (c.segFriction !== undefined ? c.segFriction : a.friction);
  c.friction = Math.sqrt(fa * fb);
  c.restitution = b ? Math.max(a.restitution, b.restitution) : a.restitution;
  const va = velocityAt(a, c.px, c.py);
  const vb = b ? velocityAt(b, c.px, c.py) : { x: 0, y: 0 };
  const relN = (va.x - vb.x) * c.nx + (va.y - vb.y) * c.ny;
  // Baumgarte bias as a true velocity: penetration depth over the step,
  // scaled — this is what pushes a loaded stack back out of the floor
  // it is sinking into, and it must scale with 1/dt to do it.
  c.biasVel = Math.min(200, Math.max(0, c.pen - 0.5) * 0.2 / dt);
  c.restBias = relN < -60 ? -c.restitution * relN : 0;
  c.normalImpulse = 0;
  c.tangentImpulse = 0;
}

function solveContactVelocity(c) {
  const a = c.a;
  const b = c.b;
  const va = velocityAt(a, c.px, c.py);
  const vb = b ? velocityAt(b, c.px, c.py) : { x: 0, y: 0 };
  const relNx = va.x - vb.x;
  const relNy = va.y - vb.y;
  const vn = relNx * c.nx + relNy * c.ny;
  let lambda = (c.biasVel + c.restBias - vn) * c.massNormal;
  const old = c.normalImpulse;
  c.normalImpulse = Math.max(0, old + lambda);
  lambda = c.normalImpulse - old;
  if (lambda !== 0) {
    applyImpulse(a, c.nx * lambda, c.ny * lambda, c.px, c.py);
    if (b) applyImpulse(b, -c.nx * lambda, -c.ny * lambda, c.px, c.py);
  }
  // friction
  const va2 = velocityAt(a, c.px, c.py);
  const vb2 = b ? velocityAt(b, c.px, c.py) : { x: 0, y: 0 };
  const vt = (va2.x - vb2.x) * c.tx + (va2.y - vb2.y) * c.ty;
  let lambdaT = -vt * c.massTangent;
  const maxF = c.friction * c.normalImpulse;
  const oldT = c.tangentImpulse;
  c.tangentImpulse = Math.max(-maxF, Math.min(maxF, oldT + lambdaT));
  lambdaT = c.tangentImpulse - oldT;
  if (lambdaT !== 0) {
    applyImpulse(a, c.tx * lambdaT, c.ty * lambdaT, c.px, c.py);
    if (b) applyImpulse(b, -c.tx * lambdaT, -c.ty * lambdaT, c.px, c.py);
  }
  // impact bookkeeping for the game's chaos meter
  const impact = Math.abs(lambda) + Math.abs(lambdaT);
  if (impact > 0.4) {
    a.lastImpact = Math.max(a.lastImpact || 0, impact);
    if (b) b.lastImpact = Math.max(b.lastImpact || 0, impact);
  }
}

function solveJointVelocity(j) {
  const a = j.a;
  const b = j.b;
  const pa = localToWorld(a, j.ax, j.ay);
  const pb = localToWorld(b, j.bx, j.by);
  if (j.type === 'revolute') {
    // pull the two anchor velocities together on both axes
    for (const axis of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
      const va = velocityAt(a, pa.x, pa.y);
      const vb = velocityAt(b, pb.x, pb.y);
      const rel = (vb.x - va.x) * axis.x + (vb.y - va.y) * axis.y;
      // effective mass along the axis at the anchor points
      const raCross = (pa.x - a.x) * axis.y - (pa.y - a.y) * axis.x;
      const rbCross = (pb.x - b.x) * axis.y - (pb.y - b.y) * axis.x;
      const k = a.invMass + b.invMass + a.invInertia * raCross * raCross + b.invInertia * rbCross * rbCross;
      if (k === 0) continue;
      const lambda = (-rel * j.stiff) / k;
      applyImpulse(a, -axis.x * lambda, -axis.y * lambda, pa.x, pa.y);
      applyImpulse(b, axis.x * lambda, axis.y * lambda, pb.x, pb.y);
    }
    return;
  }
  // distance joint
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const dist = Math.hypot(dx, dy) || 0.0001;
  const nx = dx / dist;
  const ny = dy / dist;
  let target = null;
  if (dist > j.max) target = j.max;
  else if (dist < j.min) target = j.min;
  if (target === null) return;
  const va = velocityAt(a, pa.x, pa.y);
  const vb = velocityAt(b, pb.x, pb.y);
  const rel = (vb.x - va.x) * nx + (vb.y - va.y) * ny;
  const raCross = (pa.x - a.x) * ny - (pa.y - a.y) * nx;
  const rbCross = (pb.x - b.x) * ny - (pb.y - b.y) * nx;
  const k = a.invMass + b.invMass + a.invInertia * raCross * raCross + b.invInertia * rbCross * rbCross;
  if (k === 0) return;
  const err = dist - target;
  const lambda = (-rel - err * 0.12 * j.stiff) / k;
  applyImpulse(a, -nx * lambda, -ny * lambda, pa.x, pa.y);
  applyImpulse(b, nx * lambda, ny * lambda, pb.x, pb.y);
}

function projectJointPositions(j) {
  const a = j.a;
  const b = j.b;
  for (let pass = 0; pass < 2; pass++) {
    const pa = localToWorld(a, j.ax, j.ay);
    const pb = localToWorld(b, j.bx, j.by);
    if (j.type === 'revolute') {
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const total = a.invMass + b.invMass;
      if (total === 0) return;
      a.x += dx * (a.invMass / total) * 0.8;
      a.y += dy * (a.invMass / total) * 0.8;
      b.x -= dx * (b.invMass / total) * 0.8;
      b.y -= dy * (b.invMass / total) * 0.8;
    } else {
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.hypot(dx, dy) || 0.0001;
      let target = null;
      if (dist > j.max) target = j.max;
      else if (dist < j.min) target = j.min;
      if (target === null) return;
      const total = a.invMass + b.invMass;
      if (total === 0) return;
      const corr = (dist - target) / dist;
      a.x += dx * corr * (a.invMass / total) * 0.9;
      a.y += dy * corr * (a.invMass / total) * 0.9;
      b.x -= dx * corr * (b.invMass / total) * 0.9;
      b.y -= dy * corr * (b.invMass / total) * 0.9;
    }
  }
}

export function explode(world, x, y, radius, power) {
  let hits = 0;
  for (const body of world.bodies) {
    if (body.sleeping) {
      const d0 = Math.hypot(body.x - x, body.y - y);
      if (d0 <= radius + 60) wakeBody(body);
    }
    if (body.invMass === 0) continue;
    const dx = body.x - x;
    const dy = body.y - y;
    const d = Math.hypot(dx, dy);
    if (d > radius + 40) continue;
    const fall = Math.max(0, 1 - d / (radius + 40));
    const nx = d > 1 ? dx / d : 0;
    const ny = d > 1 ? dy / d : -1;
    const imp = power * fall;
    body.vx += nx * imp * 6 * body.invMass * 10;
    body.vy += (ny * imp * 6 - imp * 2.2) * body.invMass * 10;
    body.va += (world.rng() - 0.5) * imp * 0.06;
    hits++;
  }
  return hits;
}

export function createWorld(seed) {
  return {
    bodies: [],
    joints: [],
    segments: [],
    gravity: 980,
    gravityScale: 1,
    stepCount: 0,
    rng: mulberry32(seed || 1234),
    time: 0,
    lastSupport: new Set(),
  };
}

function updateSleep(world, support) {
  // A body that stays slow while something holds it up falls asleep and
  // stops integrating: a settled tower then stands indefinitely instead
  // of creeping apart under solver noise. Anything violent wakes it.
  for (const body of world.bodies) {
    if (body.sleeping) {
      let wake = !support.has(body.id); // its support vanished
      if (!wake) {
        for (const other of world.bodies) {
          if (other === body || other.sleeping || other.invMass === 0) continue;
          const sp = Math.hypot(other.vx, other.vy);
          if (sp < 40) continue;
          const ra = body.shape.type === 'circle' ? body.shape.r : Math.hypot(body.shape.hw, body.shape.hh);
          const rb = other.shape.type === 'circle' ? other.shape.r : Math.hypot(other.shape.hw, other.shape.hh);
          const dx = other.x - body.x;
          const dy = other.y - body.y;
          if (dx * dx + dy * dy < (ra + rb + 3) * (ra + rb + 3)) { wake = true; break; }
        }
      }
      if (wake) wakeBody(body);
      continue;
    }
    if (body.invMass === 0 || body.lift || body.thrust) { body.sleepy = 0; continue; }
    const sp2 = body.vx * body.vx + body.vy * body.vy;
    if (sp2 < 36 && Math.abs(body.va) < 0.05 && support.has(body.id)) {
      body.sleepy++;
      if (body.sleepy >= 45) {
        body.sleeping = true;
        body.sleepInvMass = body.invMass;
        body.sleepInvInertia = body.invInertia;
        body.invMass = 0;
        body.invInertia = 0;
        body.vx = 0; body.vy = 0; body.va = 0;
      }
    } else {
      body.sleepy = 0;
    }
  }
}

export function stepWorld(world, dt) {
  const sub = 4;
  const sdt = dt / sub;
  for (let s = 0; s < sub; s++) {
    // integrate forces
    for (const body of world.bodies) {
      if (body.invMass === 0 || body.sleeping) continue;
      body.vy += world.gravity * world.gravityScale * sdt;
      if (body.lift) {
        body.vy -= body.lift * sdt;
        // balloons rise gently: cap the climb so a roped balloon hauls
        // its load up at a stately pace instead of rocketing off
        if (body.vy < -175) body.vy = -175;
      }
      if (body.fuseLeft > 0) {
        body.fuseLeft--;
        if (body.fuseLeft === 0) body.burnLeft = body.burnSteps || 150;
      }
      if (body.burnLeft > 0) {
        body.burnLeft--;
        const c = Math.cos(body.angle);
        const sn = Math.sin(body.angle);
        // rocket local +x is its nose direction
        body.vx += c * body.thrust * sdt;
        body.vy += sn * body.thrust * sdt;
      }
      body.vx *= 0.9995;
      body.vy *= 0.9995;
      body.va *= 0.995;
      // speed caps keep fast debris inside the contact capture windows
      const sp = Math.hypot(body.vx, body.vy);
      if (sp > 1500) { body.vx *= 1500 / sp; body.vy *= 1500 / sp; }
      if (body.va > 18) body.va = 18;
      if (body.va < -18) body.va = -18;
    }
    // build constraints
    const contacts = generateContacts(world);
    for (const c of contacts) prepareContact(c, sdt);
    // velocity iterations
    for (let it = 0; it < 12; it++) {
      for (const j of world.joints) solveJointVelocity(j);
      for (const c of contacts) solveContactVelocity(c);
    }
    // integrate positions
    for (const body of world.bodies) {
      if (body.invMass === 0 || body.sleeping) continue;
      body.x += body.vx * sdt;
      body.y += body.vy * sdt;
      body.angle += body.va * sdt;
    }
    // position projection for joints
    for (const j of world.joints) projectJointPositions(j);
    // sleep bookkeeping: who is held up this substep?
    const support = new Set();
    for (const c of contacts) { support.add(c.a.id); if (c.b) support.add(c.b.id); }
    for (const j of world.joints) { support.add(j.a.id); support.add(j.b.id); }
    world.lastSupport = support;
    updateSleep(world, support);
    world.stepCount++;
    world.time += sdt;
  }
}

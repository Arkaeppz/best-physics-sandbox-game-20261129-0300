// CRASHLAB YARD — the canvas renderer.
// Draws the yard (skyline, cranes, striped ground, a metre ruler), every
// body with material detail (wood grain, steel rivets, TNT labels, balloon
// shine, rocket flame), the joints (ropes sag, beams are steel, chains
// link), speed trails, dust, debris and blast flashes. Presentation only:
// nothing here feeds back into the simulation.

import { METER, localToWorld } from './engine.js';

export function createParticles() {
  return { list: [], flashes: [] };
}

export function spawnDebris(particles, x, y, count, color, rng, speed = 260) {
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const v = 40 + rng() * speed;
    particles.list.push({
      x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120,
      life: 0.7 + rng() * 0.9, age: 0,
      size: 2 + rng() * 4, color, spin: (rng() - 0.5) * 9, angle: rng() * 3,
    });
  }
}

export function spawnFlash(particles, x, y, radius) {
  particles.flashes.push({ x, y, radius, age: 0, life: 0.28 });
}

export function stepParticles(particles, dt) {
  for (const p of particles.list) {
    p.age += dt;
    p.vy += 620 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.angle += p.spin * dt;
  }
  particles.list = particles.list.filter((p) => p.age < p.life);
  for (const f of particles.flashes) f.age += dt;
  particles.flashes = particles.flashes.filter((f) => f.age < f.life);
}

function drawBackground(ctx, w, h, groundY, time) {
  const sky = ctx.createLinearGradient(0, 0, 0, groundY);
  sky.addColorStop(0, '#7ec8f7');
  sky.addColorStop(0.7, '#bfe6fb');
  sky.addColorStop(1, '#e8f7ff');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, groundY);
  // sun
  ctx.fillStyle = '#fff3b0';
  ctx.beginPath(); ctx.arc(w - 90, 52, 26, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,243,176,0.35)';
  ctx.beginPath(); ctx.arc(w - 90, 52, 40, 0, Math.PI * 2); ctx.fill();
  // clouds (drift is a pure function of the step clock: deterministic)
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 5; i++) {
    const cx = ((i * 331 + time * 6) % (w + 240)) - 120;
    const cy = 30 + (i % 3) * 26;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 44, 13, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 30, cy + 3, 30, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // skyline silhouettes
  ctx.fillStyle = '#a8c6de';
  const blocks = [0, 90, 210, 300, 470, 560, 720, 830, 990, 1080];
  const heights = [86, 130, 70, 150, 96, 120, 64, 140, 84, 110];
  for (let i = 0; i < blocks.length; i++) {
    const bx = blocks[i] % w;
    ctx.fillRect(bx, groundY - heights[i], 84, heights[i]);
  }
  // cranes
  ctx.strokeStyle = '#7d9db8';
  ctx.lineWidth = 5;
  for (const cx of [w * 0.22, w * 0.78]) {
    ctx.beginPath();
    ctx.moveTo(cx, groundY);
    ctx.lineTo(cx, groundY - 190);
    ctx.lineTo(cx + 120, groundY - 190);
    ctx.moveTo(cx, groundY - 190);
    ctx.lineTo(cx - 44, groundY - 158);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + 96, groundY - 190);
    ctx.lineTo(cx + 96, groundY - 148);
    ctx.stroke();
    ctx.lineWidth = 5;
  }
}

function drawGround(ctx, w, h, groundY) {
  ctx.fillStyle = '#5b4a38';
  ctx.fillRect(0, groundY, w, h - groundY);
  ctx.fillStyle = '#6e5942';
  ctx.fillRect(0, groundY, w, 8);
  // hazard stripe lip
  for (let x = 0; x < w; x += 28) {
    ctx.fillStyle = (x / 28) % 2 === 0 ? '#f7b731' : '#2f2a26';
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, groundY - 5, 28, 5);
    ctx.clip();
    ctx.fillRect(x - 4, groundY - 5, 34, 5);
    ctx.restore();
  }
  // faint build grid over the yard
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += METER) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, groundY); ctx.stroke();
  }
  for (let y = groundY - METER; y > 0; y -= METER) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
}

export function drawRuler(ctx, groundY, heightPx) {
  // the metre ruler up the left edge: the "how tall did we build" read
  ctx.fillStyle = 'rgba(20,32,44,0.55)';
  ctx.fillRect(0, 0, 34, groundY);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let m = 1; m * METER <= groundY; m++) {
    const y = groundY - m * METER;
    ctx.fillRect(24, y, 10, 2);
    ctx.fillText(String(m) + 'm', 12, y + 3);
  }
  void heightPx;
}

function drawSegment(ctx, seg) {
  if (seg.isRamp) {
    // steel wedge under the slope line
    const dx = (seg.x2 - seg.x1);
    const dy = (seg.y2 - seg.y1);
    const lowEnd = dy > 0 ? { x: seg.x1, y: seg.y1 } : { x: seg.x2, y: seg.y2 };
    const highEnd = dy > 0 ? { x: seg.x2, y: seg.y2 } : { x: seg.x1, y: seg.y1 };
    ctx.fillStyle = '#7d8ea1';
    ctx.beginPath();
    ctx.moveTo(lowEnd.x, lowEnd.y);
    ctx.lineTo(highEnd.x, highEnd.y);
    ctx.lineTo(highEnd.x, highEnd.y + 90);
    ctx.lineTo(lowEnd.x, lowEnd.y + 90);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let i = 0; i < 5; i++) {
      const t = i / 5;
      ctx.fillRect(lowEnd.x + dx * t - 2, lowEnd.y + dy * t - 2, 4, 4);
    }
    ctx.strokeStyle = '#42505e';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
    return;
  }
  ctx.strokeStyle = 'rgba(0,0,0,0)';
  ctx.beginPath();
  ctx.moveTo(seg.x1, seg.y1);
  ctx.lineTo(seg.x2, seg.y2);
  ctx.stroke();
}

function drawJoint(ctx, joint) {
  const pa = localToWorld(joint.a, joint.ax, joint.ay);
  const pb = localToWorld(joint.b, joint.bx, joint.by);
  if (joint.kind === 'rope' || joint.kind === 'chain') {
    ctx.strokeStyle = joint.kind === 'chain' ? '#3c4652' : '#8a6b42';
    ctx.lineWidth = joint.kind === 'chain' ? 3 : 2;
    ctx.setLineDash(joint.kind === 'chain' ? [5, 4] : []);
    ctx.beginPath();
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2 + Math.hypot(pb.x - pa.x, pb.y - pa.y) * 0.08;
    ctx.moveTo(pa.x, pa.y);
    ctx.quadraticCurveTo(mx, my, pb.x, pb.y);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }
  if (joint.kind === 'axle') {
    ctx.fillStyle = '#2f3842';
    ctx.beginPath(); ctx.arc(pa.x, pa.y, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#cfd9e3';
    ctx.beginPath(); ctx.arc(pa.x, pa.y, 2.2, 0, Math.PI * 2); ctx.fill();
    return;
  }
  // weld / beam: a steel bar between the anchors
  ctx.strokeStyle = '#5d7186';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.stroke();
}

function bodyPath(ctx, body) {
  ctx.beginPath();
  if (body.shape.type === 'circle') {
    ctx.arc(0, 0, body.shape.r, 0, Math.PI * 2);
  } else {
    ctx.rect(-body.shape.hw, -body.shape.hh, body.shape.hw * 2, body.shape.hh * 2);
  }
}

function drawBody(ctx, body) {
  ctx.save();
  ctx.translate(body.x, body.y);
  ctx.rotate(body.angle);
  bodyPath(ctx, body);
  ctx.fillStyle = body.color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = body.dark;
  ctx.stroke();
  const hw = body.shape.type === 'box' ? body.shape.hw : body.shape.r;
  const hh = body.shape.type === 'box' ? body.shape.hh : body.shape.r;
  if (body.kind === 'crate' || body.kind === 'chassis') {
    ctx.strokeStyle = body.dark;
    ctx.lineWidth = 2;
    ctx.strokeRect(-hw + 5, -hh + 5, hw * 2 - 10, hh * 2 - 10);
    ctx.beginPath();
    ctx.moveTo(-hw + 5, -hh + 5); ctx.lineTo(hw - 5, hh - 5);
    ctx.moveTo(hw - 5, -hh + 5); ctx.lineTo(-hw + 5, hh - 5);
    ctx.stroke();
  } else if (body.kind === 'plank' || body.kind === 'beam') {
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1.5;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-hw + 4, i * hh * 0.45);
      ctx.lineTo(hw - 4, i * hh * 0.45);
      ctx.stroke();
    }
    if (body.kind === 'beam') {
      ctx.fillStyle = body.dark;
      for (const sx of [-hw + 8, hw - 8]) {
        ctx.beginPath(); ctx.arc(sx, 0, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
  } else if (body.kind === 'ball' || body.kind === 'wheel' || body.kind === 'boulder' || body.kind === 'balloon') {
    if (body.kind === 'wheel') {
      ctx.strokeStyle = body.dark;
      ctx.lineWidth = 4;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * body.shape.r, Math.sin(a) * body.shape.r);
        ctx.stroke();
      }
      ctx.fillStyle = '#2f3842';
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    } else if (body.kind === 'balloon') {
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath(); ctx.ellipse(-body.shape.r * 0.35, -body.shape.r * 0.4, 5, 8, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = body.dark;
      ctx.beginPath();
      ctx.moveTo(-4, body.shape.r); ctx.lineTo(4, body.shape.r); ctx.lineTo(0, body.shape.r + 6);
      ctx.closePath(); ctx.fill();
    } else if (body.kind === 'boulder') {
      ctx.fillStyle = 'rgba(0,0,0,0.15)';
      ctx.beginPath(); ctx.arc(-6, -4, 6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(8, 7, 4.5, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, body.shape.r * 0.62, -0.4, 1.1);
      ctx.stroke();
    }
  } else if (body.kind === 'tnt') {
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(hh * 0.85)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TNT', 0, 1);
  } else if (body.kind === 'rocket') {
    // nose cone + fins + flame while burning
    ctx.fillStyle = '#e2543e';
    ctx.beginPath();
    ctx.moveTo(hw, -hh); ctx.lineTo(hw + 13, 0); ctx.lineTo(hw, hh);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = body.dark;
    ctx.fillRect(-hw, -hh - 5, 9, 8);
    ctx.fillRect(-hw, hh - 3, 9, 8);
    ctx.fillStyle = '#bfe8f5';
    ctx.beginPath(); ctx.arc(hw * 0.3, 0, 4.4, 0, Math.PI * 2); ctx.fill();
    if (body.burnLeft > 0) {
      const flick = 14 + Math.sin(body.id * 37.7) * 4;
      ctx.fillStyle = '#ffb03a';
      ctx.beginPath();
      ctx.moveTo(-hw, -hh * 0.6); ctx.lineTo(-hw - flick - 12, 0); ctx.lineTo(-hw, hh * 0.6);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.moveTo(-hw, -hh * 0.32); ctx.lineTo(-hw - flick, 0); ctx.lineTo(-hw, hh * 0.32);
      ctx.closePath(); ctx.fill();
    } else if (body.fuseLeft > 0) {
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath(); ctx.arc(-hw - 3, -hh - 6, 3, 0, Math.PI * 2); ctx.fill();
    }
  } else if (body.kind === 'iceblock') {
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.5, hh * 0.4); ctx.lineTo(0, -hh * 0.5); ctx.lineTo(hw * 0.45, hh * 0.2);
    ctx.stroke();
  }
  ctx.restore();
  // speed trail for fast movers
  const speed = Math.hypot(body.vx, body.vy);
  if (speed > 420) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(body.x, body.y);
    ctx.lineTo(body.x - body.vx * 0.06, body.y - body.vy * 0.06);
    ctx.stroke();
  }
}

export function renderWorld(ctx, world, view, particles, options = {}) {
  const { w, h, groundY } = view;
  ctx.clearRect(0, 0, w, h);
  drawBackground(ctx, w, h, groundY, world.time);
  drawGround(ctx, w, h, groundY);
  for (const seg of world.segments) drawSegment(ctx, seg);
  for (const joint of world.joints) drawJoint(ctx, joint);
  for (const body of world.bodies) drawBody(ctx, body);
  // particles
  for (const p of particles.list) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  for (const f of particles.flashes) {
    const t = f.age / f.life;
    const grad = ctx.createRadialGradient(f.x, f.y, 4, f.x, f.y, f.radius);
    grad.addColorStop(0, 'rgba(255,240,180,0.95)');
    grad.addColorStop(0.4, 'rgba(255,150,50,0.75)');
    grad.addColorStop(1, 'rgba(255,80,30,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.radius * (0.5 + t * 0.8), 0, Math.PI * 2);
    ctx.fill();
  }
  drawRuler(ctx, groundY, 0);
  if (options.ghost) {
    // the translucent part preview under the cursor while building
    const g = options.ghost;
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle || 0);
    ctx.fillStyle = g.color;
    if (g.shape.type === 'circle') {
      ctx.beginPath(); ctx.arc(0, 0, g.shape.r, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillRect(-g.shape.hw, -g.shape.hh, g.shape.hw * 2, g.shape.hh * 2);
    }
    ctx.restore();
  }
}

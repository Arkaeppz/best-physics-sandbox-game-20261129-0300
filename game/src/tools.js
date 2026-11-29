// CRASHLAB YARD — the player's tools.
// Build (spawn the selected part), Grab (drag and fling any body), Rope
// (link two bodies), Pin (freeze a body in place / unfreeze), Bomb
// (detonate at the cursor, or set a TNT off) and Erase. Tools are pure
// operations on the world plus a little drag state; game.js owns the DOM.

import {
  makeDistanceJoint, localToWorld, worldToLocal, explode,
} from './engine.js';
import { spawnPart } from './parts.js';

export const TOOLS = [
  { id: 'build', name: 'Build', key: 'B', hint: 'click the yard to drop the selected part; R rotates it' },
  { id: 'grab', name: 'Grab', key: 'G', hint: 'drag any part and let go to fling it' },
  { id: 'rope', name: 'Rope', key: 'T', hint: 'click two parts to string a rope between them' },
  { id: 'pin', name: 'Pin', key: 'P', hint: 'click a part to freeze it mid-air; click again to free it' },
  { id: 'bomb', name: 'Bomb', key: 'X', hint: 'click anywhere to detonate; clicking TNT sets it off' },
  { id: 'erase', name: 'Erase', key: 'E', hint: 'click a part to remove it and its joints' },
];

export function toolById(id) {
  return TOOLS.find((t) => t.id === id);
}

export function bodyAt(world, x, y) {
  for (let i = world.bodies.length - 1; i >= 0; i--) {
    const body = world.bodies[i];
    const l = worldToLocal(body, x, y);
    if (body.shape.type === 'circle') {
      if (Math.hypot(l.x, l.y) <= body.shape.r) return body;
    } else if (Math.abs(l.x) <= body.shape.hw && Math.abs(l.y) <= body.shape.hh) {
      return body;
    }
  }
  return null;
}

export function toolBuild(world, partId, x, y, angle, step) {
  return spawnPart(world, partId, x, y, angle, step);
}

export function toolRope(world, a, b, pointA, pointB) {
  const la = worldToLocal(a, pointA.x, pointA.y);
  const lb = worldToLocal(b, pointB.x, pointB.y);
  const joint = makeDistanceJoint(a, b, la.x, la.y, lb.x, lb.y, { kind: 'rope', min: 0, stiff: 0.85 });
  joint.max = Math.max(24, joint.rest);
  joint.rest = joint.max;
  world.joints.push(joint);
  return joint;
}

export function toolPin(world, body) {
  if (body.invMass === 0) {
    // restore from the stored dynamic values
    if (body.savedInvMass) {
      body.invMass = body.savedInvMass;
      body.invInertia = body.savedInvInertia;
      body.pinned = false;
    }
  } else {
    body.savedInvMass = body.invMass;
    body.savedInvInertia = body.invInertia;
    body.invMass = 0;
    body.invInertia = 0;
    body.vx = 0; body.vy = 0; body.va = 0;
    body.pinned = true;
  }
  return body.pinned === true;
}

export function toolErase(world, body) {
  world.bodies = world.bodies.filter((b) => b !== body);
  world.joints = world.joints.filter((j) => j.a !== body && j.b !== body);
}

export function toolBomb(world, x, y, radius, power) {
  return explode(world, x, y, radius, power);
}

export function detonateTnt(world, body, effects) {
  const hits = explode(world, body.x, body.y, 130, 30);
  effects.boom(body.x, body.y, 130);
  // chain: nearby TNT goes off a beat later, handled by game.js timers
  const chained = [];
  for (const other of world.bodies) {
    if (other !== body && other.kind === 'tnt') {
      const d = Math.hypot(other.x - body.x, other.y - body.y);
      if (d < 150) chained.push(other);
    }
  }
  toolErase(world, body);
  return { hits, chained };
}

export function grabStart(world, x, y) {
  const body = bodyAt(world, x, y);
  if (!body || body.invMass === 0) return null;
  return { body, dx: body.x - x, dy: body.y - y, px: x, py: y, vx: 0, vy: 0 };
}

export function grabMove(grab, x, y) {
  grab.vx = (x - grab.px) * 14;
  grab.vy = (y - grab.py) * 14;
  grab.px = x;
  grab.py = y;
  grab.body.x = x + grab.dx;
  grab.body.y = y + grab.dy;
  grab.body.vx = 0;
  grab.body.vy = 0;
  grab.body.va *= 0.8;
}

export function grabEnd(grab) {
  grab.body.vx = Math.max(-900, Math.min(900, grab.vx));
  grab.body.vy = Math.max(-900, Math.min(900, grab.vy));
}

export function anchorPoint(body) {
  return localToWorld(body, 0, 0);
}

import RAPIER from "@dimforge/rapier2d-deterministic-compat";
import { cosDeg, sinDeg } from "./math";
import { StateHash } from "./hash";
import { simplify, stadium } from "./strokes";
import type { Layout, ReplayResult, Shot } from "./types";

export const TICK_RATE = 60;
export const GROUND_Y = 360; // px
const PX_PER_M = 50;
const STROKE_RADIUS_PX = 4;
const CROWN_RADIUS_PX = 12;
const PROJECTILE_RADIUS_PX = 6;
const LAUNCH_X_PX = 100;
const LAUNCH_Y_PX = 330;
const SPEED_PER_POWER = 0.25; // m/s per power point
const SIMPLIFY_EPS_PX = 2;

let ready: Promise<void> | null = null;
/** Load the WASM once. Call before runReplay. */
export function initSim(): Promise<void> {
  return (ready ??= RAPIER.init());
}

const mx = (px: number) => px / PX_PER_M;
const my = (px: number) => (GROUND_Y - px) / PX_PER_M; // flip: Rapier y is up

export function runReplay(layout: Layout, shots: readonly Shot[], ticks = 45 * TICK_RATE): ReplayResult {
  const world = new RAPIER.World({ x: 0, y: -9.81 });
  world.timestep = 1 / TICK_RATE;

  // Ground
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(mx(320), -0.5));
  world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.5).setFriction(1), ground);

  // Tower: one rigid body per stroke, one convex stadium collider per segment
  const bodies: RAPIER.RigidBody[] = [];
  for (const stroke of layout.strokes) {
    const pts = simplify(stroke, SIMPLIFY_EPS_PX);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    if (pts.length === 1) {
      world.createCollider(RAPIER.ColliderDesc.ball(mx(STROKE_RADIUS_PX)).setTranslation(mx(pts[0]![0]), my(pts[0]![1])).setFriction(1).setRestitution(0), body);
    }
    for (let i = 1; i < pts.length; i++) {
      const hull = stadium(pts[i - 1]!, pts[i]!, STROKE_RADIUS_PX);
      const world2: number[] = [];
      for (let k = 0; k < hull.length; k += 2) world2.push(mx(hull[k]!), my(hull[k + 1]!));
      const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(world2));
      if (!desc) continue;
      world.createCollider(desc.setFriction(1).setRestitution(0), body);
    }
    bodies.push(body);
  }

  const crown = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(mx(layout.crown.x), my(layout.crown.y)),
  );
  world.createCollider(RAPIER.ColliderDesc.ball(mx(CROWN_RADIUS_PX)).setFriction(1).setRestitution(0), crown);
  bodies.push(crown);

  const queue = [...shots].sort((a, b) => a.tick - b.tick);
  let next = 0;
  const hash = new StateHash();
  const checkpoints: string[] = [];
  let crownFellAtTick: number | null = null;
  const crownGroundY = mx(CROWN_RADIUS_PX) + 0.02;

  for (let tick = 0; tick < ticks; tick++) {
    while (next < queue.length && queue[next]!.tick === tick) {
      const s = queue[next++]!;
      const p = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(mx(LAUNCH_X_PX), my(LAUNCH_Y_PX)).setCcdEnabled(true),
      );
      world.createCollider(RAPIER.ColliderDesc.ball(mx(PROJECTILE_RADIUS_PX)).setDensity(3).setFriction(1).setRestitution(0), p);
      const speed = s.power * SPEED_PER_POWER;
      p.setLinvel({ x: speed * cosDeg(s.angle), y: speed * sinDeg(s.angle) }, true);
      bodies.push(p);
    }

    world.step();

    for (const b of bodies) {
      const t = b.translation();
      hash.addNumber(t.x);
      hash.addNumber(t.y);
      hash.addNumber(b.rotation());
    }
    if (crownFellAtTick === null && crown.translation().y <= crownGroundY) crownFellAtTick = tick;
    if ((tick + 1) % TICK_RATE === 0) checkpoints.push(hash.hex());
  }

  world.free();
  return { finalHash: hash.hex(), checkpoints, crownFellAtTick, ticks };
}

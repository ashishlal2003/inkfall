import RAPIER from "@dimforge/rapier2d-deterministic-compat";
import { cosDeg, sinDeg } from "./math";
import { StateHash } from "./hash";
import { simplify, stadium, strokesTouch } from "./strokes";
import { CROWN_RADIUS_PX, LAUNCH_X_PX, LAUNCH_Y_PX, SPEED_PER_POWER, MIN_CROWN_TICKS, MIN_CROWN_Y, SETTLE_TICKS, WELD_OVERLAP_PX, inAnyZone, type Zone } from "./rules";
import type { Layout, ReplayResult, Shot } from "./types";

export const TICK_RATE = 60;
export const GROUND_Y = 360; // px
const PX_PER_M = 50;
export const GRAVITY = 9.81; // m/s^2
const STROKE_RADIUS_PX = 4;
const PROJECTILE_RADIUS_PX = 9;
const PEBBLE_DENSITY = 14;
/** Rolling resistance: the crown loses this much spin (rad/s^2) every tick. Holds it still on slopes under about 6 degrees. */
const CROWN_ROLL_DECEL = 12;
const SIMPLIFY_EPS_PX = 2;

let ready: Promise<void> | null = null;
/** Load the WASM once. Call before runReplay. */
export function initSim(): Promise<void> {
  return (ready ??= RAPIER.init());
}

const mx = (px: number) => px / PX_PER_M;
const my = (px: number) => (GROUND_Y - px) / PX_PER_M; // flip: Rapier y is up

const px = (m: number) => m * PX_PER_M;
const pyFromM = (m: number) => GROUND_Y - m * PX_PER_M;


export interface Snapshot {
  strokes: [number, number][][];
  crown: { x: number; y: number; r: number };
  shots: { x: number; y: number; r: number }[];
}

/**
 * One tower's physics world. Steps exactly one 1/60 s tick at a time.
 * Rendering reads snapshot(); that is the only place trig is used and it never feeds back into the sim.
 */
export class Sim {
  tick = 0;
  crownFellAtTick: number | null = null;
  /** Why the crown lost: it hit the ground, or stayed below the minimum line for 2 s. */
  crownFellReason: "ground" | "low" | "zone" | null = null;
  private world: RAPIER.World;
  private bodies: RAPIER.RigidBody[] = [];
  private strokeViews: { body: RAPIER.RigidBody; local: [number, number][] }[] = [];
  private crown: RAPIER.RigidBody;
  private shotBodies: RAPIER.RigidBody[] = [];
  private towerBodyCount = 0;
  private hash = new StateHash();
  private belowMin = 0;
  private inZone = 0;

  constructor(layout: Layout, private zones: readonly Zone[] = []) {
    const world = new RAPIER.World({ x: 0, y: -GRAVITY });
    world.timestep = 1 / TICK_RATE;
    this.world = world;

    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(mx(320), -0.5));
    world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.5).setFriction(1), ground);

    // Only strokes that truly OVERLAP (centre lines closer than WELD_OVERLAP_PX) are merged into one rigid body.
    // Overlapping separate bodies get shoved apart by the solver and the tower flies apart (DESIGN.md D27).
    // Strokes that merely rest on, or sit near, each other stay separate bodies and the physics decides if they hold.
    const simple = layout.strokes.map((st) => simplify(st, SIMPLIFY_EPS_PX));
    const parent = simple.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < simple.length; i++) for (let j = i + 1; j < simple.length; j++) {
      if (find(i) !== find(j) && strokesTouch(simple[i]!, simple[j]!, WELD_OVERLAP_PX)) parent[find(j)] = find(i);
    }
    const groupBody = new Map<number, RAPIER.RigidBody>();
    simple.forEach((pts, si) => {
      const root = find(si);
      let body = groupBody.get(root);
      if (!body) {
        body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
        groupBody.set(root, body);
        this.bodies.push(body);
      }
      if (pts.length === 1) {
        world.createCollider(RAPIER.ColliderDesc.ball(mx(STROKE_RADIUS_PX)).setTranslation(mx(pts[0]![0]), my(pts[0]![1])).setFriction(1).setRestitution(0), body);
      }
      for (let i = 1; i < pts.length; i++) {
        const hull = stadium(pts[i - 1]!, pts[i]!, STROKE_RADIUS_PX);
        const m: number[] = [];
        for (let k = 0; k < hull.length; k += 2) m.push(mx(hull[k]!), my(hull[k + 1]!));
        const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(m));
        if (!desc) continue;
        world.createCollider(desc.setFriction(1).setRestitution(0), body);
      }
      this.strokeViews.push({ body, local: pts.map((p) => [mx(p[0]), my(p[1])] as [number, number]) });
    });

    this.crown = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(mx(layout.crown.x), my(layout.crown.y)));
    world.createCollider(RAPIER.ColliderDesc.ball(mx(CROWN_RADIUS_PX)).setFriction(1).setRestitution(0), this.crown);
    this.bodies.push(this.crown);
    this.towerBodyCount = this.bodies.length; // everything after this index is a shot
  }

  /** Spawn a shot at the launch point. angle: integer degrees above horizontal. power: 0..100. */
  addShot(angle: number, power: number): void {
    const p = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(mx(LAUNCH_X_PX), my(LAUNCH_Y_PX)).setCcdEnabled(true).setAngularDamping(2),
    );
    this.world.createCollider(RAPIER.ColliderDesc.ball(mx(PROJECTILE_RADIUS_PX)).setDensity(PEBBLE_DENSITY).setFriction(1).setRestitution(0), p);
    const speed = power * SPEED_PER_POWER;
    p.setLinvel({ x: speed * cosDeg(angle), y: speed * sinDeg(angle) }, true);
    this.bodies.push(p);
    this.shotBodies.push(p);
  }

  step(): void {
    // Rolling resistance (arithmetic only, so still deterministic).
    const w = this.crown.angvel();
    if (w !== 0) {
      const drop = CROWN_ROLL_DECEL / TICK_RATE;
      this.crown.setAngvel(Math.abs(w) <= drop ? 0 : w > 0 ? w - drop : w + drop, true);
    }
    this.world.step();
    for (const b of this.bodies) {
      const t = b.translation();
      this.hash.addNumber(t.x);
      this.hash.addNumber(t.y);
      this.hash.addNumber(b.rotation());
    }
    if (this.crownFellAtTick === null) {
      const y = this.crown.translation().y;
      if (y <= mx(CROWN_RADIUS_PX) + 0.02) { this.crownFellAtTick = this.tick; this.crownFellReason = "ground"; }
      else {
        if (pyFromM(y) > MIN_CROWN_Y) {
          if (++this.belowMin >= MIN_CROWN_TICKS) { this.crownFellAtTick = this.tick; this.crownFellReason = "low"; }
        } else this.belowMin = 0;
        if (inAnyZone(this.zones, px(this.crown.translation().x), pyFromM(y))) {
          if (++this.inZone >= MIN_CROWN_TICKS && this.crownFellAtTick === null) { this.crownFellAtTick = this.tick; this.crownFellReason = "zone"; }
        } else this.inZone = 0;
      }
    }
    this.tick++;
  }

  /**
   * Run the settle phase in one go: the tower and crown fall into place for SETTLE_TICKS (3 s).
   * The live game does the same thing one tick at a time during the 3-2-1 so players can watch,
   * then calls beginAttack(). The server replay uses this shortcut. Both give identical states.
   */
  settle(): void {
    for (let i = 0; i < SETTLE_TICKS; i++) this.step();
    this.beginAttack();
  }

  /** End of settling: attack tick 0 is the settled state. A crown on the ground or below the line now counts against its owner. */
  beginAttack(): void {
    this.tick = 0;
    this.crownFellAtTick = null;
    this.crownFellReason = null;
    this.belowMin = 0;
    this.inZone = 0;
  }

  /** Shots still in play: on screen and still moving. A shot at rest, or past the right edge, is finished. */
  activeShots(): number {
    let n = 0;
    for (const b of this.shotBodies) {
      const t = b.translation();
      const v = b.linvel();
      if (px(t.x) <= 700 && v.x * v.x + v.y * v.y >= 0.15 * 0.15) n++;
    }
    return n;
  }

  /** True when nothing is moving: no shot in play and every part of the tower and the crown is at rest. */
  isQuiet(): boolean {
    if (this.activeShots() > 0) return false;
    for (let i = 0; i < this.towerBodyCount; i++) {
      const b = this.bodies[i]!;
      const v = b.linvel();
      if (v.x * v.x + v.y * v.y > 0.1 * 0.1 || Math.abs(b.angvel()) > 0.2) return false;
    }
    return true;
  }

  /** Crown speed in m/s. Used to check the tower has come to rest. */
  crownSpeed(): number {
    const v = this.crown.linvel();
    return Math.sqrt(v.x * v.x + v.y * v.y);
  }

  get hashHex(): string {
    return this.hash.hex();
  }

  /** Crown height in pixels above ground (bigger = higher). Used for the time-out rule. */
  crownHeightPx(): number {
    return GROUND_Y - pyFromM(this.crown.translation().y);
  }

  snapshot(): Snapshot {
    const strokes = this.strokeViews.map(({ body, local }) => {
      const t = body.translation();
      const a = body.rotation();
      const c = Math.cos(a);
      const s = Math.sin(a);
      return local.map(([x, y]) => [px(t.x + c * x - s * y), pyFromM(t.y + s * x + c * y)] as [number, number]);
    });
    const ct = this.crown.translation();
    return {
      strokes,
      crown: { x: px(ct.x), y: pyFromM(ct.y), r: CROWN_RADIUS_PX },
      shots: this.shotBodies.map((b) => {
        const t = b.translation();
        return { x: px(t.x), y: pyFromM(t.y), r: PROJECTILE_RADIUS_PX };
      }),
    };
  }

  free(): void {
    this.world.free();
  }
}

export function runReplay(layout: Layout, shots: readonly Shot[], ticks = 45 * TICK_RATE, zones: readonly Zone[] = []): ReplayResult {
  const sim = new Sim(layout, zones);
  sim.settle();
  const queue = [...shots].sort((a, b) => a.tick - b.tick);
  let next = 0;
  const checkpoints: string[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    while (next < queue.length && queue[next]!.tick === tick) {
      const s = queue[next++]!;
      sim.addShot(s.angle, s.power);
    }
    sim.step();
    if ((tick + 1) % TICK_RATE === 0) checkpoints.push(sim.hashHex);
  }
  const result: ReplayResult = { finalHash: sim.hashHex, checkpoints, crownFellAtTick: sim.crownFellAtTick, ticks };
  sim.free();
  return result;
}

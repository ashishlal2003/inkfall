import { ATTACK_TICKS, COOLDOWN_TICKS, GRAVITY, LAUNCH_X_PX, LAUNCH_Y_PX, ROUNDS, RoundJudge, SETTLE_TICKS, SPEED_PER_POWER, Sim, TICK_RATE, type Layout, type Shot, type Verdict, type Zone } from "@inkfall/sim";
import { drawBackdrop, drawCrown, drawShots, drawStrokes, fitCanvas, toWorld } from "./draw";

const MAX_PULL_PX = 120;
const MAX_STEPS_PER_FRAME = 30; // when following the server's clock, catch up in bursts but never freeze the page

/** Solo: a scripted opponent fires at your tower on a fixed schedule. Online: the opponent's real shots arrive from the server. */
export interface IncomingShots {
  /** Shots that take effect on my tower at this attack tick (or earlier, if they arrived late). */
  due(tick: number): Shot[];
}

export class BotShots implements IncomingShots {
  private k = 0;
  constructor(private ammo: number) {}
  private shot(k: number): Shot {
    const angles = [8, 12, 10, 15, 6];
    const powers = [70, 85, 95, 80, 90];
    return { tick: 150 + k * 270, angle: angles[k % 5]!, power: powers[k % 5]! };
  }
  due(tick: number): Shot[] {
    const s = this.shot(this.k);
    if (this.k < this.ammo && tick === s.tick) { this.k++; return [s]; }
    return [];
  }
}

/** The opponent's shots as they arrive over the network. A shot that arrives after its tick is applied at the next tick instead. */
export class NetShots implements IncomingShots {
  private queue: Shot[] = [];
  lateCount = 0;
  push(s: Shot, currentTick: number) { if (s.tick < currentTick) this.lateCount++; this.queue.push(s); }
  due(tick: number): Shot[] {
    const out = this.queue.filter((s) => s.tick <= tick).sort((a, b) => a.tick - b.tick);
    if (out.length) this.queue = this.queue.filter((s) => s.tick > tick);
    return out;
  }
}

export interface BattleUi {
  targetCv: HTMLCanvasElement; meCv: HTMLCanvasElement; mePanel: HTMLElement;
  round: HTMLElement; time: HTMLElement; ammo: HTMLElement; msg: HTMLElement;
  countdown: HTMLElement; oppLabel: HTMLElement;
}

export interface BattleOptions {
  ui: BattleUi;
  myLayout: Layout;
  opponentLayout: Layout;
  /** HTML for the label above the opponent's panel (name and flag, or the AI badge). */
  opponentLabel: string;
  round: number;
  zones: readonly Zone[];
  incoming: IncomingShots;
  /** Ticks between releasing a shot and it taking effect: 0 in solo, INPUT_DELAY_TICKS online. */
  shotDelay: number;
  /** Called when I fire (online: send it to the server). `shot.tick` is the tick it takes effect. */
  onFire?: (shot: Shot) => void;
  /** Called once when the local judge decides the round. Solo ends the round here; online sends a claim and waits for the server. */
  onVerdict: (v: Verdict) => void;
  /** Online: follow the server's clock. The 3-2-1 starts at `revealStartsAt` (server time). Without it, a local clock is used. */
  clock?: { revealStartsAt: number; now: () => number };
  /** Resume: shots already fired in this round, to be replayed while catching up. `mine` land on the opponent's tower. */
  history?: { mine: Shot[]; theirs: Shot[] };
}

/**
 * One round of shooting, solo or online. The rules of when a round ends live in RoundJudge, shared with the server, so this class
 * only runs the two towers, takes input, and draws.
 */
export class Battle {
  private me: Sim; private target: Sim;
  /** Ticks since the 3-2-1 began (0 to 179 is the settle, attack ticks follow). */
  private global = 0;
  private tick = 0; // attack ticks completed
  private acc = 0; private last = 0; private raf = 0;
  private phase: "reveal" | "attack" = "reveal";
  private ammoLeft: number;
  private lastShotTick = -Infinity;
  private mineQueue: Shot[] = [];
  private mineUsed = 0; private theirsUsed = 0;
  private judge: RoundJudge;
  private aim: { from: [number, number]; to: [number, number] } | null = null;
  private done = false;
  readonly shotLog: Shot[] = [];
  private onAim = (e: PointerEvent) => this.pointer(e);
  private onCancel = () => (this.aim = null);

  constructor(private o: BattleOptions) {
    const { ui } = o;
    this.me = new Sim(o.myLayout, o.zones);
    this.target = new Sim(o.opponentLayout, o.zones);
    this.judge = new RoundJudge(ROUNDS[o.round]!.ammo);
    this.ammoLeft = ROUNDS[o.round]!.ammo;
    ui.oppLabel.innerHTML = o.opponentLabel;
    ui.countdown.hidden = false;
    ui.countdown.textContent = "3";
    ui.round.textContent = `Round ${o.round + 1}`;
    this.say("Watch the towers settle…");
    const c = ui.targetCv;
    c.addEventListener("pointerdown", this.onAim);
    c.addEventListener("pointermove", this.onAim);
    c.addEventListener("pointerup", this.onAim);
    c.addEventListener("pointercancel", this.onCancel);

    if (o.history) {
      // Resuming: shots I already fired are queued (and count against my ammo); the opponent's go to the incoming source's owner.
      this.mineQueue = o.history.mine.map((s) => ({ ...s }));
      this.ammoLeft -= o.history.mine.length;
      this.lastShotTick = o.history.mine.reduce((m, s) => Math.max(m, s.tick), -Infinity);
    }
    this.last = performance.now();
    if (o.clock) this.catchUp(Infinity); // jump straight to where the server's clock says we are
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  stop() {
    cancelAnimationFrame(this.raf);
    const c = this.o.ui.targetCv;
    c.removeEventListener("pointerdown", this.onAim);
    c.removeEventListener("pointermove", this.onAim);
    c.removeEventListener("pointerup", this.onAim);
    c.removeEventListener("pointercancel", this.onCancel);
    this.me.free(); this.target.free();
  }

  /** The attack tick right now, for scheduling shots. */
  currentTick(): number { return this.tick; }
  isDone(): boolean { return this.done; }

  /** Slingshot: pull back from where you touched; the shot flies the opposite way. */
  private pointer(e: PointerEvent) {
    if (this.done || this.phase !== "attack") return;
    const p = toWorld(this.o.ui.targetCv, e);
    if (e.type === "pointerdown") { this.o.ui.targetCv.setPointerCapture(e.pointerId); this.aim = { from: p, to: p }; return; }
    if (!this.aim) return;
    this.aim.to = p;
    if (e.type === "pointerup") {
      const s = this.shotFromAim();
      this.aim = null;
      if (!s) return;
      if (this.ammoLeft <= 0) return this.say("Out of ammo.");
      const effective = this.tick + this.o.shotDelay;
      if (effective - this.lastShotTick < COOLDOWN_TICKS) return this.say("Reloading…");
      const shot: Shot = { tick: effective, angle: s.angle, power: s.power };
      this.mineQueue.push(shot);
      this.shotLog.push(shot);
      this.lastShotTick = effective;
      this.ammoLeft--;
      this.o.onFire?.(shot);
    }
  }

  private shotFromAim(): { angle: number; power: number } | null {
    if (!this.aim) return null;
    const dx = this.aim.from[0] - this.aim.to[0];
    const dy = this.aim.from[1] - this.aim.to[1];
    const len = Math.hypot(dx, dy);
    const power = Math.min(100, Math.round((len / MAX_PULL_PX) * 100));
    if (power < 10 || dx <= 0) return null;
    // The client may use Math.atan2: only the integer angle and power go into the sim.
    const angle = Math.max(0, Math.min(80, Math.round((Math.atan2(-dy, dx) * 180) / Math.PI)));
    return { angle, power };
  }

  say(t: string) { this.o.ui.msg.textContent = t; }

  /** Step until the server's clock is reached (online only). */
  private catchUp(limit: number) {
    const clock = this.o.clock!;
    const target = Math.floor(((clock.now() - clock.revealStartsAt) * TICK_RATE) / 1000);
    let n = 0;
    while (this.global < target && !this.done && n++ < limit) this.stepOnce();
  }

  private frame(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.done) {
      if (this.o.clock) this.catchUp(MAX_STEPS_PER_FRAME);
      else {
        this.acc += dt;
        while (this.acc >= 1 / TICK_RATE && !this.done) { this.acc -= 1 / TICK_RATE; this.stepOnce(); }
      }
    }
    this.render();
    if (!this.done || this.o.clock) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** 3-2-1: both towers step with no shots so players watch the crowns drop and settle. Then the attack starts at tick 0. */
  private stepReveal() {
    this.me.step(); this.target.step();
    this.global++;
    this.o.ui.countdown.textContent = String(Math.max(1, Math.ceil((SETTLE_TICKS - this.global) / TICK_RATE)));
    if (this.global >= SETTLE_TICKS) {
      this.me.beginAttack(); this.target.beginAttack();
      this.phase = "attack";
      this.o.ui.countdown.textContent = "FIRE!";
      this.say("Drag back on the opponent, release to shoot.");
      setTimeout(() => { this.o.ui.countdown.hidden = true; }, 900);
    }
  }

  private stepOnce() {
    if (this.phase === "reveal") return this.stepReveal();
    const t = this.tick;
    // Shots I fired land on the opponent's tower; the opponent's land on mine. Both take effect at the start of their tick.
    const mine = this.mineQueue.filter((s) => s.tick <= t);
    if (mine.length) {
      this.mineQueue = this.mineQueue.filter((s) => s.tick > t);
      for (const s of mine) { this.target.addShot(s.angle, s.power); this.mineUsed++; }
    }
    for (const s of this.o.incoming.due(t)) {
      this.me.addShot(s.angle, s.power); this.theirsUsed++;
      this.o.ui.mePanel.querySelector(".warn")?.classList.add("on");
      setTimeout(() => this.o.ui.mePanel.querySelector(".warn")?.classList.remove("on"), 400);
    }
    this.me.step(); this.target.step();
    this.tick++; this.global++;
    // The judge's seats: 0 = me, 1 = the opponent. Each seat's "used" counts that player's shots that have taken effect.
    const v = this.judge.afterTick(this.tick, [this.me, this.target], [this.mineUsed, this.theirsUsed]);
    if (v) { this.done = true; this.o.onVerdict(v); }
  }

  private render() {
    this.drawPanel(this.o.ui.targetCv, this.target, true);
    this.drawPanel(this.o.ui.meCv, this.me, false);
    const left = Math.max(0, Math.ceil((ATTACK_TICKS - this.tick) / TICK_RATE));
    this.o.ui.time.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    const n = ROUNDS[this.o.round]!.ammo;
    this.o.ui.ammo.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < n - this.ammoLeft ? "used" : ""}"></i>`).join("");
  }

  private drawPanel(cv: HTMLCanvasElement, sim: Sim, aimable: boolean) {
    const ctx = fitCanvas(cv);
    const snap = sim.snapshot();
    drawBackdrop(ctx, { launcher: true, minLine: "faint", zones: this.o.zones });
    drawStrokes(ctx, snap.strokes);
    drawCrown(ctx, snap.crown.x, snap.crown.y, snap.crown.r);
    drawShots(ctx, snap.shots);
    if (aimable && this.aim) this.drawAim(ctx);
  }

  private drawAim(ctx: CanvasRenderingContext2D) {
    const s = this.shotFromAim();
    if (!s) return;
    // Preview arc from the launcher dot. Same constants and formula as the sim (drawing only, so Math.cos/sin are fine here).
    const rad = (s.angle * Math.PI) / 180, v = s.power * SPEED_PER_POWER;
    ctx.fillStyle = "#15151b";
    for (let t = 0.04; t < 4; t += 0.06) {
      const x = LAUNCH_X_PX + v * Math.cos(rad) * t * 50;
      const y = LAUNCH_Y_PX - (v * Math.sin(rad) * t - 0.5 * GRAVITY * t * t) * 50;
      if (y > 360 || x > 640) break;
      ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
    }
  }
}

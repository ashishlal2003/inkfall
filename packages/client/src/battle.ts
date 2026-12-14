import { ATTACK_TICKS, GRAVITY, LAUNCH_X_PX, LAUNCH_Y_PX, ROUNDS, SPEED_PER_POWER, Sim, TICK_RATE, type Layout, type Shot } from "@inkfall/sim";
import { drawBackdrop, drawCrown, drawShots, drawStrokes, fitCanvas, toWorld } from "./draw";

export type Outcome = "win" | "lose" | "draw";
const COOLDOWN_TICKS = 30;
const MAX_PULL_PX = 120;
const COUNTDOWN_S = 3;

/** A scripted opponent: fires at your tower on a fixed schedule so incoming shots exist. Replaced by a real player in P3. */
function botShot(k: number): Shot {
  const angles = [8, 12, 10, 15, 6];
  const powers = [70, 85, 95, 80, 90];
  return { tick: 150 + k * 270, angle: angles[k % 5]!, power: powers[k % 5]! };
}

export interface BattleUi {
  targetCv: HTMLCanvasElement; meCv: HTMLCanvasElement; mePanel: HTMLElement;
  round: HTMLElement; time: HTMLElement; ammo: HTMLElement; msg: HTMLElement;
}

export class Battle {
  private me: Sim; private target: Sim;
  private tick = 0; private acc = 0; private last = 0; private raf = 0;
  private countdownLeft = COUNTDOWN_S;
  private ammoLeft: number; private cooldown = 0;
  private pending: Shot | null = null;
  private botK = 0;
  private aim: { from: [number, number]; to: [number, number] } | null = null;
  private done = false;
  /** Everything the player fired. P2 stores this and the server replays it. */
  readonly shotLog: Shot[] = [];
  private onAim = (e: PointerEvent) => this.pointer(e);

  constructor(private ui: BattleUi, myLayout: Layout, targetLayout: Layout, private round: number, private onDone: (o: Outcome) => void) {
    this.me = new Sim(myLayout);
    this.target = new Sim(targetLayout);
    // Towers fall into place first, exactly as the server will do when it replays the round.
    this.me.settle(); this.target.settle();
    this.ammoLeft = ROUNDS[round]!.ammo;
    const c = ui.targetCv;
    c.addEventListener("pointerdown", this.onAim);
    c.addEventListener("pointermove", this.onAim);
    c.addEventListener("pointerup", this.onAim);
    c.addEventListener("pointercancel", () => (this.aim = null));
    this.ui.round.textContent = `Round ${round + 1} · ${ROUNDS[round]!.mat}`;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  stop() {
    cancelAnimationFrame(this.raf);
    const c = this.ui.targetCv;
    c.removeEventListener("pointerdown", this.onAim);
    c.removeEventListener("pointermove", this.onAim);
    c.removeEventListener("pointerup", this.onAim);
    this.me.free(); this.target.free();
  }

  /** Slingshot: pull back from where you touched; the shot flies the opposite way. */
  private pointer(e: PointerEvent) {
    if (this.done || this.countdownLeft > 0) return;
    const p = toWorld(this.ui.targetCv, e);
    if (e.type === "pointerdown") { this.ui.targetCv.setPointerCapture(e.pointerId); this.aim = { from: p, to: p }; return; }
    if (!this.aim) return;
    this.aim.to = p;
    if (e.type === "pointerup") {
      const s = this.shotFromAim();
      this.aim = null;
      if (!s) return;
      if (this.ammoLeft <= 0) return this.say("Out of ammo.");
      if (this.cooldown > 0) return this.say("Reloading…");
      this.pending = { tick: this.tick, angle: s.angle, power: s.power };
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

  private say(t: string) { this.ui.msg.textContent = t; }

  private frame(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.countdownLeft > 0) {
      this.countdownLeft -= dt;
      this.say(this.countdownLeft > 0 ? `Towers revealed. Fire in ${Math.ceil(this.countdownLeft)}…` : "Fire! Drag back on the opponent, release to shoot.");
    } else if (!this.done) {
      this.acc += dt;
      while (this.acc >= 1 / TICK_RATE && !this.done) { this.acc -= 1 / TICK_RATE; this.stepOnce(); }
    }
    this.render();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private stepOnce() {
    if (this.pending) {
      const s = this.pending; this.pending = null;
      this.target.addShot(s.angle, s.power);
      this.shotLog.push({ ...s, tick: this.tick });
      this.ammoLeft--; this.cooldown = COOLDOWN_TICKS;
    }
    const bot = botShot(this.botK);
    if (this.botK < ROUNDS[this.round]!.ammo && this.tick === bot.tick) {
      this.me.addShot(bot.angle, bot.power); this.botK++;
      this.ui.mePanel.querySelector(".warn")?.classList.add("on");
      setTimeout(() => this.ui.mePanel.querySelector(".warn")?.classList.remove("on"), 400);
    }
    if (this.cooldown > 0) this.cooldown--;
    this.me.step(); this.target.step();
    this.tick++;

    const mf = this.me.crownFellAtTick, tf = this.target.crownFellAtTick;
    if (mf !== null || tf !== null) {
      this.finish(mf !== null && tf !== null ? "draw" : tf !== null ? "win" : "lose");
    } else if (this.tick >= ATTACK_TICKS) {
      const a = this.me.crownHeightPx(), b = this.target.crownHeightPx();
      this.finish(a === b ? "draw" : a > b ? "win" : "lose");
    }
  }

  private finish(o: Outcome) {
    this.done = true;
    this.onDone(o);
  }

  private render() {
    this.drawPanel(this.ui.targetCv, this.target, true);
    this.drawPanel(this.ui.meCv, this.me, false);
    const left = Math.max(0, Math.ceil((ATTACK_TICKS - this.tick) / TICK_RATE));
    this.ui.time.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    const n = ROUNDS[this.round]!.ammo;
    this.ui.ammo.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < n - this.ammoLeft ? "used" : ""}"></i>`).join("");
  }

  private drawPanel(cv: HTMLCanvasElement, sim: Sim, aimable: boolean) {
    const ctx = fitCanvas(cv);
    const snap = sim.snapshot();
    drawBackdrop(ctx, { launcher: true });
    drawStrokes(ctx, snap.strokes, ROUNDS[this.round]!.mat);
    drawCrown(ctx, snap.crown.x, snap.crown.y, snap.crown.r);
    drawShots(ctx, snap.shots);
    if (aimable && this.aim) this.drawAim(ctx);
  }

  private drawAim(ctx: CanvasRenderingContext2D) {
    const a = this.aim!;
    // Pull line: from where you touched to where your finger is now.
    ctx.strokeStyle = "#55555f"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(a.from[0], a.from[1]); ctx.lineTo(a.to[0], a.to[1]); ctx.stroke(); ctx.setLineDash([]);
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

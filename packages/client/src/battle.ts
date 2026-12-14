import { ATTACK_TICKS, GRAVITY, LAUNCH_X_PX, LAUNCH_Y_PX, ROUNDS, SETTLE_TICKS, SPEED_PER_POWER, Sim, TICK_RATE, type Layout, type BankTower, type Shot, type Zone } from "@inkfall/sim";
import { AI_BADGE } from "./players";
import { drawBackdrop, drawCrown, drawShots, drawStrokes, fitCanvas, toWorld } from "./draw";

/** win/lose: a crown fell. draw: both fell together (replay the round). tie: both sides ran out of shots, nobody scores. */
export type Outcome = "win" | "lose" | "draw" | "tie";
const COOLDOWN_TICKS = 30;
const QUIET_TICKS_FOR_TIE = 60; // 1 s of stillness
const MAX_PULL_PX = 120;

/** A scripted opponent: fires at your tower on a fixed schedule so incoming shots exist. Replaced by a real player in P3. */
function botShot(k: number): Shot {
  const angles = [8, 12, 10, 15, 6];
  const powers = [70, 85, 95, 80, 90];
  return { tick: 150 + k * 270, angle: angles[k % 5]!, power: powers[k % 5]! };
}

export interface BattleUi {
  targetCv: HTMLCanvasElement; meCv: HTMLCanvasElement; mePanel: HTMLElement;
  round: HTMLElement; time: HTMLElement; ammo: HTMLElement; msg: HTMLElement;
  countdown: HTMLElement; oppLabel: HTMLElement;
}

export class Battle {
  private me: Sim; private target: Sim;
  private tick = 0; private acc = 0; private last = 0; private raf = 0;
  /** "reveal" = the 3-2-1 where both towers and crowns fall into place on screen; then the attack. */
  private phase: "reveal" | "attack" = "reveal";
  private revealTick = 0;
  private ammoLeft: number; private cooldown = 0;
  private pending: Shot | null = null;
  private botK = 0;
  private quietTicks = 0;
  private aim: { from: [number, number]; to: [number, number] } | null = null;
  private done = false;
  /** Everything the player fired. P2 stores this and the server replays it. */
  readonly shotLog: Shot[] = [];
  private onAim = (e: PointerEvent) => this.pointer(e);

  constructor(private ui: BattleUi, myLayout: Layout, opponent: BankTower, private round: number, private zones: readonly Zone[], private onDone: (o: Outcome, reason: string) => void) {
    this.me = new Sim(myLayout, zones);
    this.target = new Sim(opponent.layout, zones);
    ui.oppLabel.innerHTML = `${AI_BADGE} ${opponent.name}`;
    ui.countdown.hidden = false;
    this.ammoLeft = ROUNDS[round]!.ammo;
    const c = ui.targetCv;
    c.addEventListener("pointerdown", this.onAim);
    c.addEventListener("pointermove", this.onAim);
    c.addEventListener("pointerup", this.onAim);
    c.addEventListener("pointercancel", () => (this.aim = null));
    this.ui.round.textContent = `Round ${round + 1}`;
    this.say("Watch the towers settle…");
    this.ui.countdown.textContent = "3";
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
    if (this.done || this.phase !== "attack") return;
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
    if (!this.done) {
      this.acc += dt;
      while (this.acc >= 1 / TICK_RATE && !this.done) { this.acc -= 1 / TICK_RATE; this.stepOnce(); }
    }
    this.render();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** 3-2-1: step both worlds with no shots so players watch the crowns drop and settle. Then the attack starts at tick 0. */
  private stepReveal() {
    this.me.step(); this.target.step();
    this.revealTick++;
    this.ui.countdown.textContent = String(Math.max(1, Math.ceil((SETTLE_TICKS - this.revealTick) / TICK_RATE)));
    if (this.revealTick >= SETTLE_TICKS) {
      this.me.beginAttack(); this.target.beginAttack();
      this.phase = "attack";
      this.ui.countdown.textContent = "FIRE!";
      this.say("Drag back on the opponent, release to shoot.");
      setTimeout(() => { this.ui.countdown.hidden = true; }, 900);
    }
  }

  private stepOnce() {
    if (this.phase === "reveal") return this.stepReveal();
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
    const stalemate = this.outOfShots() && this.me.isQuiet() && this.target.isQuiet();
    if (!stalemate) this.quietTicks = 0;
    const why = (who: string, r: "ground" | "low" | "zone" | null) => (r === "ground" ? `${who} crown hit the ground.` : r === "zone" ? `${who} crown stayed in a red zone for 2 seconds.` : `${who} crown stayed below the red line for 2 seconds.`);
    if (mf !== null || tf !== null) {
      if (mf !== null && tf !== null) this.finish("draw", `${why("Your", this.me.crownFellReason)} ${why("Their", this.target.crownFellReason)}`);
      else if (tf !== null) this.finish("win", why("Their", this.target.crownFellReason));
      else this.finish("lose", why("Your", this.me.crownFellReason));
    } else if (stalemate) {
      // Nobody can shoot any more and nothing is moving: waiting would change nothing, so call it a tie.
      if (++this.quietTicks >= QUIET_TICKS_FOR_TIE) this.finish("tie", "Both sides are out of shots and nothing is moving.");
    } else if (this.tick >= ATTACK_TICKS) {
      const a = this.me.crownHeightPx(), b = this.target.crownHeightPx();
      this.finish(a === b ? "draw" : a > b ? "win" : "lose", "Time ran out: the higher crown wins.");
    }
  }

  private outOfShots(): boolean {
    return this.ammoLeft <= 0 && this.botK >= ROUNDS[this.round]!.ammo;
  }

  private finish(o: Outcome, reason: string) {
    this.done = true;
    this.onDone(o, reason);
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
    drawBackdrop(ctx, { launcher: true, minLine: "faint", zones: this.zones });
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

import { crownSupported, inkUsed, MIN_CROWN_Y, ROUNDS, ZONE, type Layout } from "@inkfall/sim";
import { drawBackdrop, drawCrown, drawStrokes, fitCanvas, toWorld } from "./draw";

type P = [number, number];
const MIN_STEP_PX = 3;

/** The drawing screen: strokes, ink budget, undo, crown placement. Pure UI state; the rules live in @inkfall/sim. */
export class BuildScreen {
  round = 0;
  private strokes: P[][] = [];
  private cur: P[] | null = null;
  private crown: { x: number; y: number } | null = null;
  private mode: "draw" | "crown" = "draw";
  locked = false;
  private ctx: CanvasRenderingContext2D;

  constructor(private cv: HTMLCanvasElement, private ui: { fill: HTMLElement; txt: HTMLElement; msg: HTMLElement }) {
    this.ctx = fitCanvas(cv);
    cv.addEventListener("pointerdown", (e) => this.down(e));
    cv.addEventListener("pointermove", (e) => this.move(e));
    cv.addEventListener("pointerup", () => this.end());
    cv.addEventListener("pointercancel", () => this.end());
    window.addEventListener("resize", () => this.draw());
  }

  private budget() { return ROUNDS[this.round]!.ink; }
  private used() { return inkUsed(this.strokes); }
  msg(t: string, kind: "" | "ok" | "bad" = "") { this.ui.msg.textContent = t; this.ui.msg.className = "msg " + kind; }

  setMode(m: "draw" | "crown") {
    this.mode = m;
    this.msg(m === "crown" ? "Tap above your ink, over the dashed line." : "Draw inside the shaded zone.");
  }

  setRound(r: number) {
    this.round = r;
    while (this.strokes.length && this.used() > this.budget()) this.strokes.pop();
    this.dropCrownIfUnsupported();
    this.draw();
  }

  reset() { this.strokes = []; this.crown = null; this.cur = null; this.locked = false; this.msg("Cleared. Draw a base, then build up."); this.draw(); }
  unlock() { this.locked = false; this.draw(); }

  undo() {
    if (this.locked) return;
    this.strokes.pop();
    this.dropCrownIfUnsupported();
    this.draw();
  }

  layout(): Layout | null {
    if (!this.crown) return null;
    return { strokes: this.strokes.map((s) => s.map((p) => [p[0], p[1]] as P)), crown: { ...this.crown } };
  }

  private dropCrownIfUnsupported() {
    if (this.crown && !crownSupported(this.strokes, this.crown.x, this.crown.y)) {
      this.crown = null;
      this.msg("Your crown lost its support and was removed.", "bad");
    }
  }

  private down(e: PointerEvent) {
    if (this.locked) return;
    const p = toWorld(this.cv, e);
    if (this.mode === "crown") {
      if (p[0] < ZONE.x0 || p[0] > ZONE.x1) return this.msg("Place the crown inside the build zone.", "bad");
      if (p[1] >= MIN_CROWN_Y) return this.msg("Too low. The crown has to sit above the dashed line.", "bad");
      if (!crownSupported(this.strokes, p[0], p[1])) return this.msg("Nothing under it. Put the crown right above your ink.", "bad");
      this.crown = { x: p[0], y: p[1] };
      this.msg("Crown placed. Press Ready.", "ok");
      return this.draw();
    }
    if (p[0] < ZONE.x0 || p[0] > ZONE.x1 || p[1] > ZONE.groundY) return this.msg("Draw inside the shaded zone, above the ground.", "bad");
    if (this.used() >= this.budget()) return this.msg("Out of ink.", "bad");
    this.cv.setPointerCapture(e.pointerId);
    this.cur = [p];
    this.draw();
  }

  private move(e: PointerEvent) {
    if (!this.cur) return;
    // Touch screens batch fast finger movement; use every sample so lines stay smooth.
    const events = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
    for (const ev of events) {
      const p = toWorld(this.cv, ev);
      p[0] = Math.min(ZONE.x1, Math.max(ZONE.x0, p[0]));
      p[1] = Math.min(ZONE.groundY, p[1]);
      const l = this.cur[this.cur.length - 1]!;
      const d = Math.hypot(p[0] - l[0], p[1] - l[1]);
      if (d < MIN_STEP_PX) continue;
      if (this.used() + this.curLen() + d > this.budget()) { this.end(); this.msg("Out of ink.", "bad"); return; }
      this.cur.push(p);
    }
    this.draw();
  }

  private curLen() { return this.cur ? inkUsed([this.cur]) : 0; }

  private end() {
    if (!this.cur) return;
    this.strokes.push(this.cur);
    this.cur = null;
    this.dropCrownIfUnsupported();
    this.draw();
  }

  draw() {
    const ctx = (this.ctx = fitCanvas(this.cv));
    drawBackdrop(ctx, { zone: true, minLine: true });
    drawStrokes(ctx, this.cur ? [...this.strokes, this.cur] : this.strokes, ROUNDS[this.round]!.mat);
    if (this.crown) drawCrown(ctx, this.crown.x, this.crown.y, 12);
    const left = Math.max(0, this.budget() - this.used() - this.curLen());
    this.ui.fill.style.width = (left / this.budget()) * 100 + "%";
    this.ui.txt.textContent = `${Math.round(left)} / ${this.budget()}`;
  }
}

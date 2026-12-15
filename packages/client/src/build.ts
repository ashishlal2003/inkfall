import { CROWN_RADIUS_PX, inkUsed, MIN_STROKE_INK, ROUNDS, ZONE, type Layout, type Zone } from "@inkfall/sim";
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
  /** The red zones for this round (same for both players). */
  zones: readonly Zone[] = [];
  /** Called after every redraw so the page can update its checklist. */
  onChange: ((s: { strokes: number; crown: boolean }) => void) | null = null;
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
    this.msg(m === "crown" ? "Tap where the crown should start. It drops onto your tower." : "Draw anywhere inside the build area.");
  }

  setRound(r: number) {
    this.round = r;
    while (this.strokes.length && this.used() > this.budget()) this.strokes.pop();
    this.draw();
  }

  reset() { this.strokes = []; this.crown = null; this.cur = null; this.locked = false; this.msg("Cleared. Draw a base, then build up."); this.draw(); }
  unlock() { this.locked = false; this.draw(); }

  undo() {
    if (this.locked) return;
    this.strokes.pop();
    this.draw();
  }

  /** Finish any stroke in progress (used when time runs out). */
  commit() { this.end(); }

  /**
   * When the build timer runs out: submit what exists. No crown placed means it goes on the highest ink point.
   * Nothing drawn at all means a single dot with the crown beside it (you will lose that round).
   */
  autoLayout(): Layout {
    this.end();
    if (!this.strokes.length) return { strokes: [[[320, 350]]], crown: { x: 320, y: 330 } };
    let crown = this.crown;
    if (!crown) {
      let top = this.strokes[0]![0]!;
      for (const s of this.strokes) for (const p of s) if (p[1] < top[1]) top = p;
      crown = { x: top[0], y: Math.max(CROWN_RADIUS_PX, top[1] - 20) };
    }
    return { strokes: this.strokes.map((s) => s.map((p) => [p[0], p[1]] as P)), crown: { ...crown } };
  }

  /** Put a saved tower back on the canvas (rejoining a match during the build). */
  restore(l: Layout) {
    this.strokes = l.strokes.map((st) => st.map((p) => [p[0], p[1]] as P));
    this.crown = { x: l.crown.x, y: l.crown.y };
    this.cur = null;
    this.draw();
  }

  layout(): Layout | null {
    if (!this.crown) return null;
    return { strokes: this.strokes.map((s) => s.map((p) => [p[0], p[1]] as P)), crown: { ...this.crown } };
  }

  private down(e: PointerEvent) {
    if (this.locked) return;
    const p = toWorld(this.cv, e);
    if (this.mode === "crown") {
      if (p[0] < ZONE.x0 || p[0] > ZONE.x1) return this.msg("Place the crown inside the build area.", "bad");
      if (p[1] > ZONE.groundY - CROWN_RADIUS_PX) return this.msg("That is under the ground.", "bad");
      this.crown = { x: p[0], y: p[1] };
      this.msg("Crown placed. It will drop and settle when you press Ready.", "ok");
      return this.draw();
    }
    if (p[0] < ZONE.x0 || p[0] > ZONE.x1 || p[1] > ZONE.groundY) return this.msg("Draw inside the build area, above the ground.", "bad");
    if (this.budget() - this.used() < MIN_STROKE_INK) return this.msg("Out of ink.", "bad");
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
    this.draw();
  }

  draw() {
    const ctx = (this.ctx = fitCanvas(this.cv));
    drawBackdrop(ctx, { minLine: "full", zones: this.zones });
    drawStrokes(ctx, this.cur ? [...this.strokes, this.cur] : this.strokes);
    if (this.crown) drawCrown(ctx, this.crown.x, this.crown.y, 12);
    const left = Math.max(0, this.budget() - this.used() - this.curLen());
    this.ui.fill.style.width = (left / this.budget()) * 100 + "%";
    this.ui.txt.textContent = `${Math.round(left)} / ${this.budget()}`;
    this.onChange?.({ strokes: this.strokes.length, crown: this.crown !== null });
  }
}

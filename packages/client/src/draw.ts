import { LAUNCH_Y_PX, MIN_CROWN_Y, ZONE, type Zone } from "@inkfall/sim";

export const W = 640;
export const H = 400;
const INK = "#15151b";
const ACCENT = "#dc3f27";
const PAPER = "#ffffff";

/** Match the canvas backing store to its on-screen size and map world pixels (640x400) onto it. */
export function fitCanvas(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext("2d")!;
  ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
  return ctx;
}

/** Pointer position in world pixels. */
export function toWorld(c: HTMLCanvasElement, e: PointerEvent): [number, number] {
  const r = c.getBoundingClientRect();
  return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
}

export function drawBackdrop(ctx: CanvasRenderingContext2D, opts: { launcher?: boolean; minLine?: "full" | "faint"; zones?: readonly Zone[] }): void {
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, ZONE.groundY); ctx.lineTo(W, ZONE.groundY); ctx.stroke();
  ctx.lineWidth = 1;
  for (let x = -20; x < W + 20; x += 14) { ctx.beginPath(); ctx.moveTo(x, ZONE.groundY); ctx.lineTo(x + 10, ZONE.groundY + 12); ctx.stroke(); }
  if (opts.launcher) {
    // Shots enter from just off the left edge; mark the spot only during the attack.
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(2, LAUNCH_Y_PX, 5, 0, Math.PI * 2); ctx.fill();
  }
  if (opts.minLine) {
    // The red line is a rule of the game (see DESIGN.md D20): full strength while building, faint during the battle.
    const faint = opts.minLine === "faint";
    ctx.globalAlpha = faint ? 0.3 : 1;
    ctx.setLineDash([8, 6]); ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, MIN_CROWN_Y); ctx.lineTo(W, MIN_CROWN_Y); ctx.stroke(); ctx.setLineDash([]);
    if (!faint) { ctx.fillStyle = ACCENT; ctx.font = "13px system-ui,sans-serif"; ctx.fillText("minimum crown height", ZONE.x0 + 6, MIN_CROWN_Y - 6); }
    ctx.globalAlpha = 1;
  }
  if (opts.zones?.length) drawZones(ctx, opts.zones, opts.minLine === "faint");
}

/** Red zones: the crown must not rest here. Same rule as the red line, so same treatment: full on build, faint in battle. */
function drawZones(ctx: CanvasRenderingContext2D, zones: readonly Zone[], faint: boolean): void {
  for (const z of zones) {
    const w = z.x1 - z.x0, h = z.y1 - z.y0;
    ctx.save();
    ctx.globalAlpha = faint ? 0.35 : 1;
    ctx.fillStyle = "rgba(220,63,39,0.14)"; ctx.fillRect(z.x0, z.y0, w, h);
    ctx.beginPath(); ctx.rect(z.x0, z.y0, w, h); ctx.clip();
    ctx.strokeStyle = "rgba(220,63,39,0.35)"; ctx.lineWidth = 1.5;
    for (let d = -h; d < w; d += 12) { ctx.beginPath(); ctx.moveTo(z.x0 + d, z.y1); ctx.lineTo(z.x0 + d + h, z.y0); ctx.stroke(); }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = faint ? 0.45 : 1;
    ctx.setLineDash([8, 6]); ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5; ctx.strokeRect(z.x0, z.y0, w, h); ctx.setLineDash([]);
    if (!faint) { ctx.fillStyle = ACCENT; ctx.font = "12px system-ui,sans-serif"; ctx.fillText("no crown", z.x0 + 6, z.y0 + 15); }
    ctx.restore();
  }
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly (readonly (readonly [number, number])[])[]): void {
  ctx.strokeStyle = INK; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.lineWidth = 8; // matches the 4 px collider radius
  for (const s of strokes) {
    ctx.beginPath();
    s.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (s.length === 1) ctx.lineTo(s[0]![0] + 0.1, s[0]![1]);
    ctx.stroke();
  }
}

export function drawCrown(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.fillStyle = ACCENT; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = PAPER; ctx.beginPath();
  ctx.moveTo(x - 6, y + 3); ctx.lineTo(x - 6, y - 3); ctx.lineTo(x - 3, y); ctx.lineTo(x, y - 4);
  ctx.lineTo(x + 3, y); ctx.lineTo(x + 6, y - 3); ctx.lineTo(x + 6, y + 3); ctx.closePath(); ctx.fill();
}

export function drawShots(ctx: CanvasRenderingContext2D, shots: readonly { x: number; y: number; r: number }[]): void {
  ctx.fillStyle = INK;
  for (const s of shots) { ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); }
}

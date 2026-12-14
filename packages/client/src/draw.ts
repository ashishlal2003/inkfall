import { LAUNCH_X_PX, LAUNCH_Y_PX, MIN_CROWN_Y, ZONE, type RoundConfig } from "@inkfall/sim";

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

export function drawBackdrop(ctx: CanvasRenderingContext2D, opts: { zone?: boolean; minLine?: boolean }): void {
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  if (opts.zone) {
    // Only the strip next to the launcher is off limits: faint dashed edge line, no grey fill.
    ctx.setLineDash([3, 6]); ctx.strokeStyle = "#b8b8b0"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ZONE.x0, 0); ctx.lineTo(ZONE.x0, ZONE.groundY); ctx.stroke(); ctx.setLineDash([]);
  }
  // Launcher marker: where shots start in every panel.
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(LAUNCH_X_PX, LAUNCH_Y_PX, 4, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, ZONE.groundY); ctx.lineTo(W, ZONE.groundY); ctx.stroke();
  ctx.lineWidth = 1;
  for (let x = -20; x < W + 20; x += 14) { ctx.beginPath(); ctx.moveTo(x, ZONE.groundY); ctx.lineTo(x + 10, ZONE.groundY + 12); ctx.stroke(); }
  if (opts.minLine) {
    ctx.setLineDash([8, 6]); ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(ZONE.x0, MIN_CROWN_Y); ctx.lineTo(ZONE.x1, MIN_CROWN_Y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = ACCENT; ctx.font = "13px system-ui,sans-serif"; ctx.fillText("minimum crown height", ZONE.x0 + 6, MIN_CROWN_Y - 6);
  }
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly (readonly (readonly [number, number])[])[], mat: RoundConfig["mat"]): void {
  ctx.strokeStyle = INK; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.lineWidth = 8; // matches the 4 px collider radius
  ctx.globalAlpha = mat === "Pencil" ? 0.8 : 1;
  for (const s of strokes) {
    ctx.beginPath();
    s.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (s.length === 1) ctx.lineTo(s[0]![0] + 0.1, s[0]![1]);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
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

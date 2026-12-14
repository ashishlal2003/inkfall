export type Pt = readonly [number, number];

/** Ramer-Douglas-Peucker. Uses squared distances and no trig. */
export function simplify(points: readonly Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const eps2 = epsilon * epsilon;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = -1;
    let worstD = eps2;
    const a = points[lo]!;
    const b = points[hi]!;
    for (let i = lo + 1; i < hi; i++) {
      const d = distSqToSegment(points[i]!, a, b);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([lo, worst], [worst, hi]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function distSqToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = a[0] + t * dx - p[0];
  const ey = a[1] + t * dy - p[1];
  return ex * ex + ey * ey;
}

/**
 * Convex "stadium" polygon around segment a-b with the given radius:
 * two side points and one cap point at each end. Built with sqrt only.
 * Returns a flat [x0,y0,x1,y1,...] list ready for a convex hull collider.
 */
export function stadium(a: Pt, b: Pt, r: number): number[] {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
  const nx = -dy * r;
  const ny = dx * r;
  const ex = dx * r;
  const ey = dy * r;
  return [
    a[0] + nx, a[1] + ny,
    b[0] + nx, b[1] + ny,
    b[0] + ex, b[1] + ey,
    b[0] - nx, b[1] - ny,
    a[0] - nx, a[1] - ny,
    a[0] - ex, a[1] - ey,
  ];
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function segSegDistSq(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(distSqToSegment(a, c, d), distSqToSegment(b, c, d), distSqToSegment(c, a, b), distSqToSegment(d, a, b));
}

/** True if any segment of stroke a comes within maxDist of any segment of stroke b. Arithmetic only. */
export function strokesTouch(a: readonly Pt[], b: readonly Pt[], maxDist: number): boolean {
  const m2 = maxDist * maxDist;
  const sa = a.length === 1 ? [a[0]!, a[0]!] : a;
  const sb = b.length === 1 ? [b[0]!, b[0]!] : b;
  for (let i = 1; i < sa.length; i++) for (let j = 1; j < sb.length; j++) {
    if (segSegDistSq(sa[i - 1]!, sa[i]!, sb[j - 1]!, sb[j]!) <= m2) return true;
  }
  return false;
}

// Deterministic trig. Uses only + - * /, which IEEE 754 defines exactly,
// so every JS engine returns identical bits (unlike Math.sin/cos, see DESIGN.md D5).
const PI = 3.141592653589793;
const DEG = PI / 180;

/** sin of an integer number of degrees. */
export function sinDeg(deg: number): number {
  let d = Math.trunc(deg) % 360;
  if (d < 0) d += 360; // 0..359
  let sign = 1;
  if (d > 180) { d -= 180; sign = -1; } // sin(x+180) = -sin(x)
  if (d > 90) d = 180 - d; // sin(180-x) = sin(x)
  const x = d * DEG;
  const x2 = x * x;
  // Taylor series to x^15: error < 1e-10 on [0, pi/2]
  let term = x;
  let sum = x;
  for (let n = 1; n <= 7; n++) {
    term = (-term * x2) / ((2 * n) * (2 * n + 1));
    sum += term;
  }
  return sign * sum;
}

export function cosDeg(deg: number): number {
  return sinDeg(90 - deg);
}

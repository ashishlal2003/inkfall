// FNV-1a over the raw 32-bit words of each Float64, so any 1-bit difference shows up.
const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

export class StateHash {
  private h = 0x811c9dc5;
  addNumber(x: number): void {
    f64[0] = x;
    this.mix(u32[0]!);
    this.mix(u32[1]!);
  }
  private mix(w: number): void {
    for (let i = 0; i < 4; i++) {
      this.h ^= (w >>> (i * 8)) & 0xff;
      this.h = Math.imul(this.h, 0x01000193) >>> 0;
    }
  }
  hex(): string {
    return this.h.toString(16).padStart(8, "0");
  }
}

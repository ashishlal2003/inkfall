import { randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I, so a code read aloud or from a screenshot is unambiguous

/**
 * Who is waiting for whom. All in memory, so it only works with one server process (decision D30).
 * Two ways in: a first-come queue, and invite rooms (a 6-character code that a friend types or opens as a link).
 */
export class Matchmaker {
  private queue: string[] = [];
  private rooms = new Map<string, { host: string; expires: number }>();

  constructor(private roomTtlMs = 10 * 60 * 1000, private now: () => number = Date.now) {}

  isWaiting(guestId: string): boolean {
    return this.queue.includes(guestId) || [...this.rooms.values()].some((r) => r.host === guestId);
  }

  /** Join the queue. Returns the waiting guest to pair with, or null if you now wait. */
  enqueue(guestId: string): string | null {
    const other = this.queue.shift();
    if (other !== undefined && other !== guestId) return other;
    this.queue.push(guestId);
    return null;
  }

  leave(guestId: string): void {
    this.queue = this.queue.filter((g) => g !== guestId);
    for (const [code, r] of this.rooms) if (r.host === guestId) this.rooms.delete(code);
  }

  createRoom(host: string): string {
    this.sweep();
    let code = "";
    do { code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""); } while (this.rooms.has(code));
    this.rooms.set(code, { host, expires: this.now() + this.roomTtlMs });
    return code;
  }

  /** Take a room: returns the host, or an error. A room is used up by its first joiner. */
  joinRoom(code: string, guest: string): { host: string } | { error: "no_such_room" | "own_room" } {
    this.sweep();
    const r = this.rooms.get(code);
    if (!r) return { error: "no_such_room" };
    if (r.host === guest) return { error: "own_room" };
    this.rooms.delete(code);
    return { host: r.host };
  }

  private sweep(): void {
    const t = this.now();
    for (const [code, r] of this.rooms) if (r.expires <= t) this.rooms.delete(code);
  }

  get queueLength(): number { return this.queue.length; }
  get roomCount(): number { this.sweep(); return this.rooms.size; }
}

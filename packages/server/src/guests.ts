import { randomBytes } from "node:crypto";

export interface Guest { guestId: string; name: string; country: string | null }

/** Strip control characters and trim, so a name is always safe to show to the other player. */
export function cleanName(raw: string | undefined, fallbackId: string): string {
  const s = (raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 20);
  return s || `Guest ${fallbackId.slice(0, 4)}`;
}

/**
 * Anonymous identities, in memory. A guest id is a random 128-bit secret kept on the player's device; whoever holds it is
 * that guest (used for reconnecting, P3e). There are no accounts and nothing is stored on disk.
 */
export class Guests {
  private byId = new Map<string, Guest>();

  newId(): string { return randomBytes(16).toString("hex"); }

  /** Known id: update the profile. Unknown id (e.g. after a server restart): adopt it. No id: issue one. */
  identify(guestId: string | undefined, name: string | undefined, country: string | undefined): Guest {
    const id = guestId ?? this.newId();
    const guest: Guest = { guestId: id, name: cleanName(name, id), country: country ?? null };
    this.byId.set(id, guest);
    return guest;
  }

  get(guestId: string): Guest | undefined { return this.byId.get(guestId); }

  get size(): number { return this.byId.size; }
}

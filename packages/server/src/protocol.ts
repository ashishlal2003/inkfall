import { z } from "zod";

/** Everything a client may send. Every message is checked against these before the server acts on it. */
export const GUEST_ID = z.string().regex(/^[0-9a-f]{32}$/);

export const ClientMsg = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), guestId: GUEST_ID.optional(), name: z.string().max(40).optional(), country: z.string().regex(/^[a-z]{2}$/).optional() }),
  z.object({ t: z.literal("ping"), ts: z.number().finite() }),
]);
export type ClientMsg = z.infer<typeof ClientMsg>;

/** Everything the server sends. */
export type ServerMsg =
  | { t: "welcome"; guestId: string; name: string; country: string | null; serverTime: number }
  | { t: "pong"; ts: number; serverTime: number }
  | { t: "error"; code: ErrorCode; message: string };

export type ErrorCode = "bad_json" | "bad_message" | "hello_first" | "rate_limited";

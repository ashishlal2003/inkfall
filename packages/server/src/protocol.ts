import { z } from "zod";
import type { ClientOut } from "@inkfall/sim";

/** Everything a client may send. Every message is checked against these before the server acts on it. */
export const GUEST_ID = z.string().regex(/^[0-9a-f]{32}$/);

const Num = z.number().finite();
export const LayoutSchema = z.object({
  strokes: z.array(z.array(z.tuple([Num, Num])).min(1).max(2000)).max(200),
  crown: z.object({ x: Num, y: Num }),
});
export const ROOM_CODE = z.string().regex(/^[A-Z0-9]{6}$/);

export const ClientMsg = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), guestId: GUEST_ID.optional(), name: z.string().max(40).optional(), country: z.string().regex(/^[a-z]{2}$/).optional() }),
  z.object({ t: z.literal("ping"), ts: z.number().finite() }),
  z.object({ t: z.literal("queue") }),
  z.object({ t: z.literal("queue_leave") }),
  z.object({ t: z.literal("room_create") }),
  z.object({ t: z.literal("room_join"), code: ROOM_CODE }),
  z.object({ t: z.literal("layout"), strokes: LayoutSchema.shape.strokes, crown: LayoutSchema.shape.crown }),
  z.object({ t: z.literal("shot"), tick: Num, angle: Num, power: Num }),
  z.object({ t: z.literal("claim"), tick: Num }),
  z.object({ t: z.literal("leave") }),
]);
export type ClientMsg = z.infer<typeof ClientMsg>;

export type { ErrorCode, PlayerInfo, ResumeMsg, RoundWinner, ServerMsg, ShotRec, ShotRejection } from "@inkfall/sim";
export type { Layout } from "@inkfall/sim";

// Compile-time check: what the schema accepts must be exactly what the client types say it may send.
type _SchemaMatchesClientOut = ClientMsg extends ClientOut ? (ClientOut extends ClientMsg ? true : never) : never;
export const _schemaMatchesClientOut: _SchemaMatchesClientOut = true;

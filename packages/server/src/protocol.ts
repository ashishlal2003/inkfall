import { z } from "zod";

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

export type PlayerInfo = { name: string; country: string | null };
export type Layout = z.infer<typeof LayoutSchema>;
export type ShotRec = { tick: number; angle: number; power: number };
/**
 * Sent to a player who comes back into a running match, so their phone can rebuild the round: both sims are recreated from the
 * layouts and the stored shots are replayed up to the current tick. `mine` = shots I fired (they hit the opponent's tower),
 * `theirs` = shots the opponent fired at my tower.
 */
export interface ResumeMsg {
  t: "resume";
  matchId: string;
  opponent: PlayerInfo;
  seed: number;
  round: number;
  score: { you: number; opp: number };
  ink: number;
  ammo: number;
  phase: "build" | "reveal" | "attack" | "between";
  buildDeadline: number | null;
  myLayout: Layout | null;
  opponentReady: boolean;
  /** Only once the towers have been revealed. */
  opponentLayout: Layout | null;
  attackStartsAt: number | null;
  shots: { mine: ShotRec[]; theirs: ShotRec[] };
  nextRoundAt: number | null;
}

export type RoundWinner = "you" | "opp" | "tie";

/** Everything the server sends. */
export type ServerMsg =
  | ResumeMsg
  | { t: "welcome"; guestId: string; name: string; country: string | null; serverTime: number }
  | { t: "pong"; ts: number; serverTime: number }
  | { t: "error"; code: ErrorCode; message: string }
  | { t: "queued" }
  | { t: "room_created"; code: string }
  | { t: "matched"; matchId: string; opponent: PlayerInfo; seed: number }
  | { t: "round_start"; round: number; ink: number; ammo: number; buildDeadline: number }
  | { t: "opponent_ready" }
  | { t: "reveal"; opponentLayout: Layout; attackStartsAt: number }
  | { t: "shot"; tick: number; angle: number; power: number }
  | { t: "shot_rejected"; tick: number; reason: ShotRejection }
  | { t: "claim_rejected"; tick: number; reason: "not_over" | "too_many" | "not_attacking" }
  | { t: "round_result"; winner: RoundWinner; reason: string; score: { you: number; opp: number }; nextRoundAt: number | null }
  | { t: "match_over"; winner: RoundWinner; reason: string; score: { you: number; opp: number } }
  | { t: "opponent_status"; connected: boolean; graceUntil: number | null };

/** late: arrived after its tick by the server clock. too_early: scheduled further ahead than the delay allows. */
export type ShotRejection = "late" | "too_early" | "no_ammo" | "cooldown" | "bad_shot" | "not_attacking";

export type ErrorCode =
  | "bad_json" | "bad_message" | "hello_first" | "rate_limited"
  | "already_busy" | "no_such_room" | "not_in_match" | "wrong_phase" | "bad_layout";

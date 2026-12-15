import { BUILD_ALLOWANCE_MS, INPUT_DELAY_TICKS, ROUNDS, SETTLE_TICKS, TICK_RATE, validateLayout, zonesForRound, type Layout, type PlayerInfo, type ResumeMsg, type ServerMsg, type Shot, type Zone } from "@inkfall/sim";
import { Battle, NetShots } from "./battle";
import type { BuildScreen } from "./build";
import type { Net } from "./net";
import { flagHtml } from "./players";

export type ScreenName = "home" | "lobby" | "build" | "battle";

/** Everything the online controller needs from the page. main.ts provides it. */
export interface OnlineCtx {
  $: <T extends HTMLElement = HTMLElement>(id: string) => T;
  show(s: ScreenName): void;
  build: BuildScreen;
  net: Net;
  /** Leave whatever is on screen and go home (also stops solo play). */
  goHome(): void;
  startSolo(): void;
  /** Called when an online match begins or is resumed, so any solo game still running is dropped. */
  enterOnline(): void;
  setScoreboard(o: { me: number; opp: number; label: string }): void;
  showMatchModal(o: { result: "win" | "lose" | "draw"; me: number; opp: number; reason: string }): void;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const REVEAL_MS = (SETTLE_TICKS / TICK_RATE) * 1000;
const EMPTY_LOBBY_MS = 15_000;

interface MatchState {
  id: string;
  opponent: PlayerInfo;
  seed: number;
  round: number;
  score: { me: number; opp: number };
  zones: Zone[];
  myLayout: Layout | null;
  submitted: boolean;
  battle: Battle | null;
  incoming: NetShots | null;
  claims: number;
  resyncs: number;
  buildDeadline: number;
}

export function createOnline(ctx: OnlineCtx) {
  const { $, build, net } = ctx;
  let phase: "idle" | "queue" | "room" | "join" | "match" = "idle";
  let joinCode: string | null = null;
  let m: MatchState | null = null;
  let buildTimer = 0, advanceTimer = 0, claimTimer = 0, lobbyTimer = 0, bannerTimer = 0;
  let opponentAway: number | null = null;

  // ---------- small helpers ----------
  const banner = (text: string | null, warn = false) => {
    const b = $("netBanner");
    b.hidden = text === null;
    if (text !== null) { b.textContent = text; b.classList.toggle("warn", warn); }
  };
  const oppHtml = (p: PlayerInfo) => `${flagHtml(p.country)} ${esc(p.name)}`;
  const label = (round: number) => {
    const r = ROUNDS[round]!;
    const z = zonesForRound(m?.seed ?? 0, round).length;
    return `Round ${round + 1} of ${ROUNDS.length} · ${r.ink} ink · ${r.ammo} shots · ${z} red zone${z === 1 ? "" : "s"}`;
  };
  const paintScore = () => { if (m) ctx.setScoreboard({ me: m.score.me, opp: m.score.opp, label: label(m.round) }); };
  const paintOpponent = (p: PlayerInfo) => { $("oppName").textContent = p.name; $("oppBadge").innerHTML = flagHtml(p.country); };

  function clearTimers() { clearInterval(buildTimer); clearInterval(advanceTimer); clearInterval(claimTimer); clearTimeout(lobbyTimer); clearInterval(bannerTimer); }

  function lobby(kind: "find" | "invite" | "join") {
    clearTimeout(lobbyTimer);
    ctx.show("lobby");
    $("lobbySolo").hidden = true;
    $("inviteBox").hidden = kind !== "invite";
    $("lobbyDots").hidden = false;
    $("lobbyTitle").textContent = kind === "find" ? "Finding an opponent…" : kind === "invite" ? "Waiting for your friend…" : "Joining your friend's game…";
    $("lobbyText").textContent = kind === "find" ? "Hang tight. Someone else needs to press Play online too." : kind === "invite" ? "The match starts the moment they open the link." : "One moment.";
    if (kind === "find") lobbyTimer = window.setTimeout(() => { $("lobbySolo").hidden = false; $("lobbyText").textContent = "Nobody is here yet. You can keep waiting, or play a solo match meanwhile."; }, EMPTY_LOBBY_MS);
  }

  function lobbyError(text: string) {
    ctx.show("lobby");
    phase = "idle";
    $("lobbyTitle").textContent = "Couldn't start";
    $("lobbyText").textContent = text;
    $("lobbyDots").hidden = true; $("inviteBox").hidden = true; $("lobbySolo").hidden = true;
  }

  /** Run `fn` once the connection is up (now, or as soon as it connects). */
  let onceOnline: (() => void) | null = null;
  function whenOnline(fn: () => void) {
    if (net.status === "online") return fn();
    onceOnline = fn;
    net.connect();
  }

  // ---------- entry points ----------
  function playOnline() {
    phase = "queue"; lobby("find");
    whenOnline(() => net.send({ t: "queue" }));
  }
  function challenge() {
    phase = "room"; lobby("invite");
    $("inviteCode").textContent = "······"; ($("inviteLink") as HTMLInputElement).value = "";
    whenOnline(() => net.send({ t: "room_create" }));
  }
  /** Opened via an invite link. */
  function join(code: string) {
    phase = "join"; joinCode = code; lobby("join");
    whenOnline(() => net.send({ t: "room_join", code }));
  }
  function cancelLobby() {
    if (phase === "queue" || phase === "room") net.send({ t: "queue_leave" });
    phase = "idle"; clearTimers(); ctx.goHome();
  }
  /** Leave a running match (forfeit) or the lobby. */
  function leave() {
    if (phase === "match") net.send({ t: "leave" });
    else net.send({ t: "queue_leave" });
    endLocal();
    ctx.goHome();
  }
  function endLocal() {
    phase = "idle"; clearTimers(); banner(null);
    m?.battle?.stop();
    m = null;
  }
  const active = () => phase === "match";

  // ---------- messages ----------
  net.onStatus = (s) => {
    if (s === "online") {
      banner(null);
      if (onceOnline) { const f = onceOnline; onceOnline = null; f(); }
      // The server forgets queue and room entries when a connection drops, so put them back.
      else if (phase === "queue") net.send({ t: "queue" });
      else if (phase === "room") net.send({ t: "room_create" });
      else if (phase === "join" && joinCode) net.send({ t: "room_join", code: joinCode });
    } else if (s === "reconnecting" && phase !== "idle") {
      banner("Connection lost. Reconnecting…");
    } else if (s === "idle" && phase !== "idle") {
      banner("Disconnected from the server.", true);
    }
  };

  net.onMessage = (msg: ServerMsg) => {
    switch (msg.t) {
      case "queued": break;
      case "room_created": {
        const link = `${location.origin}${location.pathname}?room=${msg.code}`;
        $("inviteCode").textContent = msg.code;
        ($("inviteLink") as HTMLInputElement).value = link;
        break;
      }
      case "matched": {
        phase = "match"; clearTimeout(lobbyTimer); ctx.enterOnline();
        m = { id: msg.matchId, opponent: msg.opponent, seed: msg.seed, round: 0, score: { me: 0, opp: 0 }, zones: [], myLayout: null, submitted: false, battle: null, incoming: null, claims: 0, resyncs: 0, buildDeadline: 0 };
        paintOpponent(msg.opponent);
        break;
      }
      case "round_start": if (m) startBuild(msg.round, msg.buildDeadline, null, false); break;
      case "opponent_ready": if (m && !m.submitted) build.msg("Your opponent is ready. Finish your tower!"); else if (m) build.msg("Both ready…"); break;
      case "reveal": if (m) startBattle(msg.opponentLayout, msg.attackStartsAt, { mine: [], theirs: [] }); break;
      case "shot": if (m?.incoming) m.incoming.push({ tick: msg.tick, angle: msg.angle, power: msg.power }, m.battle?.currentTick() ?? 0); break;
      case "shot_rejected": m?.battle?.say(`That shot was refused (${msg.reason.replace("_", " ")}).`); break;
      case "claim_rejected": if (msg.reason === "not_over") resync(); break;
      case "round_result": roundResult(msg); break;
      case "match_over": matchOver(msg); break;
      case "opponent_status": opponentStatus(msg.connected, msg.graceUntil); break;
      case "resume": resume(msg); break;
      case "error": {
        if (msg.code === "no_such_room") lobbyError("That invite has expired or was already used.");
        else if (msg.code === "bad_layout") { if (m) { m.submitted = false; build.locked = false; ($("ready") as HTMLButtonElement).disabled = false; build.msg(msg.message, "bad"); } }
        else if (msg.code === "already_busy" && phase !== "match") lobbyError(msg.message);
        break;
      }
    }
  };

  // ---------- build ----------
  function startBuild(round: number, deadline: number, restore: Layout | null, submitted: boolean) {
    if (!m) return;
    m.battle?.stop(); m.battle = null; m.incoming = null; m.claims = 0; m.resyncs = 0;
    clearInterval(advanceTimer); clearInterval(claimTimer);
    m.round = round;
    m.zones = zonesForRound(m.seed, round);
    m.myLayout = restore; m.submitted = submitted; m.buildDeadline = deadline;
    build.zones = m.zones;
    $("screen-build").dataset.zones = JSON.stringify(m.zones); // read by the end-to-end test to keep its crown out of the red zones
    build.setRound(round);
    build.reset();
    $("modeSeg").querySelector<HTMLButtonElement>("[data-m=draw]")!.click();
    if (restore) build.restore(restore);
    build.locked = submitted;
    ($("ready") as HTMLButtonElement).disabled = submitted;
    build.msg(submitted ? "Waiting for your opponent…" : `Round ${round + 1}: draw a tower, place the crown, press Ready.`);
    $("result").hidden = true;
    paintScore();
    ctx.show("build");
    build.draw();
    clearInterval(buildTimer);
    const tick = () => {
      // The server's deadline includes a few seconds of allowance for the network; the player sees the real build time.
      const left = Math.max(0, Math.ceil((m!.buildDeadline - BUILD_ALLOWANCE_MS - net.serverNow()) / 1000));
      $("buildTimer").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      $("buildTimer").classList.toggle("low", left <= 10);
      if (left === 0 && !m!.submitted) submit(build.layout() ?? build.autoLayout());
    };
    buildTimer = window.setInterval(tick, 250); tick();
  }

  function submit(layout: Layout) {
    if (!m || m.submitted) return;
    let final = layout;
    if (!validateLayout(final, m.round, m.zones).ok) final = build.autoLayout(); // time ran out with something illegal: send what we can
    m.myLayout = final; m.submitted = true;
    build.locked = true;
    ($("ready") as HTMLButtonElement).disabled = true;
    build.msg("Waiting for your opponent…");
    net.send({ t: "layout", strokes: final.strokes.map((s) => s.map((p) => [p[0], p[1]] as [number, number])), crown: { x: final.crown.x, y: final.crown.y } });
  }

  // ---------- battle ----------
  function startBattle(opponentLayout: Layout, attackStartsAt: number, history: { mine: Shot[]; theirs: Shot[] }) {
    if (!m || !m.myLayout) return;
    clearInterval(buildTimer); clearInterval(advanceTimer);
    m.battle?.stop();
    const incoming = new NetShots();
    for (const s of history.theirs) incoming.push(s, 0);
    m.incoming = incoming;
    const me = m;
    ctx.show("battle");
    $("result").hidden = true;
    paintScore();
    me.battle = new Battle({
      ui: { targetCv: $("targetCv") as HTMLCanvasElement, meCv: $("meCv") as HTMLCanvasElement, mePanel: $("mePanel"), round: $("hudRound"), time: $("hudTime"), ammo: $("hudAmmo"), msg: $("battleMsg"), countdown: $("countdown"), oppLabel: $("oppLabel") },
      myLayout: me.myLayout!, opponentLayout, opponentLabel: oppHtml(me.opponent),
      round: me.round, zones: me.zones, incoming, shotDelay: INPUT_DELAY_TICKS,
      clock: { revealStartsAt: attackStartsAt - REVEAL_MS, now: () => net.serverNow() },
      history,
      onFire: (s) => net.send({ t: "shot", tick: s.tick, angle: s.angle, power: s.power }),
      onVerdict: (v) => {
        // Our own copy of the rules says the round is over. That is only a claim: the server replays and decides.
        const claim = () => net.send({ t: "claim", tick: v.endTick });
        claim();
        clearInterval(claimTimer);
        let tries = 0;
        claimTimer = window.setInterval(() => { if (++tries > 4) clearInterval(claimTimer); else claim(); }, 1500);
        me.battle?.say("Round over. Waiting for the referee…");
      },
    });
  }

  /** The server says our local result was wrong (a shot arrived late, or a bug). Ask it for the true state and rebuild from that. */
  function resync() {
    if (!m || m.resyncs >= 2) return;
    m.resyncs++;
    clearInterval(claimTimer);
    net.resync();
  }

  // ---------- results ----------
  function roundResult(msg: Extract<ServerMsg, { t: "round_result" }>) {
    if (!m) return;
    clearInterval(claimTimer); clearInterval(buildTimer);
    m.battle?.stop(); m.battle = null; m.incoming = null;
    m.score = { me: msg.score.you, opp: msg.score.opp };
    paintScore();
    const head = msg.winner === "you" ? "You win the round! " : msg.winner === "opp" ? "You lose the round. " : msg.replay ? "Draw. The round is replayed. " : "Round tied. ";
    $("resultText").textContent = head + msg.reason;
    if (!$("screen-battle").hidden || !$("screen-build").hidden) $("result").hidden = false;
    if (msg.nextRoundAt === null) { $("result").hidden = true; return; }
    const next = $("next") as HTMLButtonElement;
    next.disabled = true;
    const at = msg.nextRoundAt;
    const round = m.round + (msg.replay ? 0 : 1);
    const paint = () => {
      const s = Math.max(0, Math.ceil((at - net.serverNow()) / 1000));
      next.textContent = msg.replay ? `Replaying the round in ${s}…` : `Round ${round + 1} starts in ${s}…`;
    };
    paint(); clearInterval(advanceTimer); advanceTimer = window.setInterval(paint, 250);
  }

  function matchOver(msg: Extract<ServerMsg, { t: "match_over" }>) {
    if (!m) return;
    const score = { me: msg.score.you, opp: msg.score.opp };
    clearTimers();
    m.battle?.stop();
    $("result").hidden = true; banner(null);
    ctx.setScoreboard({ me: score.me, opp: score.opp, label: label(m.round) });
    ctx.showMatchModal({ result: msg.winner === "you" ? "win" : msg.winner === "opp" ? "lose" : "draw", me: score.me, opp: score.opp, reason: msg.reason });
    ($("next") as HTMLButtonElement).disabled = false;
    phase = "idle"; m = null;
  }

  function opponentStatus(connected: boolean, graceUntil: number | null) {
    clearInterval(bannerTimer);
    if (connected || graceUntil === null) { banner(null); opponentAway = null; return; }
    opponentAway = graceUntil;
    const paint = () => banner(`${m?.opponent.name ?? "Your opponent"} lost connection. They have ${Math.max(0, Math.ceil((graceUntil - net.serverNow()) / 1000))} s to come back.`, true);
    paint(); bannerTimer = window.setInterval(paint, 500);
  }

  // ---------- rejoining ----------
  function resume(r: ResumeMsg) {
    if (!m || m.id !== r.matchId) {
      m = { id: r.matchId, opponent: r.opponent, seed: r.seed, round: r.round, score: { me: r.score.you, opp: r.score.opp }, zones: [], myLayout: null, submitted: false, battle: null, incoming: null, claims: 0, resyncs: m?.resyncs ?? 0, buildDeadline: 0 };
      paintOpponent(r.opponent);
    }
    phase = "match"; clearTimeout(lobbyTimer); ctx.enterOnline();
    m.score = { me: r.score.you, opp: r.score.opp };
    m.round = r.round;
    m.zones = zonesForRound(r.seed, r.round);
    m.myLayout = r.myLayout;
    if (r.phase === "build") startBuild(r.round, r.buildDeadline!, r.myLayout, r.myLayout !== null);
    else if (r.phase === "reveal" || r.phase === "attack") {
      m.submitted = true;
      startBattle(r.opponentLayout!, r.attackStartsAt!, { mine: r.shots.mine, theirs: r.shots.theirs });
    } else {
      m.battle?.stop(); m.battle = null;
      ctx.show("build"); build.locked = true; paintScore();
      build.msg("Next round starts soon…");
    }
  }

  // ---------- page wiring ----------
  $("multiBtn").addEventListener("click", playOnline);
  $("friendBtn").addEventListener("click", challenge);
  $("lobbyCancel").addEventListener("click", cancelLobby);
  $("lobbySolo").addEventListener("click", () => { /* keep the queue entry: a real opponent can still arrive */ ctx.startSolo(); });
  $("copyInvite").addEventListener("click", async () => {
    const link = ($("inviteLink") as HTMLInputElement).value;
    try { await navigator.clipboard.writeText(link); $("copyInvite").textContent = "Copied!"; } catch { ($("inviteLink") as HTMLInputElement).select(); }
    setTimeout(() => ($("copyInvite").textContent = "Copy link"), 1500);
  });
  $("ready").addEventListener("click", () => {
    if (!active()) return;
    const layout = build.layout();
    if (!layout) return build.msg("Place your crown first.", "bad");
    const check = validateLayout(layout, m!.round, m!.zones);
    if (!check.ok) return build.msg(check.reason, "bad");
    submit(layout);
  });

  return { playOnline, challenge, join, leave, active, endLocal, isBusy: () => phase !== "idle", opponentAway: () => opponentAway };
}

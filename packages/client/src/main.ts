import "flag-icons/css/flag-icons.min.css";
import { ATTACK_SECONDS, BUILD_SECONDS, initSim, pickSoloOpponents, ROUNDS, validateLayout, verdictText, zonesForRound, type BankTower, type Layout, type Verdict, type Zone } from "@inkfall/sim";
import { AI_BADGE } from "./players";
import { Battle, BotShots } from "./battle";

/** win/lose: a crown fell. draw: both fell together (replay the round). tie: both sides ran out of shots, nobody scores. */
type Outcome = "win" | "lose" | "draw" | "tie";
import { BuildScreen } from "./build";
import { Net, saveName, savedGuestId, savedName, serverUrl } from "./net";
import { createOnline } from "./online";
import { COUNTRIES, countryName, flagHtml, playerCountry, setPlayerCountry } from "./players";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const WINS_NEEDED = 2;
const NEXT_ROUND_SECONDS = 3;

/** Best of three. A tie or a win/loss moves to the next round; a draw (both crowns fell together) replays it. */
const match = { round: 0, me: 0, opp: 0, opponents: [] as BankTower[], seed: 0, zones: [] as Zone[] };

type Screen = "home" | "lobby" | "build" | "battle";
type MatchResult = "win" | "lose" | "draw";

async function main() {
  await initSim();
  const build = new BuildScreen($("buildCv") as HTMLCanvasElement, { fill: $("inkFill"), txt: $("inkTxt"), msg: $("bmsg") });
  let battle: Battle | null = null;
  let lastOutcome: Outcome = "draw";
  let matchOver = false;
  let mode: "solo" | "online" = "solo";

  const paintFlag = () => {
    const c = playerCountry();
    $("meFlag").innerHTML = flagHtml(c);
    $("meLabel").innerHTML = `${flagHtml(c)} You`;
    $("homeFlag").innerHTML = flagHtml(c);
    ($("countrySel") as HTMLSelectElement).value = c ?? "";
    ($("countrySelHome") as HTMLSelectElement).value = c ?? "";
  };
  const cur = playerCountry();
  const codes = cur && !COUNTRIES.includes(cur) ? [cur, ...COUNTRIES] : COUNTRIES;
  for (const sel of [$("countrySel"), $("countrySelHome")] as HTMLSelectElement[]) {
    sel.innerHTML = codes.map((c) => `<option value="${c}">${countryName(c)}</option>`).join("");
    sel.addEventListener("change", () => { setPlayerCountry(sel.value); paintFlag(); net?.resync(); });
  }
  paintFlag();

  // Who you are online: an editable name (saved on this device) and the flag above.
  const nameInput = $("nameInput") as HTMLInputElement;
  nameInput.value = savedName();
  nameInput.addEventListener("change", () => { saveName(nameInput.value.trim()); net?.resync(); });
  const net: Net | null = serverUrl() ? new Net(serverUrl()!, () => ({ name: nameInput.value.trim(), country: playerCountry() })) : null;
  let online: ReturnType<typeof createOnline> | null = null;

  const show = (s: Screen) => {
    (["home", "lobby", "build", "battle"] as Screen[]).forEach((n) => ($(`screen-${n}`).hidden = n !== s));
    $("gameHeader").hidden = s === "home";
    $("scoreboard").hidden = s === "home" || s === "lobby";
  };

  const setScoreboard = (o: { me: number; opp: number; label: string }) => {
    $("scoreNums").textContent = `${o.me} – ${o.opp}`;
    $("roundLabel").textContent = o.label;
  };
  const syncUi = () => {
    const r = ROUNDS[match.round]!;
    setScoreboard({ me: match.me, opp: match.opp, label: `Round ${match.round + 1} of ${ROUNDS.length} · ${r.ink} ink · ${r.ammo} shots · ${match.zones.length} red zone${match.zones.length === 1 ? "" : "s"}` });
  };

  // Checklist on the build screen: Ready unlocks once there is a tower and a crown.
  build.onChange = ({ strokes, crown }) => {
    $("chkTower").classList.toggle("done", strokes > 0);
    $("chkCrown").classList.toggle("done", crown);
    ($("ready") as HTMLButtonElement).disabled = !(strokes > 0 && crown);
  };

  // Build timer: you cannot build forever in a live match. At zero, what you have is submitted.
  let deadline = 0;
  let timerId = 0;
  const tickTimer = () => {
    const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    $("buildTimer").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    $("buildTimer").classList.toggle("low", left <= 10);
    if (left === 0) { stopBuildTimer(); startBattle(build.autoLayout()); }
  };
  const startBuildTimer = () => { deadline = performance.now() + BUILD_SECONDS * 1000; clearInterval(timerId); timerId = window.setInterval(tickTimer, 250); tickTimer(); };
  const stopBuildTimer = () => clearInterval(timerId);

  // Between rounds: a short automatic countdown, because in a live match nobody can wait forever.
  let advanceTimer = 0;
  const stopAdvance = () => clearInterval(advanceTimer);
  function scheduleAdvance(label: string) {
    let left = NEXT_ROUND_SECONDS;
    const paint = () => ($("next").textContent = `${label} in ${left}…`);
    paint();
    stopAdvance();
    advanceTimer = window.setInterval(() => {
      left--;
      if (left <= 0) advance();
      else paint();
    }, 1000);
  }
  function advance() {
    stopAdvance();
    battle?.stop(); battle = null;
    if (lastOutcome !== "draw") match.round = Math.min(ROUNDS.length - 1, match.round + 1);
    openBuild();
  }

  /** Back to a clean build screen for the current round. */
  function openBuild() {
    // Same zones for both players. The solo opponent's crown is kept clear of them so their tower is always legal.
    match.zones = zonesForRound(match.seed, match.round, [match.opponents[match.round]!.layout.crown]);
    build.zones = match.zones;
    build.setRound(match.round);
    build.reset();
    $("modeSeg").querySelector<HTMLButtonElement>("[data-m=draw]")!.click();
    build.msg(`Round ${match.round + 1}: draw a tower, place the crown, press Ready.`);
    syncUi();
    show("build");
    build.draw();
    startBuildTimer();
  }

  function goHome() {
    stopBuildTimer(); stopAdvance();
    $("netBanner").hidden = true;
    battle?.stop(); battle = null;
    $("matchModal").hidden = true;
    show("home");
  }

  /** Solo: one random tower per difficulty tier, picked from the bank. Nothing comes from other players. */
  function startSolo() {
    mode = "solo";
    $("oppName").textContent = "Opponent";
    $("oppBadge").innerHTML = AI_BADGE;
    match.round = 0; match.me = 0; match.opp = 0; matchOver = false;
    match.seed = Math.floor(Math.random() * 4294967296);
    match.opponents = pickSoloOpponents(Math.random);
    openBuild();
  }

  $("soloBtn").addEventListener("click", startSolo);
  const leaveToHome = () => {
    if (online?.active() && !confirm("Leave the match? You will forfeit it.")) return;
    if (online?.isBusy()) online.leave(); else goHome();
  };
  $("homeBtn").addEventListener("click", leaveToHome);
  $("modalHome").addEventListener("click", () => { online?.endLocal(); goHome(); });

  $("modeSeg").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    Array.from($("modeSeg").children).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    build.setMode(b.dataset.m as "draw" | "crown");
  });
  $("undo").addEventListener("click", () => build.undo());
  $("clear").addEventListener("click", () => build.reset());

  function startBattle(layout: Layout) {
    let final = layout;
    // Only static checks (ink, inside the canvas). Where the crown ends up is the player's problem, as in a live match.
    if (!validateLayout(final, match.round, match.zones).ok) final = build.autoLayout();
    stopBuildTimer();
    build.locked = true;
    show("battle");
    $("result").hidden = true;
    const opp = match.opponents[match.round]!;
    battle = new Battle({
      ui: { targetCv: $("targetCv") as HTMLCanvasElement, meCv: $("meCv") as HTMLCanvasElement, mePanel: $("mePanel"), round: $("hudRound"), time: $("hudTime"), ammo: $("hudAmmo"), msg: $("battleMsg"), countdown: $("countdown"), oppLabel: $("oppLabel") },
      myLayout: final, opponentLayout: opp.layout, opponentLabel: `${AI_BADGE} ${opp.name}`,
      round: match.round, zones: match.zones, incoming: new BotShots(ROUNDS[match.round]!.ammo), shotDelay: 0,
      onVerdict: (v: Verdict) => {
        // Seat 0 is you. A draw replays the round; a tie moves on.
        const o: Outcome = v.winner === 0 ? "win" : v.winner === 1 ? "lose" : v.winner === "tie" ? "tie" : "draw";
        showResult(o, verdictText(v, 0));
      },
    });
  }

  $("ready").addEventListener("click", () => {
    if (mode === "online") return; // the online controller handles Ready
    const layout = build.layout();
    if (!layout) return build.msg("Place your crown first.", "bad");
    const check = validateLayout(layout, match.round, match.zones);
    if (!check.ok) return build.msg(check.reason, "bad");
    startBattle(layout);
  });

  function showResult(o: Outcome, reason: string) {
    lastOutcome = o;
    if (o === "win") match.me++;
    else if (o === "lose") match.opp++;
    const lastRound = match.round >= ROUNDS.length - 1;
    // Over when someone has two wins, or after the last round (unless that round is a draw, which is replayed).
    matchOver = match.me >= WINS_NEEDED || match.opp >= WINS_NEEDED || (lastRound && o !== "draw");
    syncUi();
    const head = o === "win" ? "You win the round! " : o === "lose" ? "You lose the round. " : o === "tie" ? "Round tied. " : "Draw. The round is replayed. ";
    $("resultText").textContent = head + reason;
    if (matchOver) {
      $("result").hidden = true; // the popover takes over
      showMatchModal(match.me > match.opp ? "win" : match.me < match.opp ? "lose" : "draw", reason);
    } else {
      $("result").hidden = false;
      scheduleAdvance(o === "draw" ? "Replaying the round" : `Round ${match.round + 2} starts`);
    }
  }

  function showMatchModal(result: MatchResult, reason: string, score = { me: match.me, opp: match.opp }) {
    const modal = $("matchModal");
    modal.classList.toggle("won", result === "win");
    modal.classList.toggle("lost", result === "lose");
    modal.classList.toggle("drawn", result === "draw");
    $("modalTitle").textContent = result === "win" ? "You win!" : result === "lose" ? "You lose" : "It's a draw";
    $("modalSub").textContent = result === "win" ? "Your crown is still standing." : result === "lose" ? "Your crown fell." : "Neither side could finish it.";
    $("modalScore").textContent = `${score.me} – ${score.opp}`;
    $("modalReason").textContent = reason;
    modal.hidden = false;
    $("modalBtn").focus();
  }

  $("next").addEventListener("click", () => { if (mode === "solo") advance(); }); // skip the wait (solo only; online the server sets the pace)
  $("modalBtn").addEventListener("click", () => {
    $("matchModal").hidden = true;
    battle?.stop(); battle = null;
    if (mode === "online" && online) online.playOnline(); else startSolo();
  });

  $("homeBuild").textContent = String(BUILD_SECONDS);
  $("homeAttack").textContent = String(ATTACK_SECONDS);
  // Respect reduced motion: stop the hero animation.
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) document.querySelectorAll(".hero-art animate, .hero-art animateMotion").forEach((n) => n.remove());

  if (net) {
    online = createOnline({
      $, show, build, net,
      goHome, startSolo,
      // An online match is starting (or being resumed): drop anything solo that is still running.
      enterOnline: () => { mode = "online"; stopBuildTimer(); stopAdvance(); battle?.stop(); battle = null; $("matchModal").hidden = true; },
      setScoreboard,
      showMatchModal: (o) => showMatchModal(o.result, o.reason, { me: o.me, opp: o.opp }),
    });
    // Any online action switches the page into online mode: Ready, the timer and the result strip belong to the server then.
    for (const id of ["multiBtn", "friendBtn"]) $(id).addEventListener("click", () => { mode = "online"; });
    // Refresh or reopen the page in the middle of a match: if this device has played online before, connect right away so the
    // server can put you back in it. A first-time visitor connects only when they press an online button.
    if (savedGuestId()) net.connect();
    const room = new URLSearchParams(location.search).get("room")?.toUpperCase();
    if (room && /^[A-Z0-9]{6}$/.test(room)) { history.replaceState(null, "", location.pathname); mode = "online"; online.join(room); }
  } else {
    // Deployed without a server: switch online play off honestly instead of letting it fail.
    for (const id of ["multiBtn", "friendBtn"]) {
      const b = $(id) as HTMLButtonElement;
      b.disabled = true;
      b.querySelector("small")!.textContent = "Server offline";
    }
  }
  show("home");
}
main();

import { BUILD_SECONDS, initSim, OPPONENTS, ROUNDS, validateLayout, type Layout } from "@inkfall/sim";
import { Battle, type Outcome } from "./battle";
import { BuildScreen } from "./build";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const WINS_NEEDED = 2;

/** Best of three against the same opponent. Draws are replayed; the match ends at two wins. */
const match = { round: 0, me: 0, opp: 0, started: false };

async function main() {
  await initSim();
  const build = new BuildScreen($("buildCv") as HTMLCanvasElement, { fill: $("inkFill"), txt: $("inkTxt"), msg: $("bmsg") });
  let battle: Battle | null = null;
  let lastOutcome: Outcome = "draw";
  let matchOver = false;

  const syncUi = () => {
    const r = ROUNDS[match.round]!;
    $("roundTag").textContent = `Round ${match.round + 1} of 3 · ${r.ink} ink · ${r.ammo} shots`;
    $("scoreTag").textContent = `You ${match.me} – ${match.opp} Opponent`;
    Array.from($("roundSeg").children).forEach((b) => {
      const btn = b as HTMLButtonElement;
      btn.setAttribute("aria-pressed", String(+btn.dataset.r! === match.round));
      btn.disabled = match.started; // free choice only before the first round of a match
    });
  };
  syncUi();
  build.setRound(match.round); // first draw

  $("modeSeg").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    Array.from($("modeSeg").children).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    build.setMode(b.dataset.m as "draw" | "crown");
  });
  $("roundSeg").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null;
    if (!b || b.disabled) return;
    match.round = +b.dataset.r!;
    build.setRound(match.round);
    syncUi();
  });
  $("undo").addEventListener("click", () => build.undo());
  $("clear").addEventListener("click", () => build.reset());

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
  startBuildTimer();

  function startBattle(layout: Layout) {
    let final = layout;
    // Only static checks (ink, inside the canvas). Where the crown ends up is the player's problem, as in a live match.
    if (!validateLayout(final, build.round).ok) final = build.autoLayout();
    stopBuildTimer();
    match.started = true;
    syncUi();
    build.locked = true;
    $("screen-build").hidden = true;
    $("screen-battle").hidden = false;
    $("result").hidden = true;
    battle = new Battle(
      { targetCv: $("targetCv") as HTMLCanvasElement, meCv: $("meCv") as HTMLCanvasElement, mePanel: $("mePanel"), round: $("hudRound"), time: $("hudTime"), ammo: $("hudAmmo"), msg: $("battleMsg"), countdown: $("countdown"), oppLabel: $("oppLabel") },
      final, OPPONENTS[build.round]!, build.round, showResult,
    );
  }

  $("ready").addEventListener("click", () => {
    const layout = build.layout();
    if (!layout) return build.msg("Place your crown first.", "bad");
    const check = validateLayout(layout, build.round);
    if (!check.ok) return build.msg(check.reason, "bad");
    startBattle(layout);
  });

  function showResult(o: Outcome, reason: string) {
    lastOutcome = o;
    if (o === "win") match.me++;
    else if (o === "lose") match.opp++;
    matchOver = match.me >= WINS_NEEDED || match.opp >= WINS_NEEDED;
    syncUi();
    const roundText = (o === "win" ? "You win the round! " : o === "lose" ? "You lose the round. " : "Draw. Replay the round. ") + reason;
    const matchText = matchOver ? (match.me > match.opp ? " You win the match!" : " You lose the match.") : "";
    $("resultText").textContent = roundText + matchText;
    $("next").textContent = matchOver ? "New match" : o === "draw" ? "Replay round" : `Start round ${match.round + 2}`;
    $("result").hidden = matchOver; // at match end the popover takes over
    if (matchOver) showMatchModal(match.me > match.opp, reason);
  }

  function showMatchModal(won: boolean, reason: string) {
    const modal = $("matchModal");
    modal.classList.toggle("won", won);
    modal.classList.toggle("lost", !won);
    $("modalTitle").textContent = won ? "You win!" : "You lose";
    $("modalSub").textContent = won ? "Your crown is still standing." : "Your crown fell.";
    $("modalScore").textContent = `${match.me} – ${match.opp}`;
    $("modalReason").textContent = reason;
    modal.hidden = false;
    $("modalBtn").focus();
  }

  const advance = () => {
    $("matchModal").hidden = true;
    battle?.stop(); battle = null;
    if (matchOver) { match.round = 0; match.me = 0; match.opp = 0; match.started = false; matchOver = false; }
    else if (lastOutcome !== "draw") match.round = Math.min(ROUNDS.length - 1, match.round + 1);
    build.setRound(match.round);
    syncUi();
    $("screen-battle").hidden = true;
    $("screen-build").hidden = false;
    build.reset();
    $("modeSeg").querySelector<HTMLButtonElement>("[data-m=draw]")!.click();
    build.msg(`Round ${match.round + 1}: draw a new tower, place the crown, press Ready.`);
    startBuildTimer();
  };
  $("next").addEventListener("click", advance);
  $("modalBtn").addEventListener("click", advance);
}
main();

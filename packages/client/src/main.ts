import { initSim, ROUNDS, settleCheck, towerA } from "@inkfall/sim";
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
    $("roundTag").textContent = `Round ${match.round + 1} of 3 · ${r.mat} · ${r.ink} ink · ${r.ammo} ${r.shot.toLowerCase()}s`;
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

  $("ready").addEventListener("click", () => {
    const layout = build.layout();
    if (!layout) return build.msg("Place your crown first.", "bad");
    const check = settleCheck(layout, build.round);
    if (!check.ok) return build.msg(check.reason, "bad");
    match.started = true;
    syncUi();
    build.locked = true;
    $("screen-build").hidden = true;
    $("screen-battle").hidden = false;
    $("result").hidden = true;
    battle = new Battle(
      { targetCv: $("targetCv") as HTMLCanvasElement, meCv: $("meCv") as HTMLCanvasElement, mePanel: $("mePanel"), round: $("hudRound"), time: $("hudTime"), ammo: $("hudAmmo"), msg: $("battleMsg") },
      layout, towerA, build.round, showResult,
    );
  });

  function showResult(o: Outcome) {
    lastOutcome = o;
    if (o === "win") match.me++;
    else if (o === "lose") match.opp++;
    matchOver = match.me >= WINS_NEEDED || match.opp >= WINS_NEEDED;
    syncUi();
    const roundText = o === "win" ? "You win the round: their crown fell!" : o === "lose" ? "You lose the round: your crown fell." : "Draw: both crowns fell together. Replay the round.";
    const matchText = matchOver ? (match.me > match.opp ? " You win the match!" : " You lose the match.") : "";
    $("resultText").textContent = roundText + matchText;
    $("next").textContent = matchOver ? "New match" : o === "draw" ? "Replay round" : `Start round ${match.round + 2}`;
    $("result").hidden = false;
  }

  $("next").addEventListener("click", () => {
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
  });
}
main();

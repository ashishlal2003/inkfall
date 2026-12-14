import { initSim, ROUNDS, settleCheck, towerA } from "@inkfall/sim";
import { Battle, type Outcome } from "./battle";
import { BuildScreen } from "./build";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main() {
  await initSim();
  const build = new BuildScreen($("buildCv") as HTMLCanvasElement, { fill: $("inkFill"), txt: $("inkTxt"), msg: $("bmsg") });
  let battle: Battle | null = null;
  const segs = (id: string, attr: string, fn: (v: string) => void) =>
    $(id).addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("button");
      if (!b) return;
      Array.from($(id).children).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      fn(b.dataset[attr]!);
    });

  const showRound = () => ($("roundTag").textContent = `${ROUNDS[build.round]!.mat} · ${ROUNDS[build.round]!.ink} ink · ${ROUNDS[build.round]!.ammo} ${ROUNDS[build.round]!.shot.toLowerCase()}s`);
  showRound();
  segs("modeSeg", "m", (m) => build.setMode(m as "draw" | "crown"));
  segs("roundSeg", "r", (r) => { build.setRound(+r); showRound(); });
  $("undo").addEventListener("click", () => build.undo());
  $("clear").addEventListener("click", () => build.reset());

  $("ready").addEventListener("click", () => {
    const layout = build.layout();
    if (!layout) return build.msg("Place your crown first.", "bad");
    const check = settleCheck(layout, build.round);
    if (!check.ok) return build.msg(check.reason, "bad");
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
    $("resultText").textContent = o === "win" ? "You win: their crown fell!" : o === "lose" ? "You lose: your crown fell." : "Draw: both crowns fell together.";
    $("result").hidden = false;
  }

  $("again").addEventListener("click", () => {
    battle?.stop(); battle = null;
    $("screen-battle").hidden = true;
    $("screen-build").hidden = false;
    build.reset();
    build.msg("New round. Draw a tower, place the crown, press Ready.");
  });
}
main();

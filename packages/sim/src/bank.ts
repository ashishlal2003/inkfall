import { line, towerA } from "./fixtures";
import type { Layout } from "./types";

/**
 * Solo opponents: premade towers in three difficulty tiers. A solo match picks one tier-0 tower for round 1,
 * one tier-1 for round 2 and one tier-2 for round 3, at random. Nothing here comes from other players.
 * Tier N must fit round N's ink budget (checked in tests). Coordinates: pixels, ground at y = 360.
 */
export interface BankTower {
  id: string;
  name: string;
  tier: 0 | 1 | 2;
  layout: Layout;
}

const L = line;
let seed = 100;
const s = () => ++seed; // different wobble per stroke

export const TOWER_BANK: readonly BankTower[] = [
  // ---------- Tier 0: friendly ----------
  { id: "table", name: "The Table", tier: 0, layout: towerA },
  {
    id: "post", name: "The Lone Post", tier: 0,
    layout: {
      strokes: [L([340, 356], [460, 356], s()), L([400, 356], [400, 190], s()), L([370, 190], [430, 190], s())],
      crown: { x: 400, y: 120 },
    },
  },
  {
    id: "stairs", name: "The Stairs", tier: 0,
    layout: {
      strokes: [
        L([300, 356], [500, 356], s()), L([480, 356], [480, 290], s()), L([480, 290], [420, 290], s()), L([420, 290], [420, 230], s()),
        L([420, 230], [360, 230], s()), L([360, 230], [360, 170], s()), L([360, 170], [300, 170], s()),
      ],
      crown: { x: 330, y: 110 },
    },
  },
  {
    id: "bench", name: "The Bench", tier: 0,
    layout: {
      strokes: [L([240, 356], [500, 356], s()), L([260, 356], [260, 190], s()), L([480, 356], [480, 190], s()), L([240, 190], [500, 190], s())],
      crown: { x: 370, y: 100 },
    },
  },

  // ---------- Tier 1: needs a plan ----------
  {
    id: "spire", name: "The Spire", tier: 1,
    layout: {
      strokes: [
        L([280, 356], [400, 356], s()), L([300, 356], [300, 150], s()), L([380, 356], [380, 150], s()),
        L([300, 356], [380, 250], s()), L([380, 356], [300, 250], s()), L([290, 250], [390, 250], s()), L([285, 150], [395, 150], s()),
      ],
      crown: { x: 340, y: 90 },
    },
  },
  {
    id: "twins", name: "The Twin Towers", tier: 1,
    layout: {
      strokes: [
        L([280, 356], [440, 356], s()), L([300, 356], [300, 150], s()), L([420, 356], [420, 150], s()),
        L([300, 356], [420, 230], s()), L([420, 356], [300, 230], s()), L([300, 230], [420, 230], s()), L([290, 150], [430, 150], s()),
      ],
      crown: { x: 360, y: 90 },
    },
  },
  {
    id: "tiers", name: "The Three Tiers", tier: 1,
    layout: {
      strokes: [
        L([200, 356], [500, 356], s()), L([230, 356], [230, 270], s()), L([470, 356], [470, 270], s()), L([210, 270], [490, 270], s()),
        L([270, 270], [270, 210], s()), L([430, 270], [430, 210], s()), L([250, 210], [450, 210], s()),
        L([320, 210], [320, 160], s()), L([380, 210], [380, 160], s()), L([300, 160], [400, 160], s()),
      ],
      crown: { x: 350, y: 80 },
    },
  },
  {
    id: "mushroom", name: "The Mushroom", tier: 1,
    layout: {
      strokes: [
        L([360, 356], [440, 356], s()), L([400, 356], [400, 180], s()), L([320, 180], [480, 180], s()),
        L([320, 180], [320, 205], s()), L([480, 180], [480, 205], s()),
      ],
      crown: { x: 400, y: 100 },
    },
  },

  // ---------- Tier 2: hard ----------
  {
    id: "fortress", name: "The Fortress", tier: 2,
    layout: {
      strokes: [
        L([350, 356], [560, 356], s()), L([380, 356], [380, 170], s()), L([530, 356], [530, 170], s()),
        L([380, 356], [530, 263], s()), L([530, 356], [380, 263], s()), L([370, 263], [540, 263], s()), L([370, 170], [540, 170], s()),
        [[246, 356], [246, 226], [266, 226], [266, 356]], // the wall: a separate loop standing in front
      ],
      crown: { x: 455, y: 100 },
    },
  },
  {
    id: "double-wall", name: "The Double Wall", tier: 2,
    layout: {
      strokes: [
        [[200, 356], [200, 236], [220, 236], [220, 356]],
        [[280, 356], [280, 196], [300, 196], [300, 356]],
        L([380, 356], [560, 356], s()), L([410, 356], [410, 160], s()), L([530, 356], [530, 160], s()),
        L([410, 356], [530, 260], s()), L([530, 356], [410, 260], s()), L([400, 260], [540, 260], s()), L([400, 160], [540, 160], s()),
      ],
      crown: { x: 470, y: 90 },
    },
  },
  {
    id: "skyscraper", name: "The Skyscraper", tier: 2,
    layout: {
      strokes: [
        L([300, 356], [420, 356], s()), L([330, 356], [330, 100], s()), L([390, 356], [390, 100], s()),
        L([320, 296], [400, 296], s()), L([320, 236], [400, 236], s()), L([320, 176], [400, 176], s()), L([320, 116], [400, 116], s()),
        L([330, 356], [390, 296], s()), L([390, 356], [330, 296], s()), L([330, 296], [390, 236], s()), L([390, 296], [330, 236], s()),
        L([310, 100], [410, 100], s()),
      ],
      crown: { x: 360, y: 40 },
    },
  },
  {
    id: "citadel", name: "The Citadel", tier: 2,
    layout: {
      strokes: [
        // three separate pillars (no shared base) joined by one high bridge, so they can topple one by one
        L([270, 356], [270, 200], s()), L([310, 356], [310, 200], s()), L([260, 200], [320, 200], s()),
        L([405, 356], [405, 110], s()), L([425, 356], [425, 110], s()), L([395, 110], [435, 110], s()),
        L([520, 356], [520, 200], s()), L([560, 356], [560, 200], s()), L([510, 200], [570, 200], s()),
        L([320, 200], [400, 200], s()), L([430, 200], [510, 200], s()),
      ],
      crown: { x: 415, y: 50 },
    },
  },
];

/** One random tower per tier, for rounds 1 to 3. `rng` returns [0, 1); pass Math.random in the client. */
export function pickSoloOpponents(rng: () => number): BankTower[] {
  return [0, 1, 2].map((tier) => {
    const pool = TOWER_BANK.filter((t) => t.tier === tier);
    return pool[Math.floor(rng() * pool.length)]!;
  });
}

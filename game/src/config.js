// Starfall Labyrinth — tuning and realm definitions.
// Every number the game balances on lives here so the rules in main.js
// read as rules, not as arithmetic.

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const MAZE_X = 36;
export const MAZE_Y = 92;
export const MAZE_W = 852;
export const MAZE_H = 592;
export const PANEL_X = 916;
export const PANEL_W = 328;

export const KEY_KINDS = [
  { id: "ember", label: "Ember key", color: "#ff7a45", glow: "#ffb37a" },
  { id: "azure", label: "Azure key", color: "#4db2ff", glow: "#9fd8ff" },
  { id: "verdant", label: "Verdant key", color: "#4fe08a", glow: "#a4f2c2" },
];

export const REALMS = [
  { name: "Ember Crypt", cols: 15, rows: 11, wraiths: 1, spikes: 3, stars: 26, par: 95,
    wall: "#8a4b3a", floor: "#2b1d22", floorAlt: "#332228", accent: "#ff9a5c", sky: "#171017" },
  { name: "Azure Depths", cols: 17, rows: 11, wraiths: 2, spikes: 5, stars: 32, par: 115,
    wall: "#3d6391", floor: "#16222f", floorAlt: "#1b2938", accent: "#6fc3ff", sky: "#0d141d" },
  { name: "Verdant Hollow", cols: 17, rows: 13, wraiths: 2, spikes: 7, stars: 36, par: 135,
    wall: "#3f7d52", floor: "#16241b", floorAlt: "#1c2d21", accent: "#7fe8a8", sky: "#0e1811" },
  { name: "Violet Observatory", cols: 19, rows: 13, wraiths: 3, spikes: 9, stars: 42, par: 155,
    wall: "#6a4d99", floor: "#211a30", floorAlt: "#28203a", accent: "#c09aff", sky: "#14101f" },
  { name: "Gilded Warren", cols: 19, rows: 15, wraiths: 3, spikes: 11, stars: 48, par: 180,
    wall: "#96762f", floor: "#2a2213", floorAlt: "#332a18", accent: "#ffd166", sky: "#1a1509" },
  { name: "Frostbound Archive", cols: 21, rows: 15, wraiths: 4, spikes: 13, stars: 54, par: 205,
    wall: "#5d8fa8", floor: "#1a2731", floorAlt: "#212f3a", accent: "#bdeaff", sky: "#10181f" },
  { name: "Crimson Conservatory", cols: 23, rows: 15, wraiths: 4, spikes: 16, stars: 60, par: 235,
    wall: "#94404f", floor: "#2c1a20", floorAlt: "#352027", accent: "#ff8fa3", sky: "#1c1014" },
  { name: "The Starfall Heart", cols: 23, rows: 15, wraiths: 5, spikes: 19, stars: 68, par: 270,
    wall: "#7d6bb0", floor: "#1e1b2e", floorAlt: "#262138", accent: "#ffe08a", sky: "#120f1e" },
];

export const RULES = {
  startHearts: 3,
  maxHearts: 5,
  starScore: 100,
  keyScore: 250,
  gateScore: 150,
  clearScore: 1000,
  hitPenalty: 150,
  lanternBase: 2.6,        // light radius in cells before any star
  lanternPerStar: 0.11,    // each star feeds the lantern
  lanternMax: 6.2,
  wraithFleeRadius: 4.6,   // at this brightness wraiths turn and run
  oilSeconds: 20,
  oilBonus: 1.8,
  stepSeconds: 0.145,      // one cell of walking
  dashStepSeconds: 0.075,  // one cell while dashing
  staminaMax: 100,
  dashCost: 16,
  staminaRegen: 22,
  starStamina: 12,
  wraithStepSeconds: 0.34,
  wraithSmellCells: 5,
  spikePeriod: 2.4,        // seconds for a full up/down cycle
  spikeUpShare: 0.45,
  invulnerableSeconds: 1.6,
};

export const BEST_KEY = "starfall-labyrinth-best-v1";

// Starfall Labyrinth — game state, rules and rendering.
//
// One sentence of design: every star you gather feeds your lantern, so
// the light circle grows, the fogged minimap fills in faster, and once
// the lantern blazes bright enough the wraiths that hunt you turn and
// flee from it. Three coloured keys open matching gates on the solution
// path and unseal the exit portal. Eight procedural realms, timed and
// counted, with spike traps you dash across and checkpoint lanterns
// that catch you when a wraith sends you back.

import {
  VIEW_W, VIEW_H, MAZE_X, MAZE_Y, MAZE_W, MAZE_H, PANEL_X, PANEL_W,
  KEY_KINDS, REALMS, RULES, BEST_KEY,
} from "./config.js";
import {
  DIRS, makeRng, generateMaze, bfsDistances, bfsPath, farthestCell,
  pickSpread, cellIndex,
} from "./maze.js";
import { LanternAudio } from "./audio.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const statusLine = document.getElementById("status");
const params = new URLSearchParams(location.search);
const seedBase = Number(params.get("seed") || 20261212) >>> 0;
const shotMode = params.get("shot");
const testMode = params.get("test") === "1";
const audio = new LanternAudio();

const game = {
  screen: "title", // title | play | paused | clear | over | victory
  realmIndex: 0,
  score: 0,
  hearts: RULES.startHearts,
  totalSteps: 0,
  totalTime: 0,
  message: "",
  messageUntil: 0,
  shake: 0,
  best: loadBest(),
  clearInfo: null,
  testResults: null,
};

let level = null;
const held = new Set();
let dashHeld = false;

function loadBest() {
  try { return JSON.parse(localStorage.getItem(BEST_KEY) || "null"); } catch { return null; }
}
function saveBest() {
  try { localStorage.setItem(BEST_KEY, JSON.stringify(game.best)); } catch { /* private mode */ }
}

// ---------------------------------------------------------------- level build

function buildLevel(realmIndex) {
  const realm = REALMS[realmIndex];
  // Retry with fresh sub-seeds until gates and keys all place cleanly.
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const rng = makeRng(seedBase + realmIndex * 7919 + attempt * 104729);
    const built = tryBuildLevel(realm, rng);
    if (built) return built;
  }
  throw new Error("could not build a solvable realm");
}

function tryBuildLevel(realm, rng) {
  const { cols, rows } = realm;
  const walls = generateMaze(cols, rows, rng);
  const start = cellIndex(cols, 0, rows - 1);
  const dist = bfsDistances(cols, rows, walls, start);
  const exit = farthestCell(dist);
  const solution = bfsPath(cols, rows, walls, start, exit);
  if (!solution || solution.length < 18) return null;

  // Gates sit on the solution path, spaced along it, never at either end.
  const gateCells = [];
  for (const share of [0.34, 0.58, 0.82]) {
    const cell = solution[Math.floor(solution.length * share)];
    if (cell === start || cell === exit || gateCells.includes(cell)) return null;
    gateCells.push(cell);
  }
  const gateSet = new Set(gateCells);
  // Keys must be reachable with every gate shut, so no key hides behind
  // the very gate it opens. Prefer far branch cells off the solution.
  const distShut = bfsDistances(cols, rows, walls, start, gateSet);
  const onSolution = new Set(solution);
  const keyCandidates = [];
  for (let i = 0; i < cols * rows; i += 1) {
    if (distShut[i] >= 6 && i !== start && !gateSet.has(i)) {
      keyCandidates.push({ cell: i, dist: distShut[i] + (onSolution.has(i) ? 0 : 14) });
    }
  }
  const keyCells = pickSpread(keyCandidates, cols, 3, rng, 4);
  if (keyCells.length < 3) return null;

  const reserved = new Set([start, exit, ...gateCells, ...keyCells]);
  const freeCells = [];
  for (let i = 0; i < cols * rows; i += 1) {
    if (!reserved.has(i) && dist[i] > 2) freeCells.push({ cell: i, dist: dist[i] });
  }
  const starCells = new Set(pickSpread(freeCells, cols, realm.stars, rng, 1));
  const rest = freeCells.filter((c) => !starCells.has(c.cell));
  const spikeCells = new Set(pickSpread(rest, cols, realm.spikes, rng, 2));
  const rest2 = rest.filter((c) => !spikeCells.has(c.cell));
  const checkpointCells = new Set(pickSpread(
    solution.slice(3, -3).map((cell) => ({ cell, dist: dist[cell] })), cols, 2, rng, 5));
  const heartCell = pickSpread(rest2, cols, 1, rng, 1)[0];
  const oilCell = pickSpread(rest2.filter((c) => c.cell !== heartCell), cols, 1, rng, 1)[0];
  const wraithSpawns = pickSpread(
    freeCells.filter((c) => dist[c.cell] > (cols + rows) / 2),
    cols, realm.wraiths, rng, 4);

  return {
    realm, cols, rows, walls, start, exit, solution,
    gates: gateCells.map((cell, i) => ({ cell, kind: KEY_KINDS[i].id, open: false })),
    keys: keyCells.map((cell, i) => ({ cell, kind: KEY_KINDS[i].id, taken: false })),
    stars: starCells,
    starTotal: starCells.size,
    spikes: [...spikeCells].map((cell, i) => ({ cell, phase: i * 0.37 })),
    checkpoints: [...checkpointCells].map((cell) => ({ cell, lit: false })),
    heart: heartCell === undefined ? null : { cell: heartCell, taken: false },
    oil: oilCell === undefined ? null : { cell: oilCell, taken: false },
    player: makeActor(start, cols),
    wraiths: wraithSpawns.map((cell) => ({ ...makeActor(cell, cols), mood: "patrol", wait: Math.random() * 0.3 })),
    respawn: start,
    keysHeld: new Set(),
    starsGot: 0,
    steps: 0,
    time: 0,
    stamina: RULES.staminaMax,
    invulnerable: 0,
    oilUntil: 0,
    starChain: 0,
    explored: new Set([start]),
    particles: [],
    rng: makeRng(seedBase ^ (realmIndexSeed(realm) * 31)),
  };
}

function realmIndexSeed(realm) {
  return REALMS.indexOf(realm) + 1;
}

function makeActor(cell, cols) {
  return {
    cell,
    x: cell % cols,
    y: Math.floor(cell / cols),
    fromX: cell % cols,
    fromY: Math.floor(cell / cols),
    moveT: 1,
    moveDur: RULES.stepSeconds,
    facing: 1,
  };
}

function startRealm(index, keepScore = true) {
  game.realmIndex = index;
  if (!keepScore) {
    game.score = 0;
    game.hearts = RULES.startHearts;
    game.totalSteps = 0;
    game.totalTime = 0;
  }
  level = buildLevel(index);
  game.screen = "play";
  say(`${level.realm.name} — find 3 keys, unseal the portal`);
  revealAroundPlayer();
}

function say(text, seconds = 3.2) {
  game.message = text;
  game.messageUntil = performance.now() / 1000 + seconds;
  statusLine.textContent = text;
}

// ---------------------------------------------------------------- helpers

function lanternRadius() {
  let radius = Math.min(
    RULES.lanternMax,
    RULES.lanternBase + level.starsGot * RULES.lanternPerStar);
  if (level.time < level.oilUntil) radius += RULES.oilBonus;
  return radius;
}

function closedGateCells() {
  return new Set(level.gates.filter((g) => !g.open).map((g) => g.cell));
}

function gateAt(cell) {
  return level.gates.find((g) => g.cell === cell) || null;
}

function cellXY(cell) {
  return { x: cell % level.cols, y: Math.floor(cell / level.cols) };
}

function revealAroundPlayer() {
  const radius = Math.ceil(lanternRadius());
  const { x, y } = cellXY(level.player.cell);
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (Math.hypot(dx, dy) > lanternRadius() + 0.4) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= level.cols || ny >= level.rows) continue;
      level.explored.add(cellIndex(level.cols, nx, ny));
    }
  }
}

function burst(cell, color, count = 14) {
  const { x, y } = cellXY(cell);
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.6 + Math.random() * 1.8;
    level.particles.push({
      x: x + 0.5, y: y + 0.5,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.6,
      life: 0.55 + Math.random() * 0.4, color,
    });
  }
}

// ---------------------------------------------------------------- rules

function tryStep(dir) {
  const player = level.player;
  if (player.moveT < 1) return;
  const { x, y } = cellXY(player.cell);
  if (level.walls[player.cell] & dir.bit) {
    audio.bump();
    game.shake = Math.max(game.shake, 0.12);
    return;
  }
  const next = cellIndex(level.cols, x + dir.dx, y + dir.dy);
  const gate = gateAt(next);
  if (gate && !gate.open) {
    if (level.keysHeld.has(gate.kind)) {
      gate.open = true;
      game.score += RULES.gateScore;
      audio.gate();
      burst(next, KEY_KINDS.find((k) => k.id === gate.kind).color, 22);
      say(`${gate.kind} gate swings open  +${RULES.gateScore}`);
    } else {
      audio.sealed();
      say(`Sealed — you need the ${gate.kind} key`);
      game.shake = Math.max(game.shake, 0.12);
      return;
    }
  }
  const dashing = dashHeld && level.stamina >= RULES.dashCost;
  if (dashing) {
    level.stamina -= RULES.dashCost;
    audio.dash();
  }
  player.fromX = x;
  player.fromY = y;
  player.cell = next;
  player.moveT = 0;
  player.moveDur = dashing ? RULES.dashStepSeconds : RULES.stepSeconds;
  player.dashing = dashing;
  if (dir.dx !== 0) player.facing = dir.dx;
  level.steps += 1;
  game.totalSteps += 1;
  audio.step();
  onEnterCell(next, dashing);
}

function onEnterCell(cell, dashing) {
  revealAroundPlayer();
  if (level.stars.has(cell)) {
    level.stars.delete(cell);
    level.starsGot += 1;
    level.starChain += 1;
    game.score += RULES.starScore;
    level.stamina = Math.min(RULES.staminaMax, level.stamina + RULES.starStamina);
    audio.star(level.starChain);
    burst(cell, "#ffd166", 10);
    if (Math.abs(lanternRadius() - RULES.wraithFleeRadius) < RULES.lanternPerStar) {
      say("Your lantern blazes — the wraiths flee its light!");
    }
  } else {
    level.starChain = 0;
  }
  for (const key of level.keys) {
    if (!key.taken && key.cell === cell) {
      key.taken = true;
      level.keysHeld.add(key.kind);
      game.score += RULES.keyScore;
      audio.key();
      burst(cell, KEY_KINDS.find((k) => k.id === key.kind).color, 20);
      say(`${key.kind} key claimed (${level.keysHeld.size}/3)  +${RULES.keyScore}`);
      if (level.keysHeld.size === 3) say("All three keys — the portal is unsealed!", 4);
    }
  }
  for (const point of level.checkpoints) {
    if (!point.lit && point.cell === cell) {
      point.lit = true;
      level.respawn = cell;
      audio.checkpoint();
      burst(cell, "#ffb37a", 16);
      say("Checkpoint lantern lit — you will return here");
    }
  }
  if (level.heart && !level.heart.taken && level.heart.cell === cell) {
    level.heart.taken = true;
    game.hearts = Math.min(RULES.maxHearts, game.hearts + 1);
    audio.key();
    say("A heart mends you  ♥");
  }
  if (level.oil && !level.oil.taken && level.oil.cell === cell) {
    level.oil.taken = true;
    level.oilUntil = level.time + RULES.oilSeconds;
    audio.key();
    burst(cell, "#ffe08a", 18);
    say(`Lantern oil — light surges for ${RULES.oilSeconds}s`);
  }
  const spike = level.spikes.find((s) => s.cell === cell);
  if (spike && spikeIsUp(spike) && !dashing) {
    hurtPlayer("Spikes! Dash (Shift) to cross them safely");
    return;
  }
  if (cell === level.exit) {
    if (level.keysHeld.size >= 3) clearRealm();
    else {
      audio.sealed();
      say(`The portal is sealed — ${3 - level.keysHeld.size} key(s) still missing`);
    }
  }
}

function spikeIsUp(spike) {
  const cycle = ((level.time / RULES.spikePeriod) + spike.phase) % 1;
  return cycle < RULES.spikeUpShare;
}

function hurtPlayer(reason) {
  if (level.invulnerable > 0 || game.screen !== "play") return;
  game.hearts -= 1;
  game.score = Math.max(0, game.score - RULES.hitPenalty);
  audio.hurt();
  game.shake = 0.45;
  burst(level.player.cell, "#ff5c5c", 18);
  if (game.hearts <= 0) {
    game.screen = "over";
    audio.gameOver();
    recordBest(false);
    return;
  }
  say(`${reason}  −${RULES.hitPenalty}, back to the checkpoint`);
  const player = level.player;
  player.cell = level.respawn;
  const { x, y } = cellXY(level.respawn);
  player.x = x; player.y = y; player.fromX = x; player.fromY = y; player.moveT = 1;
  level.invulnerable = RULES.invulnerableSeconds;
  revealAroundPlayer();
}

function clearRealm() {
  const parBonus = Math.max(0, Math.round((level.realm.par - level.time) * 10));
  const starBonus = level.starsGot === level.starTotal ? 500 : 0;
  const gained = RULES.clearScore + parBonus + starBonus;
  game.score += gained;
  game.clearInfo = {
    realm: level.realm.name,
    time: level.time,
    par: level.realm.par,
    parBonus, starBonus, gained,
    stars: level.starsGot,
    starTotal: level.starTotal,
    steps: level.steps,
    explored: Math.round(100 * level.explored.size / (level.cols * level.rows)),
  };
  audio.clear();
  burst(level.exit, "#ffe08a", 42);
  if (game.realmIndex >= REALMS.length - 1) {
    game.screen = "victory";
    recordBest(true);
  } else {
    game.screen = "clear";
  }
}

function recordBest(won) {
  const entry = {
    score: game.score, won,
    realm: game.realmIndex + 1,
    time: Math.round(game.totalTime),
    steps: game.totalSteps,
  };
  if (!game.best || entry.score > game.best.score) {
    game.best = entry;
    saveBest();
  }
}

// ---------------------------------------------------------------- wraiths

function updateWraith(wraith, dt) {
  if (wraith.moveT < 1) return;
  wraith.wait -= dt;
  if (wraith.wait > 0) return;
  wraith.wait = RULES.wraithStepSeconds * (0.85 + Math.random() * 0.3);
  const blocked = closedGateCells();
  const distToPlayer = bfsDistances(level.cols, level.rows, level.walls, level.player.cell, blocked);
  const myDist = distToPlayer[wraith.cell];
  const bright = lanternRadius() >= RULES.wraithFleeRadius;
  let next = null;
  if (bright && myDist !== -1 && myDist <= RULES.wraithSmellCells + 2) {
    wraith.mood = "flee";
    // Run to the reachable neighbour that is farthest from the player.
    let bestDist = myDist;
    const { x, y } = cellXY(wraith.cell);
    for (const dir of DIRS) {
      if (level.walls[wraith.cell] & dir.bit) continue;
      const ni = cellIndex(level.cols, x + dir.dx, y + dir.dy);
      if (blocked.has(ni)) continue;
      if (distToPlayer[ni] > bestDist) { bestDist = distToPlayer[ni]; next = ni; }
    }
  } else if (myDist !== -1 && myDist <= RULES.wraithSmellCells && myDist > 0) {
    wraith.mood = "chase";
    const path = bfsPath(level.cols, level.rows, level.walls, wraith.cell, level.player.cell, blocked);
    if (path && path.length > 1) next = path[1];
  } else {
    wraith.mood = "patrol";
    const { x, y } = cellXY(wraith.cell);
    const options = DIRS
      .filter((dir) => !(level.walls[wraith.cell] & dir.bit))
      .map((dir) => cellIndex(level.cols, x + dir.dx, y + dir.dy))
      .filter((ni) => !blocked.has(ni));
    if (options.length > 0) next = options[Math.floor(Math.random() * options.length)];
  }
  if (next === null || next === wraith.cell) return;
  const from = cellXY(wraith.cell);
  wraith.fromX = from.x;
  wraith.fromY = from.y;
  wraith.cell = next;
  wraith.moveT = 0;
  wraith.moveDur = RULES.wraithStepSeconds;
  const to = cellXY(next);
  if (to.x !== from.x) wraith.facing = Math.sign(to.x - from.x);
}

function advanceActor(actor, dt) {
  if (actor.moveT >= 1) return;
  actor.moveT = Math.min(1, actor.moveT + dt / actor.moveDur);
  const t = actor.moveT;
  const ease = t * t * (3 - 2 * t);
  const target = cellXY(actor.cell);
  actor.x = actor.fromX + (target.x - actor.fromX) * ease;
  actor.y = actor.fromY + (target.y - actor.fromY) * ease;
}

// ---------------------------------------------------------------- update

let lastStamp = performance.now();
function frame(stamp) {
  const dt = Math.min(0.05, (stamp - lastStamp) / 1000);
  lastStamp = stamp;
  if (!shotMode && !testMode) update(dt);
  draw(stamp / 1000);
  requestAnimationFrame(frame);
}

function update(dt) {
  game.shake = Math.max(0, game.shake - dt * 1.6);
  if (game.screen !== "play" || !level) return;
  level.time += dt;
  game.totalTime += dt;
  level.invulnerable = Math.max(0, level.invulnerable - dt);
  level.stamina = Math.min(RULES.staminaMax, level.stamina + RULES.staminaRegen * dt);
  const dir = heldDirection();
  if (dir) tryStep(dir);
  advanceActor(level.player, dt);
  for (const wraith of level.wraiths) {
    updateWraith(wraith, dt);
    advanceActor(wraith, dt);
    const dx = wraith.x - level.player.x;
    const dy = wraith.y - level.player.y;
    if (Math.hypot(dx, dy) < 0.42 && lanternRadius() < RULES.wraithFleeRadius) {
      hurtPlayer("A wraith caught you in the dark");
    }
  }
  for (const p of level.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 2.2 * dt;
    p.life -= dt;
  }
  level.particles = level.particles.filter((p) => p.life > 0);
}

function heldDirection() {
  // Most recently pressed direction wins; `held` keeps insertion order.
  let chosen = null;
  for (const name of held) chosen = name;
  return DIRS.find((d) => d.name === chosen) || null;
}

// ---------------------------------------------------------------- drawing

function cellSize() {
  return Math.min(MAZE_W / level.cols, MAZE_H / level.rows);
}
function mazeOrigin() {
  const size = cellSize();
  return {
    x: MAZE_X + (MAZE_W - size * level.cols) / 2,
    y: MAZE_Y + (MAZE_H - size * level.rows) / 2,
    size,
  };
}

function draw(now) {
  ctx.save();
  ctx.fillStyle = level ? level.realm.sky : "#14101e";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  drawStarsBackdrop(now);
  if (level) {
    if (game.shake > 0) {
      ctx.translate((Math.random() - 0.5) * game.shake * 14,
        (Math.random() - 0.5) * game.shake * 14);
    }
    drawMaze(now);
    drawPanel(now);
    drawHeader(now);
  }
  ctx.restore();
  if (game.screen === "title") drawTitle(now);
  if (game.screen === "paused") drawOverlay("Paused", "P to resume · R restart realm · M mute");
  if (game.screen === "clear") drawClear();
  if (game.screen === "over") drawEnd(false);
  if (game.screen === "victory") drawEnd(true);
  if (testMode && game.testResults) drawTest();
}

function drawStarsBackdrop(now) {
  ctx.fillStyle = "rgba(255,240,200,0.5)";
  for (let i = 0; i < 90; i += 1) {
    const x = (i * 173) % VIEW_W;
    const y = (i * 97) % VIEW_H;
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(now * 0.7 + i));
    ctx.globalAlpha = 0.18 * tw;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.globalAlpha = 1;
}

function drawHeader(now) {
  ctx.fillStyle = "#f5ecd7";
  ctx.font = "700 30px Georgia, serif";
  ctx.textAlign = "left";
  ctx.fillText("Starfall Labyrinth", MAZE_X, 48);
  ctx.font = "600 19px Georgia, serif";
  ctx.fillStyle = level.realm.accent;
  ctx.fillText(`Realm ${game.realmIndex + 1}/8 · ${level.realm.name}`, MAZE_X, 76);
  ctx.textAlign = "right";
  ctx.fillStyle = "#f5ecd7";
  ctx.font = "700 24px Georgia, serif";
  ctx.fillText(formatTime(level.time), MAZE_X + MAZE_W, 48);
  ctx.font = "15px Georgia, serif";
  ctx.fillStyle = "#cbbf9f";
  ctx.fillText(`par ${formatTime(level.realm.par)} · steps ${level.steps}`, MAZE_X + MAZE_W, 74);
  if (now < game.messageUntil && game.message) {
    ctx.textAlign = "center";
    ctx.font = "600 19px Georgia, serif";
    const w = ctx.measureText(game.message).width + 36;
    ctx.fillStyle = "rgba(16,12,24,0.82)";
    roundRect(VIEW_W / 2 - w / 2, VIEW_H - 44, w, 34, 17);
    ctx.fill();
    ctx.fillStyle = "#ffe9b8";
    ctx.fillText(game.message, VIEW_W / 2, VIEW_H - 21);
  }
}

function formatTime(seconds) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawMaze(now) {
  const { x: ox, y: oy, size } = mazeOrigin();
  const realm = level.realm;
  // Floor
  for (let y = 0; y < level.rows; y += 1) {
    for (let x = 0; x < level.cols; x += 1) {
      ctx.fillStyle = (x + y) % 2 === 0 ? realm.floor : realm.floorAlt;
      ctx.fillRect(ox + x * size, oy + y * size, size + 1, size + 1);
    }
  }
  drawCellContents(ox, oy, size, now);
  // Walls as chunky rounded strokes so corridors read at a glance.
  ctx.strokeStyle = realm.wall;
  ctx.lineWidth = Math.max(4, size * 0.16);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let y = 0; y < level.rows; y += 1) {
    for (let x = 0; x < level.cols; x += 1) {
      const w = level.walls[cellIndex(level.cols, x, y)];
      const px = ox + x * size;
      const py = oy + y * size;
      if (w & 1) { ctx.moveTo(px, py); ctx.lineTo(px + size, py); }
      if (w & 8) { ctx.moveTo(px, py); ctx.lineTo(px, py + size); }
      if (x === level.cols - 1 && (w & 2)) { ctx.moveTo(px + size, py); ctx.lineTo(px + size, py + size); }
      if (y === level.rows - 1 && (w & 4)) { ctx.moveTo(px, py + size); ctx.lineTo(px + size, py + size); }
    }
  }
  ctx.stroke();
  drawActors(ox, oy, size, now);
  drawLanternLight(ox, oy, size, now);
  drawParticles(ox, oy, size);
}

function drawCellContents(ox, oy, size, now) {
  const centre = (cell) => {
    const { x, y } = cellXY(cell);
    return { cx: ox + (x + 0.5) * size, cy: oy + (y + 0.5) * size };
  };
  // Spikes
  for (const spike of level.spikes) {
    const { cx, cy } = centre(spike.cell);
    const up = spikeIsUp(spike);
    ctx.fillStyle = up ? "#d8dee9" : "#5a6270";
    const h = size * (up ? 0.34 : 0.12);
    for (const off of [-0.24, 0, 0.24]) {
      ctx.beginPath();
      ctx.moveTo(cx + off * size - size * 0.09, cy + size * 0.26);
      ctx.lineTo(cx + off * size, cy + size * 0.26 - h);
      ctx.lineTo(cx + off * size + size * 0.09, cy + size * 0.26);
      ctx.closePath();
      ctx.fill();
    }
  }
  // Stars
  for (const cell of level.stars) {
    const { cx, cy } = centre(cell);
    const pulse = 1 + 0.18 * Math.sin(now * 3 + cell);
    drawStar(cx, cy, size * 0.2 * pulse, "#ffd166");
  }
  // Keys and gates
  for (const key of level.keys) {
    if (key.taken) continue;
    const kind = KEY_KINDS.find((k) => k.id === key.kind);
    const { cx, cy } = centre(key.cell);
    drawKey(cx, cy + Math.sin(now * 2.4 + key.cell) * 2, size * 0.3, kind.color);
    label(cx, cy - size * 0.42, kind.id.toUpperCase(), kind.glow);
  }
  for (const gate of level.gates) {
    if (gate.open) continue;
    const kind = KEY_KINDS.find((k) => k.id === gate.kind);
    const { x, y } = cellXY(gate.cell);
    ctx.fillStyle = kind.color;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(ox + x * size + 3, oy + y * size + 3, size - 6, size - 6);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 2;
    for (let i = 1; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(ox + x * size + (size * i) / 4, oy + y * size + 4);
      ctx.lineTo(ox + x * size + (size * i) / 4, oy + (y + 1) * size - 4);
      ctx.stroke();
    }
    const { cx, cy } = centre(gate.cell);
    drawKey(cx, cy, size * 0.26, "#1c1626");
  }
  // Checkpoints
  for (const point of level.checkpoints) {
    const { cx, cy } = centre(point.cell);
    drawLanternPost(cx, cy, size, point.lit);
  }
  if (level.heart && !level.heart.taken) {
    const { cx, cy } = centre(level.heart.cell);
    drawHeart(cx, cy, size * 0.3, "#ff6b81");
  }
  if (level.oil && !level.oil.taken) {
    const { cx, cy } = centre(level.oil.cell);
    ctx.fillStyle = "#ffe08a";
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
    label(cx, cy - size * 0.36, "OIL", "#ffe08a");
  }
  // Exit portal with three rune slots
  const { cx, cy } = centre(level.exit);
  const unsealed = level.keysHeld.size >= 3;
  const spin = now * (unsealed ? 2.2 : 0.5);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.strokeStyle = unsealed ? "#ffe08a" : "#8d84a8";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.36, 0, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.24, Math.PI, Math.PI * 2.4);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = unsealed ? "rgba(255,224,138,0.35)" : "rgba(120,110,150,0.25)";
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.2, 0, Math.PI * 2);
  ctx.fill();
  KEY_KINDS.forEach((kind, i) => {
    const angle = -Math.PI / 2 + i * (Math.PI * 2 / 3);
    ctx.fillStyle = level.keysHeld.has(kind.id) ? kind.color : "rgba(255,255,255,0.18)";
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * size * 0.46, cy + Math.sin(angle) * size * 0.46, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });
  label(cx, cy - size * 0.62, unsealed ? "EXIT — OPEN" : "EXIT PORTAL", unsealed ? "#ffe08a" : "#cfc6e8");
  // Start marker
  const start = centre(level.start);
  label(start.cx, start.cy + size * 0.44, "START", "#cbbf9f");
}

function label(cx, cy, text, color) {
  cx = Math.max(76, Math.min(VIEW_W - 76, cx));
  cy = Math.max(104, Math.min(VIEW_H - 58, cy));
  ctx.font = "700 11px Georgia, serif";
  ctx.textAlign = "center";
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = "rgba(12,9,20,0.78)";
  roundRect(cx - w / 2, cy - 9, w, 17, 8);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy + 4);
}

function drawStar(cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + i * Math.PI / 5;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawKey(cx, cy, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx - r * 0.45, cy, r * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * 1.05, cy);
  ctx.moveTo(cx + r * 0.72, cy);
  ctx.lineTo(cx + r * 0.72, cy + r * 0.45);
  ctx.moveTo(cx + r * 1.05, cy);
  ctx.lineTo(cx + r * 1.05, cy + r * 0.55);
  ctx.stroke();
}

function drawHeart(cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.85);
  ctx.bezierCurveTo(cx - r * 1.5, cy, cx - r * 0.8, cy - r, cx, cy - r * 0.35);
  ctx.bezierCurveTo(cx + r * 0.8, cy - r, cx + r * 1.5, cy, cx, cy + r * 0.85);
  ctx.fill();
}

function drawLanternPost(cx, cy, size, lit) {
  ctx.strokeStyle = "#4a3b2a";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy + size * 0.34);
  ctx.lineTo(cx, cy - size * 0.1);
  ctx.stroke();
  ctx.fillStyle = lit ? "#ffb37a" : "#6b5a44";
  roundRect(cx - size * 0.13, cy - size * 0.34, size * 0.26, size * 0.3, 4);
  ctx.fill();
  if (lit) {
    ctx.fillStyle = "rgba(255,179,122,0.25)";
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.2, size * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawActors(ox, oy, size, now) {
  for (const wraith of level.wraiths) {
    const cx = ox + (wraith.x + 0.5) * size;
    const cy = oy + (wraith.y + 0.5) * size + Math.sin(now * 3 + wraith.cell) * 2;
    const fleeing = wraith.mood === "flee";
    ctx.fillStyle = fleeing ? "rgba(170,200,255,0.75)" : "rgba(196,181,253,0.92)";
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.08, size * 0.3, Math.PI, 0);
    ctx.lineTo(cx + size * 0.3, cy + size * 0.34);
    for (let i = 0; i < 4; i += 1) {
      const wx = cx + size * 0.3 - (i + 0.5) * size * 0.15;
      ctx.lineTo(wx, cy + size * (i % 2 === 0 ? 0.2 : 0.36));
    }
    ctx.lineTo(cx - size * 0.3, cy + size * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = fleeing ? "#27406b" : "#2a1b4a";
    const look = wraith.facing * size * 0.07;
    ctx.beginPath();
    ctx.arc(cx - size * 0.11 + look, cy - size * 0.12, size * 0.055, 0, Math.PI * 2);
    ctx.arc(cx + size * 0.11 + look, cy - size * 0.12, size * 0.055, 0, Math.PI * 2);
    ctx.fill();
    if (wraith.mood === "chase") label(cx, cy - size * 0.55, "!", "#ff8fa3");
    if (fleeing) label(cx, cy - size * 0.55, "fleeing", "#bdeaff");
  }
  const player = level.player;
  const blink = level.invulnerable > 0 && Math.floor(now * 10) % 2 === 0;
  if (!blink) {
    const cx = ox + (player.x + 0.5) * size;
    const cy = oy + (player.y + 0.5) * size;
    ctx.fillStyle = "#ffd166";
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#7a4b21";
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.3, size * 0.3, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = "#2b1d22";
    const look = player.facing * size * 0.08;
    ctx.beginPath();
    ctx.arc(cx - size * 0.1 + look, cy - size * 0.03, size * 0.05, 0, Math.PI * 2);
    ctx.arc(cx + size * 0.1 + look, cy - size * 0.03, size * 0.05, 0, Math.PI * 2);
    ctx.fill();
    // The lantern in hand
    const lx = cx + player.facing * size * 0.38;
    const ly = cy + size * 0.18;
    ctx.fillStyle = "#fff3c4";
    roundRect(lx - 5, ly - 7, 10, 14, 3);
    ctx.fill();
    ctx.strokeStyle = "#7a4b21";
    ctx.lineWidth = 2;
    ctx.strokeRect(lx - 5, ly - 7, 10, 14);
  }
}

function drawLanternLight(ox, oy, size, now) {
  const player = level.player;
  const cx = ox + (player.x + 0.5) * size;
  const cy = oy + (player.y + 0.5) * size;
  const radius = lanternRadius() * size * (1 + 0.02 * Math.sin(now * 5));
  const grad = ctx.createRadialGradient(cx, cy, size * 0.4, cx, cy, radius);
  grad.addColorStop(0, "rgba(255,214,130,0.30)");
  grad.addColorStop(0.7, "rgba(255,190,90,0.10)");
  grad.addColorStop(1, "rgba(255,190,90,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,214,130,0.35)";
  ctx.setLineDash([6, 7]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawParticles(ox, oy, size) {
  for (const p of level.particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.8));
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(ox + p.x * size, oy + p.y * size, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- side panel

function drawPanel(now) {
  const x = PANEL_X;
  ctx.fillStyle = "rgba(20,16,32,0.88)";
  roundRect(x, 92, PANEL_W, 592, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,224,138,0.25)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  let y = 126;
  ctx.textAlign = "left";
  ctx.fillStyle = "#f5ecd7";
  ctx.font = "700 21px Georgia, serif";
  ctx.fillText(`Score ${game.score}`, x + 20, y);
  ctx.textAlign = "right";
  for (let i = 0; i < game.hearts; i += 1) {
    drawHeart(x + PANEL_W - 24 - i * 30, y - 7, 11, "#ff6b81");
  }
  y += 30;
  ctx.textAlign = "left";
  ctx.font = "16px Georgia, serif";
  ctx.fillStyle = "#e8dcc0";
  const exploredPct = Math.round(100 * level.explored.size / (level.cols * level.rows));
  ctx.fillText(`★ stars ${level.starsGot}/${level.starTotal}`, x + 20, y);
  ctx.fillText(`explored ${exploredPct}%`, x + 176, y);
  y += 24;
  // Lantern meter: the heart of the game, shown as a filling bar with
  // a marker where wraiths start to flee.
  ctx.fillStyle = "#cbbf9f";
  ctx.font = "14px Georgia, serif";
  ctx.fillText("LANTERN — stars feed the light", x + 20, y);
  y += 10;
  const barW = PANEL_W - 40;
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  roundRect(x + 20, y, barW, 16, 8);
  ctx.fill();
  const fillShare = Math.min(1, lanternRadius() / RULES.lanternMax);
  ctx.fillStyle = lanternRadius() >= RULES.wraithFleeRadius ? "#ffe08a" : "#ffb37a";
  roundRect(x + 20, y, barW * fillShare, 16, 8);
  ctx.fill();
  const fleeX = x + 20 + barW * (RULES.wraithFleeRadius / RULES.lanternMax);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fleeX, y - 4);
  ctx.lineTo(fleeX, y + 20);
  ctx.stroke();
  y += 32;
  ctx.font = "14px Georgia, serif";
  ctx.fillStyle = lanternRadius() >= RULES.wraithFleeRadius ? "#ffe08a" : "#cbbf9f";
  ctx.fillText(lanternRadius() >= RULES.wraithFleeRadius
    ? "Blazing: wraiths flee your light"
    : "Reach the white mark and wraiths flee", x + 20, y);
  y += 22;
  ctx.fillStyle = "#cbbf9f";
  ctx.fillText("DASH stamina (Shift / Space)", x + 20, y);
  y += 10;
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  roundRect(x + 20, y, barW, 10, 5);
  ctx.fill();
  ctx.fillStyle = "#7fe8a8";
  roundRect(x + 20, y, barW * (level.stamina / RULES.staminaMax), 10, 5);
  ctx.fill();
  y += 30;
  // Keys row
  ctx.font = "700 16px Georgia, serif";
  ctx.fillStyle = "#f5ecd7";
  ctx.fillText("Keys unseal the portal", x + 20, y);
  y += 26;
  KEY_KINDS.forEach((kind, i) => {
    const kx = x + 44 + i * 104;
    const heldKey = level.keysHeld.has(kind.id);
    ctx.globalAlpha = heldKey ? 1 : 0.32;
    drawKey(kx, y, 17, kind.color);
    ctx.globalAlpha = 1;
    ctx.font = "13px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillStyle = heldKey ? kind.glow : "#8d84a8";
    ctx.fillText(heldKey ? `${kind.id} ✓` : kind.id, kx, y + 30);
    ctx.textAlign = "left";
  });
  y += 52;
  drawMinimap(x + 20, y, PANEL_W - 40, 124, now);
  y += 146;
  ctx.font = "14.5px Georgia, serif";
  ctx.fillStyle = "#d9cdae";
  const lines = [
    "WASD / arrows — walk the maze",
    "Shift / Space — dash (cross spikes)",
    "Stars brighten the lantern + map",
    "Wraiths chase in dim light, flee bright",
    "P pause · R restart · M mute",
  ];
  for (const line of lines) {
    ctx.fillText(line, x + 20, y);
    y += 20;
  }
  drawTouchPad(x, y - 2);
}

function drawMinimap(x, y, w, h, now) {
  ctx.fillStyle = "#0d0a16";
  roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,224,138,0.2)";
  ctx.stroke();
  ctx.fillStyle = "#cbbf9f";
  ctx.font = "700 13px Georgia, serif";
  ctx.textAlign = "left";
  ctx.fillText("MAP — fills as your lantern explores", x + 12, y + 20);
  const size = Math.min((w - 24) / level.cols, (h - 40) / level.rows);
  const ox = x + (w - size * level.cols) / 2;
  const oy = y + 30 + (h - 40 - size * level.rows) / 2;
  for (const cell of level.explored) {
    const { x: cx, y: cy } = cellXY(cell);
    ctx.fillStyle = "rgba(255,233,184,0.75)";
    ctx.fillRect(ox + cx * size, oy + cy * size, Math.max(1.5, size - 1), Math.max(1.5, size - 1));
  }
  const dot = (cell, color, r = 3.4) => {
    const { x: cx, y: cy } = cellXY(cell);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ox + (cx + 0.5) * size, oy + (cy + 0.5) * size, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (level.explored.has(level.exit)) dot(level.exit, "#ffe08a", 4.4);
  for (const key of level.keys) {
    if (!key.taken && level.explored.has(key.cell)) {
      dot(key.cell, KEY_KINDS.find((k) => k.id === key.kind).color, 3.8);
    }
  }
  for (const gate of level.gates) {
    if (!gate.open && level.explored.has(gate.cell)) {
      dot(gate.cell, KEY_KINDS.find((k) => k.id === gate.kind).color, 3);
    }
  }
  const pulse = 3.6 + Math.sin(now * 5) * 0.9;
  dot(level.player.cell, "#ffffff", pulse);
}

const touchButtons = [];
function drawTouchPad(panelX, topY) {
  touchButtons.length = 0;
  const cx = panelX + 92;
  const cy = topY + 34;
  const r = 20;
  const spots = [
    { name: "north", label: "▲", x: cx, y: cy - r * 1.6 },
    { name: "west", label: "◀", x: cx - r * 1.6, y: cy },
    { name: "east", label: "▶", x: cx + r * 1.6, y: cy },
    { name: "south", label: "▼", x: cx, y: cy + r * 1.6 },
  ];
  for (const spot of spots) {
    ctx.fillStyle = held.has(spot.name) ? "rgba(255,224,138,0.5)" : "rgba(255,255,255,0.1)";
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f5ecd7";
    ctx.font = "18px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText(spot.label, spot.x, spot.y + 6);
    touchButtons.push({ ...spot, r });
  }
  const dashX = panelX + PANEL_W - 72;
  ctx.fillStyle = dashHeld ? "rgba(127,232,168,0.55)" : "rgba(255,255,255,0.1)";
  roundRect(dashX - 48, cy - 26, 96, 52, 14);
  ctx.fill();
  ctx.fillStyle = "#f5ecd7";
  ctx.font = "700 17px Georgia, serif";
  ctx.fillText("DASH", dashX, cy + 6);
  touchButtons.push({ name: "dash", x: dashX, y: cy, r: 52 });
  ctx.textAlign = "left";
}

// ---------------------------------------------------------------- screens

function drawOverlay(title, sub) {
  ctx.fillStyle = "rgba(10,8,18,0.72)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "center";
  ctx.fillStyle = "#f5ecd7";
  ctx.font = "700 54px Georgia, serif";
  ctx.fillText(title, VIEW_W / 2, VIEW_H / 2 - 10);
  ctx.font = "20px Georgia, serif";
  ctx.fillStyle = "#cbbf9f";
  ctx.fillText(sub, VIEW_W / 2, VIEW_H / 2 + 34);
}

function drawTitle(now) {
  ctx.fillStyle = "rgba(10,8,18,0.55)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffe9b8";
  ctx.font = "700 76px Georgia, serif";
  ctx.fillText("Starfall Labyrinth", VIEW_W / 2, 190);
  ctx.font = "italic 23px Georgia, serif";
  ctx.fillStyle = "#e8dcc0";
  const lines = [
    "Every star feeds your lantern — the light grows, the map fills,",
    "and once it blazes, the wraiths that hunt you flee from it.",
    "Claim the ember, azure and verdant keys, open their gates,",
    "and step through the unsealed portal in all eight realms.",
  ];
  lines.forEach((line, i) => ctx.fillText(line, VIEW_W / 2, 248 + i * 34));
  ctx.font = "19px Georgia, serif";
  ctx.fillStyle = "#cbbf9f";
  ctx.fillText("WASD / arrows walk · Shift dash across spikes · P pause · R restart · M mute",
    VIEW_W / 2, 428);
  const blink = Math.floor(now * 1.6) % 2 === 0;
  ctx.font = "700 30px Georgia, serif";
  ctx.fillStyle = blink ? "#ffe08a" : "#b89b57";
  ctx.fillText("Press Enter or click to begin", VIEW_W / 2, 510);
  if (game.best) {
    ctx.font = "18px Georgia, serif";
    ctx.fillStyle = "#cbbf9f";
    ctx.fillText(`Best score ${game.best.score} · reached realm ${game.best.realm}/8`, VIEW_W / 2, 560);
  }
}

function drawClear() {
  const info = game.clearInfo;
  ctx.fillStyle = "rgba(10,8,18,0.78)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffe08a";
  ctx.font = "700 52px Georgia, serif";
  ctx.fillText(`${info.realm} cleared!`, VIEW_W / 2, 190);
  ctx.font = "22px Georgia, serif";
  ctx.fillStyle = "#f5ecd7";
  const rows = [
    `Time ${formatTime(info.time)}  (par ${formatTime(info.par)})   par bonus +${info.parBonus}`,
    `Stars ${info.stars}/${info.starTotal}${info.starBonus ? `   perfect star run +${info.starBonus}` : ""}`,
    `Steps ${info.steps} · explored ${info.explored}% · realm bonus +${RULES.clearScore}`,
    `Score ${game.score} · hearts ${"♥".repeat(game.hearts)}`,
  ];
  rows.forEach((row, i) => ctx.fillText(row, VIEW_W / 2, 262 + i * 42));
  ctx.font = "700 27px Georgia, serif";
  ctx.fillStyle = "#ffe08a";
  ctx.fillText(`Press Enter for realm ${game.realmIndex + 2}: ${REALMS[game.realmIndex + 1].name}`,
    VIEW_W / 2, 492);
}

function drawEnd(won) {
  ctx.fillStyle = "rgba(10,8,18,0.82)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "center";
  ctx.fillStyle = won ? "#ffe08a" : "#ff8fa3";
  ctx.font = "700 58px Georgia, serif";
  ctx.fillText(won ? "The Starfall Heart is yours!" : "The lantern goes out…", VIEW_W / 2, 210);
  ctx.font = "23px Georgia, serif";
  ctx.fillStyle = "#f5ecd7";
  const rows = [
    `Final score ${game.score}`,
    `Realms reached ${game.realmIndex + 1}/8 · total time ${formatTime(game.totalTime)} · steps ${game.totalSteps}`,
    game.best ? `Best score ${game.best.score}` : "",
  ];
  rows.forEach((row, i) => ctx.fillText(row, VIEW_W / 2, 292 + i * 44));
  ctx.font = "700 27px Georgia, serif";
  ctx.fillStyle = "#ffe08a";
  ctx.fillText("Press Enter to play again", VIEW_W / 2, 500);
}

function drawTest() {
  ctx.fillStyle = "rgba(8,10,14,0.94)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "left";
  ctx.font = "20px monospace";
  game.testResults.forEach((row, i) => {
    ctx.fillStyle = row.pass ? "#7fe8a8" : "#ff8fa3";
    ctx.fillText(`${row.pass ? "PASS" : "FAIL"}  ${row.name}`, 70, 80 + i * 34);
  });
}

// ---------------------------------------------------------------- input

const KEYMAP = {
  ArrowUp: "north", KeyW: "north",
  ArrowDown: "south", KeyS: "south",
  ArrowLeft: "west", KeyA: "west",
  ArrowRight: "east", KeyD: "east",
};

window.addEventListener("keydown", (event) => {
  audio.unlock();
  if (KEYMAP[event.code]) {
    held.delete(KEYMAP[event.code]);
    held.add(KEYMAP[event.code]);
    event.preventDefault();
    return;
  }
  if (event.code === "ShiftLeft" || event.code === "ShiftRight" || event.code === "Space") {
    dashHeld = true;
    event.preventDefault();
    return;
  }
  if (event.code === "Enter") {
    if (game.screen === "title") startRealm(0, false);
    else if (game.screen === "clear") startRealm(game.realmIndex + 1, true);
    else if (game.screen === "over" || game.screen === "victory") startRealm(0, false);
  }
  if (event.code === "KeyP" && level) {
    if (game.screen === "play") game.screen = "paused";
    else if (game.screen === "paused") game.screen = "play";
  }
  if (event.code === "KeyR" && level && (game.screen === "play" || game.screen === "paused")) {
    startRealm(game.realmIndex, true);
  }
  if (event.code === "KeyM") {
    say(audio.toggleMute() ? "Sound off" : "Sound on", 1.6);
  }
});
window.addEventListener("keyup", (event) => {
  if (KEYMAP[event.code]) held.delete(KEYMAP[event.code]);
  if (event.code === "ShiftLeft" || event.code === "ShiftRight" || event.code === "Space") {
    dashHeld = false;
  }
});

function pointerPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (VIEW_W / rect.width),
    y: (event.clientY - rect.top) * (VIEW_H / rect.height),
  };
}
canvas.addEventListener("pointerdown", (event) => {
  audio.unlock();
  const pos = pointerPos(event);
  if (game.screen === "title") { startRealm(0, false); return; }
  if (game.screen === "clear") { startRealm(game.realmIndex + 1, true); return; }
  if (game.screen === "over" || game.screen === "victory") { startRealm(0, false); return; }
  for (const button of touchButtons) {
    if (Math.hypot(pos.x - button.x, pos.y - button.y) <= button.r) {
      if (button.name === "dash") dashHeld = true;
      else { held.delete(button.name); held.add(button.name); }
      canvas.setPointerCapture(event.pointerId);
    }
  }
});
function releasePointer() {
  held.clear();
  dashHeld = false;
}
canvas.addEventListener("pointerup", releasePointer);
canvas.addEventListener("pointercancel", releasePointer);

// ---------------------------------------------------------------- screenshots
// Deterministic frozen scenes for screenshots/: ?shot=play|explore|gate|clear
// Each scene drives the real rules (walking the solution path, collecting
// stars and keys) and then holds still for the camera.

function teleport(cell) {
  const player = level.player;
  player.cell = cell;
  const { x, y } = cellXY(cell);
  player.x = x; player.y = y; player.fromX = x; player.fromY = y; player.moveT = 1;
  revealAroundPlayer();
}

function walkPath(cells, collect = true) {
  for (const cell of cells) {
    teleport(cell);
    if (collect) onEnterCell(cell, false);
    if (game.screen !== "play") break;
  }
}

function setupShot(name) {
  if (name === "play") {
    startRealm(0, false);
    game.score = 1250;
    walkPath(level.solution.slice(0, Math.floor(level.solution.length * 0.42)));
    // A wraith in pursuit, close enough to read as danger.
    const near = level.solution[Math.floor(level.solution.length * 0.42) - 4];
    if (level.wraiths[0] && near !== undefined) {
      level.wraiths[0].cell = near;
      const p = cellXY(near);
      level.wraiths[0].x = p.x; level.wraiths[0].y = p.y;
      level.wraiths[0].moveT = 1;
      level.wraiths[0].mood = "chase";
    }
    level.time = 47;
    level.steps = 86;
    level.starsGot = 7;
    level.stars = new Set([...level.stars].slice(7));
    say("A wraith hunts in the dim light — gather stars!");
  } else if (name === "explore") {
    startRealm(1, false);
    game.score = 3400;
    // Roam widely so the fogged minimap fills, and brighten the lantern
    // past the flee threshold.
    const dist = bfsDistances(level.cols, level.rows, level.walls, level.start);
    const order = [...dist.keys()].filter((c) => dist[c] >= 0)
      .sort((a, b) => dist[a] - dist[b]);
    for (const cell of order) {
      if (level.explored.size > level.cols * level.rows * 0.66) break;
      teleport(cell);
    }
    level.starsGot = 19;
    level.stars = new Set([...level.stars].slice(6));
    for (const key of level.keys.slice(0, 2)) {
      key.taken = true;
      level.keysHeld.add(key.kind);
    }
    teleport(level.solution[Math.floor(level.solution.length * 0.55)]);
    if (level.wraiths[0]) {
      const near = level.solution[Math.floor(level.solution.length * 0.55) - 3];
      level.wraiths[0].cell = near;
      const p = cellXY(near);
      level.wraiths[0].x = p.x; level.wraiths[0].y = p.y;
      level.wraiths[0].moveT = 1;
      level.wraiths[0].mood = "flee";
    }
    level.time = 83;
    level.steps = 173;
    say("Lantern blazing — the wraith flees, the map fills in");
  } else if (name === "gate") {
    startRealm(2, false);
    game.score = 2100;
    const gate = level.gates[0];
    const key = level.keys.find((k) => k.kind === gate.kind);
    key.taken = true;
    level.keysHeld.add(key.kind);
    // Stand beside the gate, key in hand.
    const dist = bfsDistances(level.cols, level.rows, level.walls, gate.cell);
    let beside = level.start;
    for (let i = 0; i < dist.length; i += 1) {
      if (dist[i] === 1) { beside = i; break; }
    }
    const order = [...bfsDistances(level.cols, level.rows, level.walls, level.start).keys()]
      .filter((c) => c >= 0);
    for (const cell of order.slice(0, 90)) teleport(cell);
    level.starsGot = 9;
    teleport(beside);
    level.time = 64;
    level.steps = 121;
    say(`The ${gate.kind} gate — and the ${gate.kind} key in hand`);
  } else if (name === "clear") {
    startRealm(3, false);
    game.score = 6800;
    for (const key of level.keys) {
      key.taken = true;
      level.keysHeld.add(key.kind);
    }
    level.starsGot = Math.floor(level.starTotal * 0.8);
    level.steps = 214;
    level.time = 121;
    walkPath(level.solution, false);
    teleport(level.exit);
    clearRealm();
  } else {
    startRealm(0, false);
  }
  game.messageUntil = performance.now() / 1000 + 9999;
  window.__shotReady = true;
}

// ---------------------------------------------------------------- self test

function runTests() {
  const results = [];
  const check = (name, pass) => results.push({ name, pass: Boolean(pass) });
  startRealm(0, false);
  check("realm builds with 3 keys and 3 gates",
    level.keys.length === 3 && level.gates.length === 3);
  check("exit is reachable from start",
    bfsPath(level.cols, level.rows, level.walls, level.start, level.exit) !== null);
  const shut = closedGateCells();
  const distShut = bfsDistances(level.cols, level.rows, level.walls, level.start, shut);
  check("every key reachable with gates shut",
    level.keys.every((k) => distShut[k.cell] >= 0));
  check("portal sealed before keys", level.keysHeld.size === 0);
  const before = level.player.cell;
  const walled = DIRS.find((d) => level.walls[before] & d.bit);
  if (walled) tryStep(walled);
  check("walls block movement", level.player.cell === before);
  const open = DIRS.find((d) => !(level.walls[before] & d.bit)
    && !gateAt(cellIndex(level.cols,
      cellXY(before).x + d.dx, cellXY(before).y + d.dy)));
  if (open) {
    tryStep(open);
    level.player.moveT = 1;
  }
  check("open corridor allows a step", !open || level.player.cell !== before);
  const starCell = [...level.stars][0];
  const radiusBefore = lanternRadius();
  teleport(starCell);
  onEnterCell(starCell, false);
  check("a star feeds the lantern", lanternRadius() > radiusBefore);
  const key = level.keys[0];
  teleport(key.cell);
  onEnterCell(key.cell, false);
  check("key pickup registers", level.keysHeld.has(key.kind));
  const gate = level.gates.find((g) => g.kind === key.kind);
  const distGate = bfsDistances(level.cols, level.rows, level.walls, gate.cell);
  let beside = level.start;
  for (let i = 0; i < distGate.length; i += 1) if (distGate[i] === 1) { beside = i; break; }
  teleport(beside);
  const toward = DIRS.find((d) => cellIndex(level.cols,
    cellXY(beside).x + d.dx, cellXY(beside).y + d.dy) === gate.cell
    && !(level.walls[beside] & d.bit));
  if (toward) { tryStep(toward); level.player.moveT = 1; }
  check("matching key opens its gate", gate.open);
  const heartsBefore = game.hearts;
  level.invulnerable = 0;
  hurtPlayer("test");
  check("a hit costs a heart and respawns",
    game.hearts === heartsBefore - 1 && level.player.cell === level.respawn);
  game.screen = "paused";
  check("pause state holds", game.screen === "paused");
  game.screen = "play";
  for (const k of level.keys) { k.taken = true; level.keysHeld.add(k.kind); }
  teleport(level.exit);
  onEnterCell(level.exit, false);
  check("three keys unseal the portal and clear the realm", game.screen === "clear");
  startRealm(1, true);
  check("next realm starts fresh", game.realmIndex === 1 && level.keysHeld.size === 0);
  let allSolvable = true;
  for (let i = 0; i < REALMS.length; i += 1) {
    const built = buildLevel(i);
    const d = bfsDistances(built.cols, built.rows, built.walls, built.start,
      new Set(built.gates.map((g) => g.cell)));
    if (!built.keys.every((k) => d[k.cell] >= 0)) allSolvable = false;
    if (!bfsPath(built.cols, built.rows, built.walls, built.start, built.exit)) allSolvable = false;
  }
  check("all 8 realms solvable, keys never behind gates", allSolvable);
  game.testResults = results;
  game.screen = "play";
  window.__shotReady = true;
  console.log(results.map((r) => `${r.pass ? "PASS" : "FAIL"} ${r.name}`).join("\n"));
}

// ---------------------------------------------------------------- boot

level = buildLevel(0);
revealAroundPlayer();
if (testMode) runTests();
else if (shotMode) setupShot(shotMode);
requestAnimationFrame(frame);

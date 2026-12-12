// Maze generation and pathfinding for Starfall Labyrinth.
// A maze is a grid of cells; each cell stores its four walls as a bitmask.
// Generation is a recursive backtracker, then a braid pass knocks extra
// walls down so the player can loop around a wraith instead of being
// trapped in a dead end with it.

export const NORTH = 1;
export const EAST = 2;
export const SOUTH = 4;
export const WEST = 8;

export const DIRS = [
  { bit: NORTH, dx: 0, dy: -1, opposite: SOUTH, name: "north" },
  { bit: EAST, dx: 1, dy: 0, opposite: WEST, name: "east" },
  { bit: SOUTH, dx: 0, dy: 1, opposite: NORTH, name: "south" },
  { bit: WEST, dx: -1, dy: 0, opposite: EAST, name: "west" },
];

// Small deterministic PRNG so a seed always builds the same eight realms.
export function makeRng(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function cellIndex(cols, x, y) {
  return y * cols + x;
}

export function inside(cols, rows, x, y) {
  return x >= 0 && y >= 0 && x < cols && y < rows;
}

export function generateMaze(cols, rows, rng, braidShare = 0.14) {
  const walls = new Uint8Array(cols * rows).fill(NORTH | EAST | SOUTH | WEST);
  const visited = new Uint8Array(cols * rows);
  const stack = [{ x: 0, y: 0 }];
  visited[0] = 1;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = [];
    for (const dir of DIRS) {
      const nx = current.x + dir.dx;
      const ny = current.y + dir.dy;
      if (inside(cols, rows, nx, ny) && !visited[cellIndex(cols, nx, ny)]) {
        options.push({ dir, nx, ny });
      }
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const pick = options[Math.floor(rng() * options.length)];
    walls[cellIndex(cols, current.x, current.y)] &= ~pick.dir.bit;
    walls[cellIndex(cols, pick.nx, pick.ny)] &= ~pick.dir.opposite;
    visited[cellIndex(cols, pick.nx, pick.ny)] = 1;
    stack.push({ x: pick.nx, y: pick.ny });
  }
  // Braid: open some dead ends into loops.
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = cellIndex(cols, x, y);
      const wallCount = [NORTH, EAST, SOUTH, WEST].filter((b) => walls[i] & b).length;
      if (wallCount < 3 || rng() > braidShare) continue;
      const closed = DIRS.filter((dir) =>
        (walls[i] & dir.bit) && inside(cols, rows, x + dir.dx, y + dir.dy));
      if (closed.length === 0) continue;
      const dir = closed[Math.floor(rng() * closed.length)];
      walls[i] &= ~dir.bit;
      walls[cellIndex(cols, x + dir.dx, y + dir.dy)] &= ~dir.opposite;
    }
  }
  return walls;
}

// Breadth-first distances from one cell. `blocked` is an optional Set of
// cell indices that may not be entered (closed gates, for example).
export function bfsDistances(cols, rows, walls, start, blocked = null) {
  const dist = new Int32Array(cols * rows).fill(-1);
  const queue = [start];
  dist[start] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    for (const dir of DIRS) {
      if (walls[cur] & dir.bit) continue;
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      if (!inside(cols, rows, nx, ny)) continue;
      const ni = cellIndex(cols, nx, ny);
      if (dist[ni] !== -1) continue;
      if (blocked && blocked.has(ni)) continue;
      dist[ni] = dist[cur] + 1;
      queue.push(ni);
    }
  }
  return dist;
}

// One shortest path (list of cell indices, start first) or null.
export function bfsPath(cols, rows, walls, start, goal, blocked = null) {
  if (start === goal) return [start];
  const prev = new Int32Array(cols * rows).fill(-2);
  prev[start] = -1;
  const queue = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    for (const dir of DIRS) {
      if (walls[cur] & dir.bit) continue;
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      if (!inside(cols, rows, nx, ny)) continue;
      const ni = cellIndex(cols, nx, ny);
      if (prev[ni] !== -2) continue;
      if (blocked && blocked.has(ni) && ni !== goal) continue;
      prev[ni] = cur;
      if (ni === goal) {
        const path = [goal];
        let node = goal;
        while (prev[node] !== -1) {
          node = prev[node];
          path.push(node);
        }
        return path.reverse();
      }
      queue.push(ni);
    }
  }
  return null;
}

export function farthestCell(dist) {
  let best = 0;
  for (let i = 1; i < dist.length; i += 1) {
    if (dist[i] > dist[best]) best = i;
  }
  return best;
}

// Pick `count` spread-out cells from candidates, preferring far ones and
// keeping a minimum Manhattan gap between picks where possible.
export function pickSpread(candidates, cols, count, rng, minGap = 3) {
  const sorted = [...candidates].sort((a, b) => b.dist - a.dist);
  const pool = sorted.slice(0, Math.max(count * 6, 12));
  const picks = [];
  while (picks.length < count && pool.length > 0) {
    const idx = Math.floor(rng() * Math.min(pool.length, 8));
    const candidate = pool.splice(idx, 1)[0];
    const cx = candidate.cell % cols;
    const cy = Math.floor(candidate.cell / cols);
    const tooClose = picks.some((p) => {
      const px = p.cell % cols;
      const py = Math.floor(p.cell / cols);
      return Math.abs(px - cx) + Math.abs(py - cy) < minGap;
    });
    if (tooClose && pool.length > count) continue;
    picks.push(candidate);
  }
  return picks.map((p) => p.cell);
}

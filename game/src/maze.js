// The labyrinth itself: generation, distances, and pathfinding.
//
// A floor is a grid of cells. Each cell stores a wall bitmask (N=1, E=2,
// S=4, W=8). Generation is a recursive-backtracker carve (which yields a
// perfect maze: exactly one route between any two cells), then a "braiding"
// pass knocks through some dead-end walls so the keeper can loop around a
// wisp instead of being cornered with no escape. That one change is the
// difference between a puzzle you solve once and a place you can flee in.

import { shuffle } from './rng.js';

export const NORTH = 1;
export const EAST = 2;
export const SOUTH = 4;
export const WEST = 8;

export const DIRS = [
  { bit: NORTH, dx: 0, dy: -1, opposite: SOUTH, name: 'north' },
  { bit: EAST, dx: 1, dy: 0, opposite: WEST, name: 'east' },
  { bit: SOUTH, dx: 0, dy: 1, opposite: NORTH, name: 'south' },
  { bit: WEST, dx: -1, dy: 0, opposite: EAST, name: 'west' },
];

export function generateMaze(rng, cols, rows, braidChance = 0.38) {
  const cells = new Array(cols * rows);
  for (let i = 0; i < cells.length; i++) {
    cells[i] = { x: i % cols, y: Math.floor(i / cols), walls: 15, visited: false };
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? null : cells[y * cols + x]);

  // Recursive backtracker, written iteratively so big floors cannot blow
  // the call stack.
  const stack = [cells[0]];
  cells[0].visited = true;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = [];
    for (const dir of DIRS) {
      const next = at(current.x + dir.dx, current.y + dir.dy);
      if (next && !next.visited) options.push({ dir, next });
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const { dir, next } = options[Math.floor(rng() * options.length)];
    current.walls &= ~dir.bit;
    next.walls &= ~dir.opposite;
    next.visited = true;
    stack.push(next);
  }

  // Braiding: open a second mouth on some dead ends. Dead ends that keep
  // their single mouth become the good hiding places for gems and oil.
  for (const cell of cells) {
    const mouths = DIRS.filter((d) => !(cell.walls & d.bit)).length;
    if (mouths !== 1 || rng() > braidChance) continue;
    const closed = DIRS.filter((d) => {
      const n = at(cell.x + d.dx, cell.y + d.dy);
      return n && (cell.walls & d.bit);
    });
    if (closed.length === 0) continue;
    const dir = closed[Math.floor(rng() * closed.length)];
    const next = at(cell.x + dir.dx, cell.y + dir.dy);
    cell.walls &= ~dir.bit;
    next.walls &= ~dir.opposite;
  }

  return { cols, rows, cells, at };
}

export function openNeighbours(maze, cell) {
  const out = [];
  for (const dir of DIRS) {
    if (cell.walls & dir.bit) continue;
    const next = maze.at(cell.x + dir.dx, cell.y + dir.dy);
    if (next) out.push(next);
  }
  return out;
}

// Breadth-first distances from one cell to everywhere. Used to place the
// key and the stair far from the entrance, and to grade gem spots.
export function distancesFrom(maze, start) {
  const dist = new Map();
  const queue = [start];
  dist.set(start, 0);
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    for (const next of openNeighbours(maze, cell)) {
      if (!dist.has(next)) {
        dist.set(next, dist.get(cell) + 1);
        queue.push(next);
      }
    }
  }
  return dist;
}

// A* over cells, for click-to-walk and for wisps that have caught the
// keeper's scent. Returns the cell list excluding the start, or null.
export function findPath(maze, start, goal) {
  if (start === goal) return [];
  const open = [start];
  const cameFrom = new Map();
  const cost = new Map([[start, 0]]);
  const heuristic = (c) => Math.abs(c.x - goal.x) + Math.abs(c.y - goal.y);
  const seen = new Set([start]);

  while (open.length > 0) {
    let bestIndex = 0;
    let bestScore = Infinity;
    for (let i = 0; i < open.length; i++) {
      const score = cost.get(open[i]) + heuristic(open[i]);
      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    const current = open.splice(bestIndex, 1)[0];
    if (current === goal) {
      const path = [];
      let node = goal;
      while (node !== start) {
        path.unshift(node);
        node = cameFrom.get(node);
      }
      return path;
    }
    for (const next of openNeighbours(maze, current)) {
      const nextCost = cost.get(current) + 1;
      if (!seen.has(next) || nextCost < cost.get(next)) {
        seen.add(next);
        cameFrom.set(next, current);
        cost.set(next, nextCost);
        if (!open.includes(next)) open.push(next);
      }
    }
  }
  return null;
}

export function deadEnds(maze) {
  return maze.cells.filter(
    (cell) => DIRS.filter((d) => !(cell.walls & d.bit)).length === 1,
  );
}

// Pick `count` spread-out cells from a candidate list: shuffle, then greedily
// keep cells that are not neighbours of an already-kept one, relaxing the
// spacing only if the floor is too small to satisfy it.
export function spreadPicks(rng, candidates, count) {
  const pool = shuffle(rng, candidates);
  const picked = [];
  for (const spacing of [3, 2, 1, 0]) {
    for (const cell of pool) {
      if (picked.length >= count) break;
      if (picked.includes(cell)) continue;
      const tooClose = picked.some(
        (p) => Math.abs(p.x - cell.x) + Math.abs(p.y - cell.y) <= spacing,
      );
      if (!tooClose) picked.push(cell);
    }
    if (picked.length >= count) break;
  }
  return picked;
}

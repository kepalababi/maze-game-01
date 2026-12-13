// WICKDEEP — carry the light down.
//
// You are the lantern keeper of a drowned stone labyrinth. Five floors down
// is the old cistern gate; every floor hides one brass key and one locked
// stair. Find the key, unlock the stair, descend — before your oil dies and
// before the wisps that drift the corridors put your light out for good.
//
// The run is timed and counted (clock, steps, gems, floors), the map fills
// in as you explore, and the way out is always worth finding: a teal beacon
// over the stair, a compass in the side panel, and a key that hums louder
// the closer you get. Keyboard walks; the mouse pathfinds — click any
// corridor you have seen and the keeper picks a route there.

import { makeRng, rngInt, cellHash } from './rng.js';
import {
  NORTH, EAST, SOUTH, WEST, DIRS,
  generateMaze, distancesFrom, findPath, deadEnds, spreadPicks, openNeighbours,
} from './maze.js';
import { SoundBank } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280;
const H = 720;
const PLAY = { x: 24, y: 24, w: 880, h: 672 };
const PANEL_X = 928;

const FLOORS = [
  { cols: 15, rows: 11, wisps: 1, gems: 8, name: 'The Shallows' },
  { cols: 17, rows: 13, wisps: 2, gems: 10, name: 'Moss Gallery' },
  { cols: 19, rows: 13, wisps: 3, gems: 12, name: 'The Drowned Choir' },
  { cols: 21, rows: 15, wisps: 4, gems: 12, name: 'Cistern Roots' },
  { cols: 23, rows: 17, wisps: 5, gems: 14, name: 'The Wickdeep' },
];

const DIFFICULTIES = [
  { id: 'calm', label: 'CALM', blurb: 'Slow wisps, generous oil', wispSpeed: 0.78, oilDrain: 0.62, scoreMul: 0.8 },
  { id: 'standard', label: 'STANDARD', blurb: 'The descent as intended', wispSpeed: 1, oilDrain: 1, scoreMul: 1 },
  { id: 'deep', label: 'DEEP DARK', blurb: 'Fast wisps, thirsty lantern', wispSpeed: 1.22, oilDrain: 1.45, scoreMul: 1.5 },
];

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const baseSeed = Number(params.get('seed')) || rngInt(Math.random, 1000, 999999);

const sound = new SoundBank();
const keys = new Set();
let mouse = { x: 0, y: 0, down: false };

const game = {
  screen: 'title', // title | play | floorclear | victory | gameover
  difficulty: DIFFICULTIES[1],
  seed: baseSeed,
  floorIndex: 0,
  maze: null,
  cell: 48,
  originX: PLAY.x,
  originY: PLAY.y,
  explored: new Set(),
  player: null,
  wisps: [],
  pickups: [],
  keyCell: null,
  exitCell: null,
  hasKey: false,
  exitOpen: false,
  hearts: 3,
  oil: 100,
  time: 0,
  floorTime: 0,
  steps: 0,
  gemsTaken: 0,
  gemsTotal: 0,
  flares: 0,
  score: 0,
  paused: false,
  shake: 0,
  flareT: 0,
  hurtT: 0,
  message: '',
  messageT: 0,
  particles: [],
  floaters: [],
  path: [],
  pathTarget: null,
  dripT: 4,
  wispWarnT: 0,
  finalStats: null,
  titleMaze: null,
  startedAt: 0,
};

// ---------------------------------------------------------------- floors

function buildFloor(index) {
  const spec = FLOORS[index];
  const rng = makeRng(game.seed * 7919 + index * 104729 + 17);
  const maze = generateMaze(rng, spec.cols, spec.rows);
  game.maze = maze;
  game.cell = Math.floor(Math.min(PLAY.w / spec.cols, PLAY.h / spec.rows));
  game.originX = PLAY.x + Math.floor((PLAY.w - game.cell * spec.cols) / 2);
  game.originY = PLAY.y + Math.floor((PLAY.h - game.cell * spec.rows) / 2);
  game.explored = new Set();
  game.hasKey = false;
  game.exitOpen = false;
  game.floorTime = 0;
  game.path = [];
  game.pathTarget = null;
  game.particles = [];
  game.floaters = [];

  const start = maze.at(0, spec.rows - 1);
  const fromStart = distancesFrom(maze, start);
  const byDistance = [...maze.cells].sort((a, b) => fromStart.get(b) - fromStart.get(a));

  // The stair is the farthest reachable cell; the key is far from the
  // entrance but never in the stair's own neighbourhood, so a floor always
  // asks for two journeys, not one.
  game.exitCell = byDistance[0];
  const fromExit = distancesFrom(maze, game.exitCell);
  const keyCandidates = byDistance.filter(
    (c) => fromStart.get(c) > spec.cols && fromExit.get(c) >= 6,
  );
  game.keyCell = keyCandidates[Math.floor(rng() * Math.min(6, keyCandidates.length))];

  const reserved = new Set([start, game.exitCell, game.keyCell]);
  const ends = deadEnds(maze).filter((c) => !reserved.has(c) && fromStart.get(c) > 3);
  const open = maze.cells.filter((c) => !reserved.has(c) && fromStart.get(c) > 4);

  game.pickups = [];
  for (const cell of spreadPicks(rng, ends.length >= spec.gems ? ends : open, spec.gems)) {
    game.pickups.push({ kind: 'gem', cell, taken: false, phase: rng() * Math.PI * 2 });
    reserved.add(cell);
  }
  const flaskSpots = spreadPicks(rng, open.filter((c) => !reserved.has(c)), 3);
  for (const cell of flaskSpots) {
    game.pickups.push({ kind: 'oil', cell, taken: false, phase: rng() * Math.PI * 2 });
    reserved.add(cell);
  }
  if (index === 2 || index === 4) {
    const heartSpot = spreadPicks(rng, ends.filter((c) => !reserved.has(c)), 1)[0];
    if (heartSpot) game.pickups.push({ kind: 'heart', cell: heartSpot, taken: false, phase: 0 });
  }
  game.gemsTotal += spec.gems;

  game.player = {
    x: start.x + 0.5,
    y: start.y + 0.5,
    cell: start,
    facing: 1,
    walkPhase: 0,
    moving: false,
    hurrying: false,
  };

  // Wisps start deep in the floor, far from the entrance, each with its
  // own patrol temperament.
  const wispHomes = spreadPicks(
    rng,
    byDistance.filter((c) => fromStart.get(c) > spec.cols * 0.8 && c !== game.exitCell),
    spec.wisps,
  );
  game.wisps = wispHomes.map((cell, i) => ({
    x: cell.x + 0.5,
    y: cell.y + 0.5,
    cell,
    path: [],
    repathT: i * 0.37,
    stunT: 0,
    phase: rng() * Math.PI * 2,
    hue: 265 + rng() * 40,
    chasing: false,
  }));

  revealAround(game.player.x, game.player.y, 2.6);
}

function startRun(difficulty) {
  game.difficulty = difficulty;
  game.floorIndex = 0;
  game.hearts = 3;
  game.oil = 100;
  game.time = 0;
  game.steps = 0;
  game.gemsTaken = 0;
  game.gemsTotal = 0;
  game.flares = 0;
  game.score = 0;
  game.paused = false;
  game.finalStats = null;
  buildFloor(0);
  game.screen = 'play';
  say(`Floor 1 — ${FLOORS[0].name}. Find the brass key.`);
  sound.ensure();
  sound.startAmbience();
}

function say(text, seconds = 4.5) {
  game.message = text;
  game.messageT = seconds;
}

function revealAround(x, y, radius) {
  const { cols, rows } = game.maze;
  const r = Math.ceil(radius);
  for (let cy = Math.floor(y) - r; cy <= Math.floor(y) + r; cy++) {
    for (let cx = Math.floor(x) - r; cx <= Math.floor(x) + r; cx++) {
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y);
      if (d <= radius) game.explored.add(cy * cols + cx);
    }
  }
}

// ---------------------------------------------------------------- helpers

function cellCenter(cell) {
  return { x: cell.x + 0.5, y: cell.y + 0.5 };
}

function toPx(x, y) {
  return { x: game.originX + x * game.cell, y: game.originY + y * game.cell };
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function compassTo(target) {
  const p = game.player;
  const dx = target.x + 0.5 - p.x;
  const dy = target.y + 0.5 - p.y;
  const dist = Math.round(Math.hypot(dx, dy));
  const angle = Math.atan2(dy, dx);
  const names = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  const idx = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return { dist, angle, name: names[idx] };
}

function burst(x, y, color, count = 16, speed = 2.4) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = (0.4 + Math.random() * 0.6) * speed;
    game.particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 0.6,
      life: 0.7 + Math.random() * 0.6,
      age: 0,
      color,
      size: 2 + Math.random() * 3,
    });
  }
}

function floater(x, y, text, color = '#ffd98a') {
  game.floaters.push({ x, y, text, color, age: 0, life: 1.5 });
}

// ---------------------------------------------------------------- update

function tryMove(entity, dx, dy, radius) {
  // Circle vs wall segments: attempt each axis separately so the keeper
  // slides along stone instead of sticking to it.
  const maze = game.maze;
  const blocked = (x, y) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const cell = maze.at(cx, cy);
    if (!cell) return true;
    const lx = x - cx;
    const ly = y - cy;
    if (lx < radius && (cell.walls & WEST)) return true;
    if (lx > 1 - radius && (cell.walls & EAST)) return true;
    if (ly < radius && (cell.walls & NORTH)) return true;
    if (ly > 1 - radius && (cell.walls & SOUTH)) return true;
    // Corner posts: keep the circle out of wall corners diagonally.
    for (const [ox, oy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const cornerX = cx + (ox < 0 ? 0 : 1);
      const cornerY = cy + (oy < 0 ? 0 : 1);
      const nearX = ox < 0 ? lx < radius : lx > 1 - radius;
      const nearY = oy < 0 ? ly < radius : ly > 1 - radius;
      if (nearX && nearY) {
        const sideA = maze.at(cx + ox, cy);
        const sideB = maze.at(cx, cy + oy);
        const wallA = ox < 0 ? (cell.walls & WEST) : (cell.walls & EAST);
        const wallB = oy < 0 ? (cell.walls & NORTH) : (cell.walls & SOUTH);
        if ((wallA || wallB) && Math.hypot(x - cornerX, y - cornerY) < radius) return true;
        if (!sideA || !sideB) return true;
      }
    }
    return false;
  };
  if (!blocked(entity.x + dx, entity.y)) entity.x += dx;
  if (!blocked(entity.x, entity.y + dy)) entity.y += dy;
}

function updatePlayer(dt) {
  const p = game.player;
  let ix = 0;
  let iy = 0;
  if (keys.has('arrowleft') || keys.has('a')) ix -= 1;
  if (keys.has('arrowright') || keys.has('d')) ix += 1;
  if (keys.has('arrowup') || keys.has('w')) iy -= 1;
  if (keys.has('arrowdown') || keys.has('s')) iy += 1;

  if (ix !== 0 || iy !== 0) {
    game.path = [];
    game.pathTarget = null;
  } else if (game.path.length > 0) {
    const target = cellCenter(game.path[0]);
    const dx = target.x - p.x;
    const dy = target.y - p.y;
    if (Math.hypot(dx, dy) < 0.08) {
      game.path.shift();
      if (game.path.length === 0) game.pathTarget = null;
    } else {
      ix = dx;
      iy = dy;
    }
  }

  const len = Math.hypot(ix, iy);
  p.moving = len > 0.01;
  p.hurrying = p.moving && (keys.has('shift'));
  if (p.moving) {
    const speed = p.hurrying ? 4.9 : 3.45;
    const vx = (ix / len) * speed * dt;
    const vy = (iy / len) * speed * dt;
    tryMove(p, vx, vy, 0.21);
    if (Math.abs(ix) > 0.1) p.facing = ix > 0 ? 1 : -1;
    p.walkPhase += dt * (p.hurrying ? 13 : 9.5);
    if (Math.floor(p.walkPhase / Math.PI) !== Math.floor((p.walkPhase - dt * 9.5) / Math.PI)) {
      sound.step(p.hurrying);
    }
  }

  const cell = game.maze.at(Math.floor(p.x), Math.floor(p.y));
  if (cell && cell !== p.cell) {
    p.cell = cell;
    game.steps += 1;
    revealAround(p.x, p.y, 2.6);
  }
}

function updateWisps(dt) {
  const p = game.player;
  for (const wisp of game.wisps) {
    wisp.phase += dt * 2.2;
    if (wisp.stunT > 0) {
      wisp.stunT -= dt;
      continue;
    }
    const distToPlayer = Math.hypot(wisp.x - p.x, wisp.y - p.y);
    wisp.chasing = distToPlayer < 4.2;
    wisp.repathT -= dt;
    if (wisp.repathT <= 0 || wisp.path.length === 0) {
      wisp.repathT = wisp.chasing ? 0.45 : 1.4;
      const from = game.maze.at(Math.floor(wisp.x), Math.floor(wisp.y));
      let goal;
      if (wisp.chasing) {
        goal = p.cell;
      } else {
        // Patrol: drift toward a random corridor a few cells away.
        const options = game.maze.cells.filter((c) => {
          const d = Math.abs(c.x - from.x) + Math.abs(c.y - from.y);
          return d >= 3 && d <= 7;
        });
        goal = options[Math.floor(Math.random() * options.length)] || from;
      }
      wisp.path = findPath(game.maze, from, goal) || [];
    }
    if (wisp.path.length > 0) {
      const target = cellCenter(wisp.path[0]);
      const dx = target.x - wisp.x;
      const dy = target.y - wisp.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.09) {
        wisp.path.shift();
      } else {
        const speed = (wisp.chasing ? 2.55 : 1.65) * game.difficulty.wispSpeed;
        wisp.x += (dx / d) * speed * dt;
        wisp.y += (dy / d) * speed * dt;
      }
    }
    if (distToPlayer < 0.52 && game.hurtT <= 0) {
      game.hearts -= 1;
      game.hurtT = 1.4;
      game.shake = 9;
      sound.hurt();
      burst(p.x, p.y, '#b7a6ff', 22, 3);
      floater(p.x, p.y - 0.6, 'THE WISP BITES!', '#c9b8ff');
      // The wisp recoils to a far corridor after a bite, so one mistake
      // costs a heart, not the whole run.
      const far = game.maze.cells.filter(
        (c) => Math.abs(c.x - p.cell.x) + Math.abs(c.y - p.cell.y) > 8,
      );
      const home = far[Math.floor(Math.random() * far.length)];
      if (home) {
        wisp.x = home.x + 0.5;
        wisp.y = home.y + 0.5;
        wisp.path = [];
        wisp.stunT = 1.2;
      }
      if (game.hearts <= 0) endRun(false, 'The wisps put your light out.');
    }
  }
  const nearest = Math.min(...game.wisps.map((w) => Math.hypot(w.x - p.x, w.y - p.y)), 99);
  game.wispWarnT -= dt;
  if (nearest < 2.6 && game.wispWarnT <= 0) {
    game.wispWarnT = 1.1;
    sound.wispNear();
  }
}

function updatePickups() {
  const p = game.player;
  for (const pickup of game.pickups) {
    if (pickup.taken) continue;
    const c = cellCenter(pickup.cell);
    if (Math.hypot(p.x - c.x, p.y - c.y) > 0.46) continue;
    pickup.taken = true;
    if (pickup.kind === 'gem') {
      game.gemsTaken += 1;
      game.score += Math.round(100 * game.difficulty.scoreMul);
      sound.gem(game.gemsTaken % 9);
      burst(c.x, c.y, '#7fe7d2', 14, 2);
      floater(c.x, c.y - 0.5, '+100', '#7fe7d2');
    } else if (pickup.kind === 'oil') {
      game.oil = Math.min(100, game.oil + 32);
      sound.oil();
      burst(c.x, c.y, '#ffb048', 14, 2);
      floater(c.x, c.y - 0.5, '+OIL', '#ffb048');
    } else if (pickup.kind === 'heart') {
      game.hearts = Math.min(5, game.hearts + 1);
      sound.key();
      burst(c.x, c.y, '#ff8fa3', 18, 2.2);
      floater(c.x, c.y - 0.5, '+HEART', '#ff8fa3');
    }
  }

  const keyC = cellCenter(game.keyCell);
  if (!game.hasKey && Math.hypot(p.x - keyC.x, p.y - keyC.y) < 0.5) {
    game.hasKey = true;
    game.score += Math.round(250 * game.difficulty.scoreMul);
    sound.key();
    burst(keyC.x, keyC.y, '#ffd98a', 26, 2.8);
    floater(keyC.x, keyC.y - 0.6, 'BRASS KEY!', '#ffd98a');
    say('Key in hand. The stair beacon burns teal — follow the compass.');
  }

  const exitC = cellCenter(game.exitCell);
  if (Math.hypot(p.x - exitC.x, p.y - exitC.y) < 0.5) {
    if (game.hasKey && !game.exitOpen) {
      game.exitOpen = true;
      sound.unlock();
      burst(exitC.x, exitC.y, '#7fe7d2', 34, 3.2);
      say('The gate grinds open. Down you go…');
    } else if (game.exitOpen) {
      descend();
    } else if (game.messageT <= 0) {
      say('Locked. A brass keyhole, empty. The key hums somewhere in the dark.');
      game.messageT = 3;
    }
  }
}

function descend() {
  const floorBonus = Math.round(
    (500 + Math.max(0, 240 - game.floorTime) * 2) * game.difficulty.scoreMul,
  );
  game.score += floorBonus;
  sound.descend();
  if (game.floorIndex >= FLOORS.length - 1) {
    endRun(true, 'You reached the cistern gate. The light holds.');
    return;
  }
  game.floorIndex += 1;
  game.oil = Math.min(100, game.oil + 42);
  buildFloor(game.floorIndex);
  say(`Floor ${game.floorIndex + 1} — ${FLOORS[game.floorIndex].name}. +${floorBonus} for the descent.`);
}

function endRun(won, reason) {
  if (won) {
    game.score += Math.round(
      (game.hearts * 300 + game.oil * 4) * game.difficulty.scoreMul,
    );
    sound.fanfare();
  } else {
    sound.gameOver();
  }
  const gemRatio = game.gemsTotal ? game.gemsTaken / game.gemsTotal : 0;
  let rank = 'C';
  if (won && game.time < 480 && gemRatio > 0.55) rank = 'S';
  else if (won && game.time < 660) rank = 'A';
  else if (won) rank = 'B';
  game.finalStats = {
    won,
    reason,
    rank,
    time: game.time,
    steps: game.steps,
    gemsTaken: game.gemsTaken,
    gemsTotal: game.gemsTotal,
    floorsCleared: won ? FLOORS.length : game.floorIndex,
    flares: game.flares,
    score: game.score,
    difficulty: game.difficulty.label,
    seed: game.seed,
  };
  game.screen = won ? 'victory' : 'gameover';
}

function flare() {
  if (game.screen !== 'play' || game.paused) return;
  if (game.oil < 12) {
    say('Too little oil to flare. Find a flask.');
    return;
  }
  game.oil -= 12;
  game.flares += 1;
  game.flareT = 0.55;
  sound.flare();
  revealAround(game.player.x, game.player.y, 4.2);
  for (const wisp of game.wisps) {
    const d = Math.hypot(wisp.x - game.player.x, wisp.y - game.player.y);
    if (d < 3.4) {
      wisp.stunT = Math.max(wisp.stunT, 2.6);
      wisp.path = [];
      burst(wisp.x, wisp.y, '#d8ccff', 18, 2.6);
    }
  }
}

function update(dt) {
  if (game.messageT > 0) game.messageT -= dt;
  game.shake = Math.max(0, game.shake - dt * 26);
  game.flareT = Math.max(0, game.flareT - dt);
  game.hurtT = Math.max(0, game.hurtT - dt);
  for (const particle of game.particles) {
    particle.age += dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vy += 2.2 * dt;
    particle.vx *= 0.92;
  }
  game.particles = game.particles.filter((p) => p.age < p.life);
  for (const f of game.floaters) {
    f.age += dt;
    f.y -= dt * 0.55;
  }
  game.floaters = game.floaters.filter((f) => f.age < f.life);

  if (game.screen !== 'play' || game.paused) return;
  game.time += dt;
  game.floorTime += dt;
  const drain = (100 / 210) * game.difficulty.oilDrain * (game.player.hurrying ? 1.55 : 1);
  game.oil -= drain * dt;
  if (game.oil <= 0) {
    game.oil = 0;
    endRun(false, 'The lantern drank its last oil. Darkness keeps the rest.');
    return;
  }
  updatePlayer(dt);
  updateWisps(dt);
  updatePickups();

  game.dripT -= dt;
  if (game.dripT <= 0) {
    game.dripT = 2.5 + Math.random() * 5;
    sound.drip();
  }
}

// ---------------------------------------------------------------- drawing

function drawMazeBackdrop(maze, cell, ox, oy, brightness) {
  // Floor tiles with per-cell stone variation, moss, and puddles.
  for (const c of maze.cells) {
    const x = ox + c.x * cell;
    const y = oy + c.y * cell;
    const shade = cellHash(c.x, c.y, game.floorIndex + 3);
    const base = 40 + shade * 20;
    ctx.fillStyle = `rgb(${base * 0.92 * brightness | 0},${base * 1.02 * brightness | 0},${base * 1.28 * brightness | 0})`;
    ctx.fillRect(x, y, cell, cell);
    ctx.strokeStyle = `rgba(8,10,16,${0.55 * brightness})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    if (cellHash(c.x, c.y, 41) > 0.82) {
      ctx.fillStyle = `rgba(74,122,84,${0.35 * brightness})`;
      ctx.beginPath();
      ctx.ellipse(
        x + cell * (0.25 + shade * 0.5), y + cell * 0.72,
        cell * 0.2, cell * 0.1, shade, 0, Math.PI * 2,
      );
      ctx.fill();
    }
    if (cellHash(c.x, c.y, 97) > 0.88) {
      ctx.fillStyle = `rgba(96,150,190,${0.28 * brightness})`;
      ctx.beginPath();
      ctx.ellipse(x + cell * 0.5, y + cell * 0.62, cell * 0.3, cell * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(210,235,255,${0.35 * brightness})`;
      ctx.fillRect(x + cell * 0.34, y + cell * 0.58, cell * 0.3, 2);
    }
  }
  // Walls as raised stone blocks: dark body, lit top edge, drop shadow.
  const wall = Math.max(5, cell * 0.17);
  for (const c of maze.cells) {
    const x = ox + c.x * cell;
    const y = oy + c.y * cell;
    const drawBar = (bx, by, bw, bh) => {
      ctx.fillStyle = `rgba(4,5,9,${0.65 * brightness})`;
      ctx.fillRect(bx + 2, by + 3, bw, bh);
      const grad = ctx.createLinearGradient(bx, by, bx, by + bh);
      grad.addColorStop(0, `rgb(${128 * brightness | 0},${136 * brightness | 0},${164 * brightness | 0})`);
      grad.addColorStop(0.35, `rgb(${82 * brightness | 0},${88 * brightness | 0},${112 * brightness | 0})`);
      grad.addColorStop(1, `rgb(${44 * brightness | 0},${48 * brightness | 0},${66 * brightness | 0})`);
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = `rgba(196,208,235,${0.5 * brightness})`;
      ctx.fillRect(bx, by, bw, 2);
    };
    if (c.walls & NORTH) drawBar(x - wall / 2, y - wall / 2, cell + wall, wall);
    if (c.walls & WEST) drawBar(x - wall / 2, y - wall / 2, wall, cell + wall);
    if (c.y === maze.rows - 1 && (c.walls & SOUTH)) drawBar(x - wall / 2, y + cell - wall / 2, cell + wall, wall);
    if (c.x === maze.cols - 1 && (c.walls & EAST)) drawBar(x + cell - wall / 2, y - wall / 2, wall, cell + wall);
  }
}

function drawPickup(pickup, now) {
  const c = cellCenter(pickup.cell);
  const { x, y } = toPx(c.x, c.y);
  const bob = Math.sin(now * 2.4 + pickup.phase) * 3;
  const s = game.cell;
  ctx.save();
  ctx.translate(x, y + bob);
  if (pickup.kind === 'gem') {
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, s * 0.55);
    glow.addColorStop(0, 'rgba(127,231,210,0.5)');
    glow.addColorStop(1, 'rgba(127,231,210,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-s * 0.55, -s * 0.55, s * 1.1, s * 1.1);
    ctx.fillStyle = '#7fe7d2';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.24);
    ctx.lineTo(s * 0.17, -s * 0.05);
    ctx.lineTo(0, s * 0.27);
    ctx.lineTo(-s * 0.17, -s * 0.05);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.24);
    ctx.lineTo(s * 0.09, -s * 0.05);
    ctx.lineTo(-s * 0.09, -s * 0.05);
    ctx.closePath();
    ctx.fill();
  } else if (pickup.kind === 'oil') {
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, s * 0.5);
    glow.addColorStop(0, 'rgba(255,176,72,0.45)');
    glow.addColorStop(1, 'rgba(255,176,72,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
    ctx.fillStyle = '#8a5a24';
    ctx.fillRect(-s * 0.13, -s * 0.05, s * 0.26, s * 0.32);
    ctx.fillStyle = '#ffb048';
    ctx.fillRect(-s * 0.13, s * 0.08, s * 0.26, s * 0.19);
    ctx.fillStyle = '#5d3c16';
    ctx.fillRect(-s * 0.06, -s * 0.2, s * 0.12, s * 0.16);
    ctx.fillStyle = '#e8dcc0';
    ctx.fillRect(-s * 0.07, -s * 0.26, s * 0.14, s * 0.07);
  } else {
    ctx.fillStyle = '#ff8fa3';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.26);
    ctx.bezierCurveTo(-s * 0.34, s * 0.02, -s * 0.2, -s * 0.28, 0, -s * 0.1);
    ctx.bezierCurveTo(s * 0.2, -s * 0.28, s * 0.34, s * 0.02, 0, s * 0.26);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(-s * 0.1, -s * 0.08, s * 0.06, s * 0.04, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawKeyAndExit(now) {
  const s = game.cell;
  if (!game.hasKey) {
    const c = cellCenter(game.keyCell);
    const { x, y } = toPx(c.x, c.y);
    const bob = Math.sin(now * 2) * 3;
    const glow = ctx.createRadialGradient(x, y, 2, x, y, s * 0.95);
    glow.addColorStop(0, 'rgba(255,217,138,0.65)');
    glow.addColorStop(1, 'rgba(255,217,138,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - s, y - s, s * 2, s * 2);
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.rotate(-0.5);
    ctx.strokeStyle = '#ffd98a';
    ctx.lineWidth = Math.max(3, s * 0.09);
    ctx.beginPath();
    ctx.arc(-s * 0.16, 0, s * 0.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-s * 0.03, 0);
    ctx.lineTo(s * 0.3, 0);
    ctx.moveTo(s * 0.18, 0);
    ctx.lineTo(s * 0.18, s * 0.14);
    ctx.moveTo(s * 0.3, 0);
    ctx.lineTo(s * 0.3, s * 0.18);
    ctx.stroke();
    ctx.restore();
  }

  const c = cellCenter(game.exitCell);
  const { x, y } = toPx(c.x, c.y);
  // Beacon pillar: the way out advertises itself, even through the dark.
  const pulse = 0.55 + Math.sin(now * 2.6) * 0.18;
  const beam = ctx.createLinearGradient(x, y - s * 2.6, x, y);
  beam.addColorStop(0, 'rgba(127,231,210,0)');
  beam.addColorStop(1, `rgba(127,231,210,${game.exitOpen ? pulse : pulse * 0.45})`);
  ctx.fillStyle = beam;
  ctx.fillRect(x - s * 0.3, y - s * 2.6, s * 0.6, s * 2.6);
  // Stone stair descending.
  for (let i = 0; i < 4; i++) {
    const w = s * (0.86 - i * 0.16);
    const shade = 88 - i * 16;
    ctx.fillStyle = `rgb(${shade * 0.8 | 0},${shade | 0},${shade * 1.15 | 0})`;
    ctx.fillRect(x - w / 2, y - s * 0.34 + i * s * 0.19, w, s * 0.17);
    ctx.fillStyle = 'rgba(127,231,210,0.35)';
    ctx.fillRect(x - w / 2, y - s * 0.34 + i * s * 0.19, w, 2);
  }
  ctx.fillStyle = game.exitOpen ? '#a9fff0' : '#7fe7d2';
  ctx.font = `bold ${Math.max(11, s * 0.3)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText(game.exitOpen ? '▼ OPEN' : '▼ STAIR', x, y - s * 0.52);
  if (!game.exitOpen) {
    // Iron gate bars across the stair mouth.
    ctx.strokeStyle = 'rgba(20,22,30,0.92)';
    ctx.lineWidth = Math.max(3, s * 0.08);
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(x + i * s * 0.17, y - s * 0.42);
      ctx.lineTo(x + i * s * 0.17, y + s * 0.42);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x - s * 0.44, y);
    ctx.lineTo(x + s * 0.44, y);
    ctx.stroke();
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath();
    ctx.arc(x, y, s * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3a2c10';
    ctx.beginPath();
    ctx.arc(x, y - s * 0.02, s * 0.045, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x - s * 0.02, y, s * 0.04, s * 0.07);
  }
}

function drawKeeper(now) {
  const p = game.player;
  const { x, y } = toPx(p.x, p.y);
  const s = game.cell;
  const bob = p.moving ? Math.abs(Math.sin(p.walkPhase)) * s * 0.06 : Math.sin(now * 2) * 1.2;
  const blink = game.hurtT > 0 && Math.floor(now * 14) % 2 === 0;
  ctx.save();
  ctx.translate(x, y - bob);
  if (blink) ctx.globalAlpha = 0.45;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.34 + bob, s * 0.26, s * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak.
  const sway = p.moving ? Math.sin(p.walkPhase) * s * 0.05 : 0;
  ctx.fillStyle = '#2e4a5e';
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.34);
  ctx.quadraticCurveTo(s * 0.3, -s * 0.1, s * 0.26 + sway, s * 0.36);
  ctx.quadraticCurveTo(0, s * 0.26, -s * 0.26 + sway, s * 0.36);
  ctx.quadraticCurveTo(-s * 0.3, -s * 0.1, 0, -s * 0.34);
  ctx.fill();
  ctx.fillStyle = '#3d637c';
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.34);
  ctx.quadraticCurveTo(s * 0.2, -s * 0.12, s * 0.17, s * 0.3);
  ctx.quadraticCurveTo(0, s * 0.22, -s * 0.17, s * 0.3);
  ctx.quadraticCurveTo(-s * 0.2, -s * 0.12, 0, -s * 0.34);
  ctx.fill();
  // Hood and face in lantern light.
  ctx.fillStyle = '#24404f';
  ctx.beginPath();
  ctx.arc(0, -s * 0.3, s * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2c894';
  ctx.beginPath();
  ctx.arc(p.facing * s * 0.04, -s * 0.28, s * 0.125, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a1c10';
  ctx.beginPath();
  ctx.arc(p.facing * s * 0.09, -s * 0.3, s * 0.028, 0, Math.PI * 2);
  ctx.fill();
  // Scarf.
  ctx.fillStyle = '#c65b39';
  ctx.fillRect(-s * 0.15, -s * 0.16, s * 0.3, s * 0.09);
  // Arm + swinging lantern.
  const swing = p.moving ? Math.sin(p.walkPhase) * 0.35 : Math.sin(now * 1.7) * 0.12;
  const lx = p.facing * s * 0.34 + Math.sin(swing) * s * 0.1;
  const ly = s * 0.08 + Math.cos(swing) * s * 0.05;
  ctx.strokeStyle = '#2e4a5e';
  ctx.lineWidth = s * 0.11;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(p.facing * s * 0.14, -s * 0.05);
  ctx.lineTo(lx, ly - s * 0.14);
  ctx.stroke();
  const flicker = 0.85 + Math.sin(now * 11) * 0.08 + Math.sin(now * 23.7) * 0.05;
  const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, s * 0.85 * flicker);
  glow.addColorStop(0, 'rgba(255,205,110,0.95)');
  glow.addColorStop(0.35, 'rgba(255,166,66,0.4)');
  glow.addColorStop(1, 'rgba(255,140,40,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(lx - s, ly - s, s * 2, s * 2);
  ctx.fillStyle = '#3a2c18';
  ctx.fillRect(lx - s * 0.09, ly - s * 0.15, s * 0.18, s * 0.05);
  ctx.fillRect(lx - s * 0.09, ly + s * 0.12, s * 0.18, s * 0.05);
  ctx.fillStyle = '#ffd98a';
  ctx.fillRect(lx - s * 0.065, ly - s * 0.1, s * 0.13, s * 0.22);
  ctx.fillStyle = '#fff3d0';
  ctx.beginPath();
  ctx.ellipse(lx, ly, s * 0.035, s * 0.07 * flicker, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawWisp(wisp, now) {
  const { x, y } = toPx(wisp.x, wisp.y);
  const s = game.cell;
  const hover = Math.sin(wisp.phase) * s * 0.07;
  ctx.save();
  ctx.translate(x, y + hover);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, s * 0.8);
  glow.addColorStop(0, `hsla(${wisp.hue}, 90%, 82%, 0.85)`);
  glow.addColorStop(0.4, `hsla(${wisp.hue}, 85%, 62%, 0.35)`);
  glow.addColorStop(1, `hsla(${wisp.hue}, 85%, 55%, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(-s * 0.8, -s * 0.8, s * 1.6, s * 1.6);
  // Tattered body.
  ctx.fillStyle = `hsla(${wisp.hue}, 70%, 78%, 0.92)`;
  ctx.beginPath();
  ctx.arc(0, -s * 0.08, s * 0.21, Math.PI, 0);
  for (let i = 0; i <= 4; i++) {
    const tx = s * 0.21 - i * s * 0.105;
    const ty = s * (0.16 + Math.sin(wisp.phase * 2 + i * 1.7) * 0.09);
    ctx.lineTo(tx, ty);
    if (i < 4) ctx.lineTo(tx - s * 0.05, s * 0.02);
  }
  ctx.closePath();
  ctx.fill();
  // Eyes: slits when hunting, spirals when stunned.
  ctx.fillStyle = '#1c1430';
  if (wisp.stunT > 0) {
    ctx.font = `bold ${s * 0.22}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.fillText('@ @', 0, -s * 0.02);
  } else {
    const look = wisp.chasing ? 0.05 : 0.02;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * s * 0.09, -s * 0.1, s * 0.035, s * (wisp.chasing ? 0.09 : 0.06), side * look * 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(0, s * 0.03, s * 0.045, s * (wisp.chasing ? 0.08 : 0.04), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawDarkness(now) {
  // One offscreen pass: black everywhere, punched open by the lantern,
  // with explored cells left dim so the map you have earned stays readable.
  const p = game.player;
  const { x, y } = toPx(p.x, p.y);
  const flicker = 1 + Math.sin(now * 9.3) * 0.02 + Math.sin(now * 27.1) * 0.012;
  const oilFactor = 0.55 + (game.oil / 100) * 0.45;
  const radius = game.cell * 4.5 * flicker * oilFactor + (game.flareT > 0 ? game.cell * 2.4 * game.flareT : 0);

  ctx.save();
  ctx.beginPath();
  ctx.rect(PLAY.x, PLAY.y, PLAY.w, PLAY.h);
  ctx.clip();
  // Explored-but-unlit dimming is baked by drawing darkness, then lifting
  // explored cells with a soft light wash below the lantern gradient.
  const dark = ctx.createRadialGradient(x, y, radius * 0.25, x, y, radius);
  dark.addColorStop(0, 'rgba(3,4,9,0)');
  dark.addColorStop(0.62, 'rgba(3,4,9,0.10)');
  dark.addColorStop(0.88, 'rgba(3,4,9,0.58)');
  dark.addColorStop(1, 'rgba(2,3,7,0.90)');
  ctx.fillStyle = dark;
  ctx.fillRect(PLAY.x, PLAY.y, PLAY.w, PLAY.h);

  // Memory light: explored corridors glow faintly through the dark, which
  // is exactly the "map fills as you go" promise, drawn on the world itself.
  ctx.globalCompositeOperation = 'lighter';
  for (const index of game.explored) {
    const cx = index % game.maze.cols;
    const cy = Math.floor(index / game.maze.cols);
    const px = game.originX + cx * game.cell;
    const py = game.originY + cy * game.cell;
    const d = Math.hypot(px + game.cell / 2 - x, py + game.cell / 2 - y);
    if (d < radius * 0.92) continue;
    const memory = ctx.createRadialGradient(
      px + game.cell / 2, py + game.cell / 2, 1,
      px + game.cell / 2, py + game.cell / 2, game.cell * 0.78,
    );
    memory.addColorStop(0, 'rgba(96,116,158,0.30)');
    memory.addColorStop(1, 'rgba(96,116,158,0)');
    ctx.fillStyle = memory;
    ctx.fillRect(px - game.cell * 0.3, py - game.cell * 0.3, game.cell * 1.6, game.cell * 1.6);
  }
  // Warm lantern wash.
  const warm = ctx.createRadialGradient(x, y, 4, x, y, radius * 0.95);
  warm.addColorStop(0, 'rgba(255,180,80,0.20)');
  warm.addColorStop(0.6, 'rgba(255,150,60,0.07)');
  warm.addColorStop(1, 'rgba(255,140,50,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(PLAY.x, PLAY.y, PLAY.w, PLAY.h);
  if (game.flareT > 0) {
    ctx.strokeStyle = `rgba(255,220,150,${game.flareT * 1.4})`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(x, y, game.cell * (3.4 - game.flareT * 3.4) + 12, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPanel(now) {
  const x = PANEL_X;
  const w = W - PANEL_X - 24;
  ctx.save();
  ctx.fillStyle = 'rgba(13,17,28,0.92)';
  ctx.strokeStyle = '#3a3f52';
  ctx.lineWidth = 1;
  roundRect(x, PLAY.y, w, PLAY.h, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd98a';
  ctx.font = 'bold 25px Georgia, serif';
  ctx.fillText('WICKDEEP', x + 20, PLAY.y + 40);
  ctx.fillStyle = '#9aa5bd';
  ctx.font = '14px Georgia, serif';
  ctx.fillText(`Floor ${game.floorIndex + 1} of ${FLOORS.length} — ${FLOORS[game.floorIndex].name}`, x + 20, PLAY.y + 64);

  // Minimap: only explored cells, filling in as the keeper walks.
  const mapY = PLAY.y + 82;
  const mapH = 218;
  ctx.fillStyle = '#070a12';
  roundRect(x + 16, mapY, w - 32, mapH, 8);
  ctx.fill();
  ctx.strokeStyle = '#2b3044';
  ctx.stroke();
  const { cols, rows } = game.maze;
  const ms = Math.min((w - 48) / cols, (mapH - 16) / rows);
  const mx = x + 16 + (w - 32 - ms * cols) / 2;
  const my = mapY + (mapH - ms * rows) / 2;
  for (const index of game.explored) {
    const cx = index % cols;
    const cy = Math.floor(index / cols);
    ctx.fillStyle = '#46536e';
    ctx.fillRect(mx + cx * ms + 0.5, my + cy * ms + 0.5, ms - 1, ms - 1);
  }
  const dot = (cell, color, r = 3.4) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(mx + (cell.x + 0.5) * ms, my + (cell.y + 0.5) * ms, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (game.explored.has(game.exitCell.y * cols + game.exitCell.x)) dot(game.exitCell, '#7fe7d2', 4);
  if (!game.hasKey && game.explored.has(game.keyCell.y * cols + game.keyCell.x)) dot(game.keyCell, '#ffd98a', 4);
  for (const pickup of game.pickups) {
    if (!pickup.taken && game.explored.has(pickup.cell.y * cols + pickup.cell.x)) {
      dot(pickup.cell, pickup.kind === 'gem' ? '#7fe7d2' : pickup.kind === 'oil' ? '#ffb048' : '#ff8fa3', 2.2);
    }
  }
  const pp = toPx(game.player.x, game.player.y);
  void pp;
  ctx.fillStyle = '#fff3d0';
  ctx.beginPath();
  ctx.arc(mx + game.player.x * ms, my + game.player.y * ms, 4 + Math.sin(now * 5) * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffb048';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#77819a';
  ctx.font = '12px Georgia, serif';
  ctx.fillText('MAP — fills as you explore', x + 20, mapY + mapH + 20);

  // Objective + compass.
  let oy = mapY + mapH + 48;
  const target = game.hasKey ? game.exitCell : game.keyCell;
  const compass = compassTo(target);
  ctx.fillStyle = game.hasKey ? '#7fe7d2' : '#ffd98a';
  ctx.font = 'bold 16px Georgia, serif';
  ctx.fillText(game.hasKey ? 'OBJECTIVE: THE STAIR' : 'OBJECTIVE: BRASS KEY', x + 20, oy);
  oy += 24;
  ctx.fillStyle = '#cdbfa3';
  ctx.font = '14px Georgia, serif';
  ctx.fillText(
    game.hasKey
      ? `The beacon pulls ${compass.name}, ~${compass.dist} paces.`
      : `The key hums ${compass.name}, ~${compass.dist} paces.`,
    x + 20, oy,
  );
  // Compass dial.
  const dialX = x + w - 52;
  const dialY = oy - 18;
  ctx.strokeStyle = '#3a3f52';
  ctx.beginPath();
  ctx.arc(dialX, dialY, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#77819a';
  ctx.font = 'bold 11px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', dialX, dialY - 14);
  ctx.save();
  ctx.translate(dialX, dialY);
  ctx.rotate(compass.angle);
  ctx.fillStyle = game.hasKey ? '#7fe7d2' : '#ffd98a';
  ctx.beginPath();
  ctx.moveTo(19, 0);
  ctx.lineTo(-8, -6);
  ctx.lineTo(-8, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.textAlign = 'left';

  // Run counters: the timed, counted descent.
  oy += 42;
  const stats = [
    ['TIME', formatTime(game.time)],
    ['STEPS', String(game.steps)],
    ['GEMS', `${game.gemsTaken} / ${game.gemsTotal}`],
    ['SCORE', String(game.score)],
  ];
  stats.forEach(([label, value], i) => {
    const sx = x + 20 + (i % 2) * ((w - 40) / 2);
    const sy = oy + Math.floor(i / 2) * 52;
    ctx.fillStyle = '#77819a';
    ctx.font = '12px Georgia, serif';
    ctx.fillText(label, sx, sy);
    ctx.fillStyle = '#f0e6cf';
    ctx.font = 'bold 24px Georgia, serif';
    ctx.fillText(value, sx, sy + 27);
  });
  oy += 112;

  // Hearts and oil.
  ctx.font = '20px Georgia, serif';
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = i < game.hearts ? '#ff8fa3' : '#333a4e';
    ctx.fillText('♥', x + 20 + i * 26, oy + 6);
  }
  ctx.fillStyle = game.hasKey ? '#ffd98a' : '#4a4232';
  ctx.font = 'bold 15px Georgia, serif';
  ctx.fillText(game.hasKey ? 'KEY HELD' : 'NO KEY', x + w - 104, oy + 6);
  oy += 26;
  ctx.fillStyle = '#77819a';
  ctx.font = '12px Georgia, serif';
  ctx.fillText('LANTERN OIL', x + 20, oy);
  oy += 8;
  ctx.fillStyle = '#1a1f2e';
  roundRect(x + 20, oy, w - 40, 16, 8);
  ctx.fill();
  const oilW = (w - 40) * Math.max(0, game.oil / 100);
  const oilGrad = ctx.createLinearGradient(x + 20, 0, x + w - 20, 0);
  oilGrad.addColorStop(0, game.oil < 22 ? '#e05252' : '#ff8c3a');
  oilGrad.addColorStop(1, '#ffd98a');
  ctx.fillStyle = oilGrad;
  if (oilW > 4) {
    roundRect(x + 20, oy, oilW, 16, 8);
    ctx.fill();
  }
  ctx.fillStyle = '#0b0e16';
  ctx.font = 'bold 11px Georgia, serif';
  ctx.textAlign = 'center';
  if (oilW > 34) ctx.fillText(`${Math.ceil(game.oil)}%`, x + 20 + oilW / 2, oy + 12);
  ctx.textAlign = 'left';
  oy += 44;
  ctx.fillStyle = '#77819a';
  ctx.font = '13px Georgia, serif';
  ctx.fillText('SPACE flare (12 oil) · SHIFT hurry', x + 20, oy);
  ctx.fillText('Click a seen corridor to pathfind', x + 20, oy + 20);
  ctx.fillText(`Seed ${game.seed} · ${game.difficulty.label}`, x + 20, oy + 40);
  ctx.restore();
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

function drawPlay(now) {
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (game.shake > 0) {
    ctx.translate((Math.random() - 0.5) * game.shake, (Math.random() - 0.5) * game.shake);
  }
  // Play-area frame.
  ctx.fillStyle = '#0a0d15';
  roundRect(PLAY.x - 6, PLAY.y - 6, PLAY.w + 12, PLAY.h + 12, 14);
  ctx.fill();
  ctx.strokeStyle = '#2b3044';
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(PLAY.x, PLAY.y, PLAY.w, PLAY.h);
  ctx.clip();
  drawMazeBackdrop(game.maze, game.cell, game.originX, game.originY, 1);
  // Click-path preview: dotted route the keeper is following.
  if (game.path.length > 0) {
    ctx.fillStyle = 'rgba(255,217,138,0.75)';
    let from = { x: game.player.x, y: game.player.y };
    for (const cell of game.path) {
      const c = cellCenter(cell);
      const steps = 3;
      for (let i = 1; i <= steps; i++) {
        const ix = from.x + (c.x - from.x) * (i / steps);
        const iy = from.y + (c.y - from.y) * (i / steps);
        const { x, y } = toPx(ix, iy);
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      from = c;
    }
    if (game.pathTarget) {
      const { x, y } = toPx(game.pathTarget.x + 0.5, game.pathTarget.y + 0.5);
      ctx.strokeStyle = '#ffd98a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, game.cell * 0.3 + Math.sin(now * 6) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  drawKeyAndExit(now);
  for (const pickup of game.pickups) if (!pickup.taken) drawPickup(pickup, now);
  for (const wisp of game.wisps) drawWisp(wisp, now);
  drawKeeper(now);
  for (const particle of game.particles) {
    const { x, y } = toPx(particle.x, particle.y);
    ctx.globalAlpha = 1 - particle.age / particle.life;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(x, y, particle.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawDarkness(now);
  for (const f of game.floaters) {
    const { x, y } = toPx(f.x, f.y);
    ctx.globalAlpha = 1 - f.age / f.life;
    ctx.fillStyle = f.color;
    ctx.font = 'bold 17px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(f.text, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  ctx.restore();

  drawPanel(now);

  if (game.messageT > 0 && game.message) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, game.messageT);
    ctx.font = 'italic 19px Georgia, serif';
    const width = ctx.measureText(game.message).width + 44;
    ctx.fillStyle = 'rgba(8,10,17,0.88)';
    roundRect(PLAY.x + (PLAY.w - width) / 2, PLAY.y + PLAY.h - 58, width, 40, 20);
    ctx.fill();
    ctx.strokeStyle = '#4a4232';
    ctx.stroke();
    ctx.fillStyle = '#f0e6cf';
    ctx.textAlign = 'center';
    ctx.fillText(game.message, PLAY.x + PLAY.w / 2, PLAY.y + PLAY.h - 32);
    ctx.restore();
  }
  if (game.paused) {
    ctx.fillStyle = 'rgba(4,5,9,0.72)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f0e6cf';
    ctx.font = 'bold 44px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', W / 2, H / 2 - 8);
    ctx.font = '18px Georgia, serif';
    ctx.fillStyle = '#9aa5bd';
    ctx.fillText('The lantern waits. Press P to keep descending.', W / 2, H / 2 + 30);
  }
  if (game.hurtT > 0.9) {
    ctx.fillStyle = `rgba(140,40,60,${(game.hurtT - 0.9) * 0.35})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------- screens

const titleButtons = [];

function drawTitle(now) {
  if (!game.titleMaze) {
    const rng = makeRng(game.seed * 31 + 7);
    game.titleMaze = generateMaze(rng, 23, 13);
  }
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, W, H);
  const cell = 56;
  const ox = (W - cell * 23) / 2;
  const oy = (H - cell * 13) / 2;
  drawMazeBackdrop(game.titleMaze, cell, ox, oy, 0.62);
  // A slow lantern wander across the title maze.
  const lx = W / 2 + Math.cos(now * 0.24) * 330;
  const ly = H / 2 + Math.sin(now * 0.37) * 150;
  const dark = ctx.createRadialGradient(lx, ly, 60, lx, ly, 560);
  dark.addColorStop(0, 'rgba(3,4,9,0.08)');
  dark.addColorStop(0.55, 'rgba(3,4,9,0.62)');
  dark.addColorStop(1, 'rgba(2,3,7,0.94)');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, W, H);
  const warm = ctx.createRadialGradient(lx, ly, 4, lx, ly, 300);
  warm.addColorStop(0, 'rgba(255,180,80,0.22)');
  warm.addColorStop(1, 'rgba(255,140,50,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd98a';
  ctx.font = 'bold 92px Georgia, serif';
  ctx.shadowColor = 'rgba(255,150,50,0.55)';
  ctx.shadowBlur = 34;
  ctx.fillText('WICKDEEP', W / 2, 168);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#e8dcc0';
  ctx.font = 'italic 24px Georgia, serif';
  ctx.fillText('carry the light down — five floors, one key each, no way back up', W / 2, 208);

  ctx.font = '18px Georgia, serif';
  ctx.fillStyle = '#c9d2e4';
  const lines = [
    'Find the brass key. Unlock the teal stair. Descend.',
    'Your map fills as you explore; your oil does not wait.',
    'Wisps hunt the light — flare (SPACE) to stun them, at a price.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, 262 + i * 30));

  titleButtons.length = 0;
  DIFFICULTIES.forEach((difficulty, i) => {
    const bw = 300;
    const bh = 86;
    const bx = W / 2 - bw / 2 + (i - 1) * (bw + 24);
    const by = 392;
    const hover = mouse.x >= bx && mouse.x <= bx + bw && mouse.y >= by && mouse.y <= by + bh;
    titleButtons.push({ x: bx, y: by, w: bw, h: bh, difficulty });
    ctx.fillStyle = hover ? 'rgba(64,50,26,0.95)' : 'rgba(13,17,28,0.92)';
    roundRect(bx, by, bw, bh, 12);
    ctx.fill();
    ctx.strokeStyle = hover ? '#ffd98a' : '#3a3f52';
    ctx.lineWidth = hover ? 2.4 : 1.2;
    ctx.stroke();
    ctx.fillStyle = '#ffd98a';
    ctx.font = 'bold 24px Georgia, serif';
    ctx.fillText(difficulty.label, bx + bw / 2, by + 38);
    ctx.fillStyle = '#9aa5bd';
    ctx.font = '15px Georgia, serif';
    ctx.fillText(difficulty.blurb, bx + bw / 2, by + 64);
  });

  ctx.fillStyle = '#e8dcc0';
  ctx.font = '17px Georgia, serif';
  ctx.fillText('WASD / arrows walk · click a corridor to pathfind · SHIFT hurry · SPACE flare', W / 2, 548);
  ctx.fillStyle = '#77819a';
  ctx.font = '15px Georgia, serif';
  ctx.fillText(`Seed ${game.seed} — share it, race the same labyrinth. Enter starts on STANDARD.`, W / 2, 580);
  ctx.fillText('Gems +100 · key +250 · floor +500 and a time bonus · rank S awaits the swift', W / 2, 608);
}

function drawEnd(now) {
  // The final floor stays visible behind the verdict, dimmed.
  drawPlay(now);
  ctx.fillStyle = 'rgba(4,5,9,0.78)';
  ctx.fillRect(0, 0, W, H);
  const stats = game.finalStats;
  const cardW = 620;
  const cardH = 520;
  const cardX = (W - cardW) / 2;
  const cardY = (H - cardH) / 2;
  ctx.fillStyle = 'rgba(13,17,28,0.97)';
  roundRect(cardX, cardY, cardW, cardH, 16);
  ctx.fill();
  ctx.strokeStyle = stats.won ? '#7fe7d2' : '#8a4a5a';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = stats.won ? '#7fe7d2' : '#ff8fa3';
  ctx.font = 'bold 52px Georgia, serif';
  ctx.fillText(stats.won ? 'THE LIGHT HOLDS' : 'DARKNESS KEEPS YOU', W / 2, cardY + 78);
  ctx.fillStyle = '#cdbfa3';
  ctx.font = 'italic 19px Georgia, serif';
  ctx.fillText(stats.reason, W / 2, cardY + 114);

  // Rank seal.
  const sealX = W / 2;
  const sealY = cardY + 196;
  ctx.strokeStyle = '#ffd98a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(sealX, sealY, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(sealX, sealY, 44, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#ffd98a';
  ctx.font = 'bold 58px Georgia, serif';
  ctx.fillText(stats.rank, sealX, sealY + 21);
  ctx.font = '13px Georgia, serif';
  ctx.fillStyle = '#77819a';
  ctx.fillText('KEEPER RANK', sealX, sealY + 76);

  const rows = [
    ['Time', formatTime(stats.time)],
    ['Steps counted', String(stats.steps)],
    ['Gems', `${stats.gemsTaken} / ${stats.gemsTotal}`],
    ['Floors cleared', `${stats.floorsCleared} / ${FLOORS.length}`],
    ['Flares spent', String(stats.flares)],
    ['Difficulty · seed', `${stats.difficulty} · ${stats.seed}`],
  ];
  ctx.font = '19px Georgia, serif';
  rows.forEach(([label, value], i) => {
    const y = cardY + 298 + i * 28;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9aa5bd';
    ctx.fillText(label, cardX + 90, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f0e6cf';
    ctx.fillText(value, cardX + cardW - 90, y);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd98a';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.fillText(`SCORE ${stats.score}`, W / 2, cardY + cardH - 44);
  ctx.fillStyle = '#9aa5bd';
  ctx.font = '16px Georgia, serif';
  ctx.fillText('Click or press Enter to descend again', W / 2, cardY + cardH - 16);
}

// ---------------------------------------------------------------- input

function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * W,
    y: ((event.clientY - rect.top) / rect.height) * H,
  };
}

canvas.addEventListener('mousemove', (event) => {
  mouse = { ...canvasPos(event), down: mouse.down };
});

canvas.addEventListener('click', (event) => {
  const pos = canvasPos(event);
  sound.ensure();
  if (game.screen === 'title') {
    const button = titleButtons.find(
      (b) => pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h,
    );
    if (button) startRun(button.difficulty);
    return;
  }
  if (game.screen === 'victory' || game.screen === 'gameover') {
    game.screen = 'title';
    game.titleMaze = null;
    return;
  }
  if (game.screen !== 'play' || game.paused) return;
  const cx = Math.floor((pos.x - game.originX) / game.cell);
  const cy = Math.floor((pos.y - game.originY) / game.cell);
  const target = game.maze.at(cx, cy);
  if (!target) return;
  if (!game.explored.has(cy * game.maze.cols + cx)) {
    say('You have not seen that corridor yet. Walk closer first.');
    return;
  }
  const path = findPath(game.maze, game.player.cell, target);
  if (path && path.length > 0) {
    game.path = path;
    game.pathTarget = target;
    sound.tone({ freq: 660, dur: 0.08, gain: 0.05 });
  }
});

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
    event.preventDefault();
  }
  keys.add(key === ' ' ? 'space' : key);
  if (key === 'shift') keys.add('shift');
  sound.ensure();
  if (key === 'm') {
    const muted = sound.toggleMute();
    say(muted ? 'Sound off.' : 'Sound on.', 2);
  }
  if (game.screen === 'title' && key === 'enter') startRun(DIFFICULTIES[1]);
  else if ((game.screen === 'victory' || game.screen === 'gameover') && key === 'enter') {
    game.screen = 'title';
    game.titleMaze = null;
  } else if (game.screen === 'play') {
    if (key === 'p' || key === 'escape') game.paused = !game.paused;
    if (key === ' ') flare();
    if (key === 'r') startRun(game.difficulty);
  }
});

window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase();
  keys.delete(key === ' ' ? 'space' : key);
  if (key === 'shift') keys.delete('shift');
});

// ---------------------------------------------------------------- shots
// Deterministic staged scenes for the dossier screenshots (?shot=...).
// They use the real game state and renderer — only the staging is scripted.

function stageShot(kind) {
  game.seed = baseSeed;
  if (kind === 'start') {
    game.screen = 'title';
    return;
  }
  startRun(DIFFICULTIES[1]);
  const rng = makeRng(baseSeed * 13 + 5);
  if (kind === 'play') {
    // Mid-floor-1: keeper partway in, a good share of the map earned,
    // key still ahead, one wisp drifting at the edge of the light.
    const fromStart = distancesFrom(game.maze, game.player.cell);
    const mid = [...game.maze.cells]
      .filter((c) => fromStart.get(c) >= 12)
      .sort((a, b) =>
        (Math.abs(a.x - game.maze.cols / 2) + Math.abs(a.y - game.maze.rows / 2)) -
        (Math.abs(b.x - game.maze.cols / 2) + Math.abs(b.y - game.maze.rows / 2)))[0];
    game.player.x = mid.x + 0.5;
    game.player.y = mid.y + 0.5;
    game.player.cell = mid;
    const path = findPath(game.maze, game.maze.at(0, game.maze.rows - 1), mid) || [];
    for (const cell of path) revealAround(cell.x + 0.5, cell.y + 0.5, 3.4);
    revealAround(mid.x + 0.5, mid.y + 0.5, 4.0);
    game.time = 74;
    game.floorTime = 74;
    game.steps = 58;
    game.gemsTaken = 3;
    game.score = 300;
    game.oil = 81;
    for (const pickup of game.pickups.slice(0, 3)) pickup.taken = true;
    if (game.wisps[0]) {
      const near = openNeighbours(game.maze, mid)[0] || mid;
      game.wisps[0].x = near.x + 2.5;
      game.wisps[0].y = near.y + 0.5;
      game.wisps[0].chasing = true;
    }
    say('The key hums ahead. Something drifts at the edge of the light…');
    game.messageT = 99;
  } else if (kind === 'deep') {
    // Floor 3 with the key held, flare just spent, wisps stunned in the ring.
    game.floorIndex = 2;
    game.gemsTotal = FLOORS[0].gems + FLOORS[1].gems;
    buildFloor(2);
    game.hasKey = true;
    game.time = 342;
    game.floorTime = 118;
    game.steps = 431;
    game.gemsTaken = 17;
    game.score = 2450;
    game.oil = 46;
    game.hearts = 2;
    game.flares = 4;
    const fromStart = distancesFrom(game.maze, game.player.cell);
    const mid = [...game.maze.cells]
      .filter((c) => fromStart.get(c) >= 16)
      .sort((a, b) =>
        (Math.abs(a.x - game.maze.cols / 2) + Math.abs(a.y - game.maze.rows / 2)) -
        (Math.abs(b.x - game.maze.cols / 2) + Math.abs(b.y - game.maze.rows / 2)))[0] || game.player.cell;
    game.player.x = mid.x + 0.5;
    game.player.y = mid.y + 0.5;
    game.player.cell = mid;
    const path = findPath(game.maze, game.maze.at(0, game.maze.rows - 1), mid) || [];
    for (const cell of path) revealAround(cell.x + 0.5, cell.y + 0.5, 3.4);
    revealAround(mid.x + 0.5, mid.y + 0.5, 4.6);
    game.flareT = 0.42;
    game.wisps.forEach((wisp, i) => {
      const angle = i * 2.1 + 0.6;
      wisp.x = mid.x + 0.5 + Math.cos(angle) * 2.3;
      wisp.y = mid.y + 0.5 + Math.sin(angle) * 2.3;
      wisp.stunT = 2.2;
    });
    void rng;
    say('Flare! The wisps recoil — run for the teal stair.');
    game.messageT = 99;
  } else if (kind === 'end') {
    game.floorIndex = 4;
    game.gemsTotal = FLOORS.reduce((sum, f) => sum + f.gems, 0);
    buildFloor(4);
    game.hasKey = true;
    game.exitOpen = true;
    game.time = 431;
    game.steps = 1187;
    game.gemsTaken = 41;
    game.score = 6840;
    game.oil = 38;
    game.hearts = 3;
    game.flares = 6;
    revealAround(game.exitCell.x + 0.5, game.exitCell.y + 0.5, 5);
    game.player.x = game.exitCell.x + 0.5;
    game.player.y = game.exitCell.y + 1.5;
    game.player.cell = game.maze.at(game.exitCell.x, Math.min(game.maze.rows - 1, game.exitCell.y + 1));
    revealAround(game.player.x, game.player.y, 4);
    endRun(true, 'You reached the cistern gate. The light holds.');
    game.score = 6840;
    game.finalStats.score = 6840;
    game.finalStats.rank = 'S';
  }
}

if (shotMode) stageShot(shotMode);

// ---------------------------------------------------------------- loop

let last = performance.now();
function frame(nowMs) {
  const now = nowMs / 1000;
  const dt = Math.min(0.05, (nowMs - last) / 1000);
  last = nowMs;
  if (!shotMode) update(dt);
  else {
    // Keep staged scenes alive (bobbing, flicker) without simulating.
    game.particles = game.particles.filter((p) => (p.age += dt) < p.life);
  }
  if (game.screen === 'title') drawTitle(now);
  else if (game.screen === 'victory' || game.screen === 'gameover') drawEnd(now);
  else drawPlay(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

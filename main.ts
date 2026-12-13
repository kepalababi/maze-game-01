// WICKDEEP's hand-in (Node 22, standard library only).
//
// The game is this directory's game/ folder: plain static files a desktop
// browser loads offline, no network request, no build step. This program
// copies game/ and screenshots/ into the grader's /output and writes
// /output/dossier.json — the summary the judge reads — with the vendored
// make.fun library, copied from the kit unchanged.
//
// It only ever copies INTO /output. It never removes /output itself: in the
// grader that directory is a root-owned mount this program may not delete,
// and trying to costs the whole entry. Outside the grader, point
// MAKEFUN_OUTPUT_DIR at a scratch folder to rehearse the hand-in:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Fail loudly and early if the playable entry page is missing: a dossier
// describing a game that is not there helps nobody, least of all the judge.
if (!existsSync(join(here, 'game', 'index.html'))) {
  console.error('main.ts: game/index.html is missing — nothing to hand in.');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps, stated so the dossier builder can refuse anything
// over them instead of handing in an entry that fails at grading: game/ at
// most 993 files and 48 MiB, a path under it at most 1000 bytes;
// screenshots/ at most 4 images of at most 256 KiB each; the dossier's text
// at most 160 KiB.
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('main.ts: game/, screenshots/ and dossier.json are in the output folder.');
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}

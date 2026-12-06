// Rubik's Cube solver: Kociemba two-phase, single file, Node 22, stdlib only.
// Reads MAKEFUN_INPUT_DIR/<id>/cube.txt (54 facelets, Kociemba order), writes
// MAKEFUN_OUTPUT_DIR/<id>/solution.txt (space-separated moves, half-turn metric).
// Deterministic: node-count budgets only, no clock/random; the move order is
// rotated by a PRNG seeded from each cube's coordinates, so it is fixed per cube.
// shortcut: node budget caps solution quality on hard cubes; raise NODE_BUDGET_PER_CUBE if wall allows.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cube model (the kit's subject definition: faces, net, face turns) ----------
const FACES = 'URFDLB';
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
// Corner facelets: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB. Edge facelets: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// The six face turns as cubie permutations: corner/edge position maps + orientation deltas.
// Corners indexed URF=0,UFL=1,ULB=2,UBR=3,DFR=4,DLF=5,DBL=6,DRB=7;
// edges UR=0,UF=1,UL=2,UB=3,DR=4,DF=5,DL=6,DB=7,FR=8,FL=9,BL=10,BR=11.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyFace(c: Cubie, face: number): void {
  const m = BASIC[face];
  const ncp = new Array(8); const nco = new Array(8);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; ncp[to] = c.cp[from]; nco[to] = (c.co[from] + m.co[to]) % 3; }
  const nep = new Array(12); const neo = new Array(12);
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; nep[to] = c.ep[from]; neo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
// Move m: face = m/3, power = m%3 (0 quarter, 1 half, 2 counter-quarter).
function applyMove(c: Cubie, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(c, face);
}
function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function twistOf(co: number[]): number { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo: number[]): number { let v = 0; for (let i = 10; i >= 0; i--) v = v * 2 + eo[i]; return v; }
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let s = 0; s < 12; s++) if (ep[s] >= 8) pos.push(s);
  // Combinatorial rank, flipped so the solved set {8,9,10,11} is 0, not 494.
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function permRank(p: number[]): number {
  let r = 0; const n = p.length;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r += c * FACT[n - 1 - i]; }
  return r;
}
function cornerOf(cp: number[]): number { return permRank(cp); }
function edgeOf(ep: number[]): number {
  const p: number[] = [];
  for (let s = 0; s < 12; s++) if (ep[s] < 8) p.push(ep[s]);
  return permRank(p);
}
function slicePermOf(ep: number[]): number { return permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }

function permUnrank(r: number, n: number): number[] {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7].slice(0, n);
  const p: number[] = [];
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const idx = (r / f) | 0; r %= f; p.push(avail.splice(idx, 1)[0]); }
  return p;
}
function cubeFromTwist(t: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function cubeFromFlip(v: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = v & 1; s += c.eo[i]; v >>= 1; }
  c.eo[11] = s % 2;
  return c;
}
function cubeFromSlice(s: number): Cubie {
  const pos = [0, 0, 0, 0];
  let rem = 494 - s;
  for (let k = 4; k >= 1; k--) { let n = k - 1; while (binom(n + 1, k) <= rem) n++; pos[k - 1] = n; rem -= binom(n, k); }
  const c = solvedCubie();
  let u = 0;
  for (let slot = 0; slot < 12; slot++) {
    const j = pos.indexOf(slot);
    c.ep[slot] = j >= 0 ? 8 + j : u++;
  }
  return c;
}
function cubeFromCorner(p: number): Cubie { const c = solvedCubie(); c.cp = permUnrank(p, 8); return c; }
function cubeFromEdge(p: number): Cubie {
  const c = solvedCubie();
  const q = permUnrank(p, 8);
  for (let s = 0; s < 8; s++) c.ep[s] = q[s];
  for (let s = 8; s < 12; s++) c.ep[s] = s;
  return c;
}
function cubeFromSlicePerm(p: number): Cubie {
  const c = solvedCubie();
  const q = permUnrank(p, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + q[i];
  return c;
}

// ---------- move tables: table[m][coord] after move m (18 moves) ----------
// Quarter-turn columns are built from cubies; half/counter columns by composition.
// That composition is only valid for coordinates closed under every move (twist,
// flip, slice, corner). The edge and slice-perm coordinates are only meaningful
// inside phase 2, so their tables are built by direct application of each move.
function buildMoveTable(n: number, encode: (c: Cubie) => number, decode: (v: number) => Cubie): Uint16Array[] {
  const quarter: Uint16Array[] = [];
  for (let face = 0; face < 6; face++) {
    const col = new Uint16Array(n);
    for (let v = 0; v < n; v++) { const c = decode(v); applyFace(c, face); col[v] = encode(c); }
    quarter.push(col);
  }
  const table: Uint16Array[] = [];
  for (let face = 0; face < 6; face++) {
    const q = quarter[face];
    const half = new Uint16Array(n); const ccw = new Uint16Array(n);
    for (let v = 0; v < n; v++) { const a = q[v]; half[v] = q[a]; ccw[v] = q[half[v]]; }
    table.push(q, half, ccw);
  }
  return table;
}
function buildMoveTableDirect(n: number, encode: (c: Cubie) => number, decode: (v: number) => Cubie): Uint16Array[] {
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const col = new Uint16Array(n);
    for (let v = 0; v < n; v++) { const c = decode(v); applyMove(c, m); col[v] = encode(c); }
    table.push(col);
  }
  return table;
}

// ---------- pruning tables: BFS from solved over the projection ----------
function buildPrun(moveA: Uint16Array[], moveB: Uint16Array[], nA: number, nB: number, moves: number[]): Int8Array {
  const size = nA * nB;
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(size);
  let head = 0; let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const a = (s / nB) | 0; const b = s % nB;
    const d = prun[s] + 1;
    for (const m of moves) {
      const ns = moveA[m][a] * nB + moveB[m][b];
      if (prun[ns] < 0) { prun[ns] = d; q[tail++] = ns; }
    }
  }
  return prun;
}

// ---------- tables (built once, shared by all 10 cubes) ----------
const N_TWIST = 2187; const N_FLIP = 2048; const N_SLICE = 495;
const N_CORNER = 40320; const N_EDGE = 40320; const N_SPERM = 24;
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,D quarters/halves + R2,F2,L2,B2
const twistMove = buildMoveTable(N_TWIST, (c) => twistOf(c.co), cubeFromTwist);
const flipMove = buildMoveTable(N_FLIP, (c) => flipOf(c.eo), cubeFromFlip);
const sliceMove = buildMoveTable(N_SLICE, (c) => sliceOf(c.ep), cubeFromSlice);
const cornerMove = buildMoveTable(N_CORNER, (c) => cornerOf(c.cp), cubeFromCorner);
const edgeMove = buildMoveTableDirect(N_EDGE, (c) => edgeOf(c.ep), cubeFromEdge);
const spermMove = buildMoveTableDirect(N_SPERM, (c) => slicePermOf(c.ep), cubeFromSlicePerm);
const prunTS = buildPrun(twistMove, sliceMove, N_TWIST, N_SLICE, ALL_MOVES);
const prunFS = buildPrun(flipMove, sliceMove, N_FLIP, N_SLICE, ALL_MOVES);
const prunCS = buildPrun(cornerMove, spermMove, N_CORNER, N_SPERM, PHASE2_MOVES);
const prunES = buildPrun(edgeMove, spermMove, N_EDGE, N_SPERM, PHASE2_MOVES);

// ---------- search ----------
const NODE_BUDGET_PER_CUBE = 10000000;
const GLOBAL_NODE_BUDGET = 100000000;
const MAX_PHASE1_DEPTH = 12;
const MAX_PHASE2_DEPTH = 18;
const MAX_ATTEMPTS_PER_LEVEL = 20000;
// One phase-2 attempt may not eat the cube's whole budget: a bad G1 state is
// skipped, the next one tried. (Total 22 is the bar: the baseline tops at 22.)
const ATTEMPT_NODE_CAP = 200000;
const BUDGET = Symbol('budget');
const SKIP = Symbol('skip-attempt');
let nodeCount = 0;
let nodeLimit = NODE_BUDGET_PER_CUBE;
let attemptStart = 0;
let globalNodes = 0;
let bestTotal = 23;
let bestMoves: number[] | null = null;
let targetD = 0;
let attemptsThisLevel = 0;
let maxAttempts = MAX_ATTEMPTS_PER_LEVEL;
let phase1Path: number[] = new Array(MAX_PHASE1_DEPTH + 1);
let phase2Path: number[] = new Array(MAX_PHASE2_DEPTH + 1);
let foundLen = -1;
let startCube: Cubie = solvedCubie();
// Deterministic PRNG (mulberry32), seeded per cube from its coordinates: it
// rotates the move order at each search node so the depth-first enumeration
// samples diverse G1 states instead of the lexicographically first ones
// (whose phase-2 completions run long). No clock, no Math.random.
let rngState = 0;
function nextRand(): number {
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0);
}

function dfs2(corner: number, edge: number, sp: number, remaining: number, prevFace: number, depth: number): boolean {
  if (++nodeCount > nodeLimit) throw BUDGET;
  if (nodeCount - attemptStart > ATTEMPT_NODE_CAP) throw SKIP;
  if (corner === 0 && edge === 0 && sp === 0) { foundLen = depth; return true; }
  if (remaining === 0) return false;
  const h = Math.max(prunCS[corner * N_SPERM + sp], prunES[edge * N_SPERM + sp]);
  if (h > remaining) return false;
  const rot = nextRand() % PHASE2_MOVES.length;
  for (let i = 0; i < PHASE2_MOVES.length; i++) {
    const m = PHASE2_MOVES[(rot + i) % PHASE2_MOVES.length];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    phase2Path[depth] = m;
    if (dfs2(cornerMove[m][corner], edgeMove[m][edge], spermMove[m][sp], remaining - 1, face, depth + 1)) return true;
  }
  return false;
}

// Try to finish a phase-1 state (reached in pathLen moves) with a phase-2 search.
function tryPhase2(pathLen: number): void {
  if (attemptsThisLevel >= maxAttempts) return;
  attemptsThisLevel++;
  const c = cloneCubie(startCube);
  for (let i = 0; i < pathLen; i++) applyMove(c, phase1Path[i]);
  const corner = cornerOf(c.cp); const edge = edgeOf(c.ep); const sp = slicePermOf(c.ep);
  const limit = Math.min(MAX_PHASE2_DEPTH, bestTotal - 1 - pathLen);
  const h2 = Math.max(prunCS[corner * N_SPERM + sp], prunES[edge * N_SPERM + sp]);
  if (h2 > limit) return;
  attemptStart = nodeCount;
  try {
    // One depth-first pass to the limit: any completion beats the current best,
    // and proving the shortest completion per state is not worth the nodes.
    foundLen = -1;
    if (dfs2(corner, edge, sp, limit, -1, 0)) {
      const total = pathLen + foundLen;
      if (total < bestTotal) {
        bestTotal = total;
        bestMoves = phase1Path.slice(0, pathLen).concat(phase2Path.slice(0, foundLen));
      }
    }
  } catch (e) {
    if (e !== SKIP) throw e; // this G1 state costs too much: skip it, try the next
  }
}

function dfs1(twist: number, flip: number, slice: number, remaining: number, prevFace: number, depth: number): void {
  if (++nodeCount > nodeLimit) throw BUDGET;
  if (twist === 0 && flip === 0 && slice === 0) {
    if (depth === targetD) tryPhase2(depth);
    return; // reached G1 early: handled at its own depth level, do not extend
  }
  if (remaining === 0) return;
  const h = Math.max(prunTS[twist * N_SLICE + slice], prunFS[flip * N_SLICE + slice]);
  if (h > remaining) return;
  const rot = nextRand() % 18;
  for (let i = 0; i < 18; i++) {
    const m = (rot + i) % 18;
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    phase1Path[depth] = m;
    dfs1(twistMove[m][twist], flipMove[m][flip], sliceMove[m][slice], remaining - 1, face, depth + 1);
    if (attemptsThisLevel >= maxAttempts) return;
  }
}

function solveCube(cube: Cubie): number[] {
  startCube = cube;
  bestTotal = 23;
  bestMoves = null;
  nodeCount = 0;
  // Per-cube budget, trimmed if the global budget is nearly spent (later cubes still get a floor).
  const globalLeft = GLOBAL_NODE_BUDGET - globalNodes;
  nodeLimit = Math.max(300000, Math.min(NODE_BUDGET_PER_CUBE, globalLeft));
  maxAttempts = MAX_ATTEMPTS_PER_LEVEL;
  const twist = twistOf(cube.co); const flip = flipOf(cube.eo); const slice = sliceOf(cube.ep);
  rngState = (Math.imul(twist, 2654435761) ^ Math.imul(flip, 40503) ^ Math.imul(slice, 65599) ^ 0x9e3779b9) | 0;
  const h1 = Math.max(prunTS[twist * N_SLICE + slice], prunFS[flip * N_SLICE + slice]);
  const runLevels = (fromD: number): void => {
    for (let D = fromD; D <= MAX_PHASE1_DEPTH; D++) {
      targetD = D; attemptsThisLevel = 0;
      dfs1(twist, flip, slice, D, -1, 0);
      if (nodeCount > nodeLimit) break;
    }
  };
  try {
    runLevels(h1);
  } catch (e) {
    if (e !== BUDGET) throw e;
  }
  if (bestMoves === null) {
    // Last resort: fresh allowance, first complete solution wins, total uncapped.
    bestTotal = 99;
    nodeLimit = nodeCount + 600000;
    maxAttempts = 1;
    try {
      runLevels(h1);
    } catch (e) {
      if (e !== BUDGET) throw e;
    }
  }
  globalNodes += nodeCount;
  return bestMoves ?? [];
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

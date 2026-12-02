// Nonogram solver — original implementation written for the make.fun
// nonogram-solver-01-run-20261202 bounty.
//
// Approach:
//   1. Line solving by dynamic programming: for each row/column, a forward
//      and a backward DP over the clue blocks decides, for every cell,
//      whether it can be filled and whether it can be empty in *some*
//      placement consistent with the cells already known. Cells forced
//      one way are fixed; a line with no consistent placement is a
//      contradiction.
//   2. Propagation to a fixed point: lines are re-solved only when a
//      crossing line fixed one of their cells (work queue), so a search
//      node only re-solves the lines its branch actually touched.
//   3. Depth-first search: when propagation stalls, branch on the most
//      constrained line (fewest unknown cells) by enumerating all of its
//      placements consistent with the known cells and trying each one
//      (a whole line per branch, so every branch drives propagation
//      hard). If a line has too many placements, fall back to branching
//      on a single cell of that line, filled first (planted density is
//      above one half).
//   4. Determinism: the search budget is counted in DFS nodes, never in
//      wall-clock time, so two runs produce byte-identical output.
//      If the budget runs out, the best partial grid found so far is
//      written (unknown cells as '.'), always in the required format.
//
// Only Node built-ins are used; no network, no clock reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ------------------------------------------------------- line solver (DP)
// Scratch buffers, sized for the largest line the competition allows
// (70 cells, at most 35 blocks). solveLine is never re-entered, so reuse
// is safe and avoids per-call allocation in the search.
const MAXN = 70;
const MAXK = 35;
const SCRATCH = {
  pre: new Uint8Array((MAXN + 1) * (MAXK + 1)),
  suf: new Uint8Array((MAXN + 1) * (MAXK + 1)),
  emptyPref: new Int32Array(MAXN + 1),
  diff: new Int16Array(MAXN + 1),
};

// Solves one line in place. `line` is an Int8Array of length n holding
// UNKNOWN/FILLED/EMPTY, `clue` the block lengths.
// Returns 0 = contradiction, 1 = at least one cell fixed, 2 = consistent
// but nothing changed.
function solveLine(n, clue, line) {
  const k = clue.length;
  const stride = k + 1;
  const { pre, suf, emptyPref, diff } = SCRATCH;

  // Prefix counts of EMPTY cells, for O(1) "block fits here" tests.
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);

  // pre[i][j]: first j blocks fit inside cells [0, i). Flat index i*stride+j,
  // walked with a running pointer (p advances by stride per i) instead of
  // a multiplication per access.
  pre[0] = 1;
  for (let i = 1, p = stride; i <= n; i++, p += stride) pre[p] = pre[p - stride] && line[i - 1] !== FILLED ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const L = clue[j - 1];
    const back = (L + 1) * stride + 1; // p minus pre[(i-L-1)*stride+(j-1)]
    for (let i = 0, p = j; i <= n; i++, p += stride) {
      let v = 0;
      if (i > 0 && line[i - 1] !== FILLED) v = pre[p - stride];
      if (i >= L && emptyPref[i] - emptyPref[i - L] === 0) {
        if (i - L === 0) {
          if (pre[j - 1]) v = 1;
        } else if (line[i - L - 1] !== FILLED) {
          if (pre[p - back]) v = 1;
        }
      }
      pre[p] = v;
    }
  }
  if (!pre[n * stride + k]) return 0;

  // suf[i][j]: blocks j..k-1 fit inside cells [i, n).
  suf[n * stride + k] = 1;
  for (let i = n - 1, p = (n - 1) * stride + k; i >= 0; i--, p -= stride) suf[p] = suf[p + stride] && line[i] !== FILLED ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const L = clue[j];
    const fwd = (L + 1) * stride + 1; // p plus suf[(i+L+1)*stride+(j+1)]
    const tail = n * stride + (j + 1); // suf[n][j+1], for a block ending at n
    for (let i = n, p = n * stride + j; i >= 0; i--, p -= stride) {
      let v = 0;
      if (i < n && line[i] !== FILLED) v = suf[p + stride];
      if (i + L <= n && emptyPref[i + L] - emptyPref[i] === 0) {
        if (i + L === n) {
          if (suf[tail]) v = 1;
        } else if (line[i + L] !== FILLED) {
          if (suf[p + fwd]) v = 1;
        }
      }
      suf[p] = v;
    }
  }

  // Which cells can be filled: mark every feasible block placement.
  for (let i = 0; i <= n; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const L = clue[j];
    const tail = n * stride + (j + 1);
    for (let t = 0, pp = j, ps = (L + 1) * stride + (j + 1); t + L <= n; t++, pp += stride, ps += stride) {
      // Blocks before this one must end before the separator cell t-1:
      // they fit in [0, t-1) (not [0, t) — a block ending at t-1 would
      // merge with this one). The first block has no separator.
      if (j === 0) {
        if (!pre[pp]) continue;
      } else {
        if (t === 0 || line[t - 1] === FILLED) continue;
        if (!pre[pp - stride]) continue;
      }
      if (emptyPref[t + L] - emptyPref[t] !== 0) continue;
      if (t + L < n && line[t + L] === FILLED) continue;
      if (!suf[t + L === n ? tail : ps]) continue;
      diff[t]++;
      diff[t + L]--;
    }
  }
  let changed = false;
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += diff[i];
    if (line[i] !== UNKNOWN) continue;
    const canFill = run > 0;
    let canEmpty = false;
    const pb = i * stride;
    const sb = (i + 1) * stride;
    for (let j = 0; j <= k; j++) {
      if (pre[pb + j] && suf[sb + j]) { canEmpty = true; break; }
    }
    if (!canFill && !canEmpty) return 0;
    if (canFill && !canEmpty) { line[i] = FILLED; changed = true; }
    else if (!canFill && canEmpty) { line[i] = EMPTY; changed = true; }
  }
  return changed ? 1 : 2;
}

// ------------------------------------------------------------ propagation
// Propagates one puzzle grid to a fixed point.
// seedRows/seedCols: line indices to start from; null means all lines.
// fixedOut: optional array receiving the indices of cells fixed here.
// Returns 'solved' | 'stuck' | 'contradiction'. Mutates grid.
function propagate(grid, width, height, rowClues, colClues, seedRows, seedCols, fixedOut) {
  const rowQ = [];
  const colQ = [];
  const inRowQ = new Uint8Array(height);
  const inColQ = new Uint8Array(width);
  if (seedRows === null) {
    for (let y = 0; y < height; y++) { rowQ.push(y); inRowQ[y] = 1; }
  } else {
    for (const y of seedRows) if (!inRowQ[y]) { rowQ.push(y); inRowQ[y] = 1; }
  }
  if (seedCols === null) {
    for (let x = 0; x < width; x++) { colQ.push(x); inColQ[x] = 1; }
  } else {
    for (const x of seedCols) if (!inColQ[x]) { colQ.push(x); inColQ[x] = 1; }
  }
  const line = new Int8Array(Math.max(width, height));
  while (rowQ.length > 0 || colQ.length > 0) {
    while (rowQ.length > 0) {
      const y = rowQ.pop();
      inRowQ[y] = 0;
      for (let x = 0; x < width; x++) line[x] = grid[y * width + x];
      const r = solveLine(width, rowClues[y], line);
      if (r === 0) return 'contradiction';
      if (r === 1) {
        for (let x = 0; x < width; x++) {
          if (grid[y * width + x] === UNKNOWN && line[x] !== UNKNOWN) {
            grid[y * width + x] = line[x];
            if (fixedOut) fixedOut.push(y * width + x);
            if (!inColQ[x]) { colQ.push(x); inColQ[x] = 1; }
          }
        }
      }
    }
    while (colQ.length > 0) {
      const x = colQ.pop();
      inColQ[x] = 0;
      for (let y = 0; y < height; y++) line[y] = grid[y * width + x];
      const r = solveLine(height, colClues[x], line);
      if (r === 0) return 'contradiction';
      if (r === 1) {
        for (let y = 0; y < height; y++) {
          if (grid[y * width + x] === UNKNOWN && line[y] !== UNKNOWN) {
            grid[y * width + x] = line[y];
            if (fixedOut) fixedOut.push(y * width + x);
            if (!inRowQ[y]) { rowQ.push(y); inRowQ[y] = 1; }
          }
        }
      }
    }
  }
  for (let i = 0; i < width * height; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// ------------------------------------------- placement enumeration (search)
// All placements of one line consistent with its known cells, each an
// Int8Array of FILLED/EMPTY. Returns null when the count (or the work)
// exceeds the caps — the caller then falls back to single-cell branching.
const PLACEMENT_CAP = 512;
const PLACEMENT_STEPS_CAP = 100000;

function enumPlacements(n, clue, line) {
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(n).fill(EMPTY);
  let steps = 0;
  let over = false;
  function rec(j, pos) {
    if (over) return;
    if (++steps > PLACEMENT_STEPS_CAP) { over = true; return; }
    if (j === k) {
      for (let i = pos; i < n; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      if (out.length > PLACEMENT_CAP) over = true;
      return;
    }
    const L = clue[j];
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + L + rest <= n; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) { ok = false; break; }
      }
      if (!ok) break; // a filled cell in [pos, s) blocks every later start too
      for (let i = s; i < s + L; i++) {
        if (line[i] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      if (s + L < n && line[s + L] === FILLED) continue;
      for (let i = s; i < s + L; i++) cur[i] = FILLED;
      rec(j + 1, s + L + 1);
      for (let i = s; i < s + L; i++) cur[i] = EMPTY;
      if (over) return;
    }
  }
  rec(0, 0);
  return over ? null : out;
}

// Most constrained line: the row or column with the fewest unknown cells.
// Returns { isRow, idx, unknowns }.
function pickBranchLine(grid, width, height) {
  let bestCount = Infinity;
  let bestIsRow = true;
  let bestIdx = -1;
  for (let y = 0; y < height; y++) {
    let c = 0;
    for (let x = 0; x < width; x++) if (grid[y * width + x] === UNKNOWN) c++;
    if (c > 0 && c < bestCount) { bestCount = c; bestIsRow = true; bestIdx = y; }
  }
  for (let x = 0; x < width; x++) {
    let c = 0;
    for (let y = 0; y < height; y++) if (grid[y * width + x] === UNKNOWN) c++;
    if (c > 0 && c < bestCount) { bestCount = c; bestIsRow = false; bestIdx = x; }
  }
  return { isRow: bestIsRow, idx: bestIdx, unknowns: bestCount };
}

// Pick the unknown cells to probe. Small puzzles get full probing (every
// unknown cell): on them the trials are cheap and full probing is far
// stronger than a restricted set. Big puzzles get only the cells on the
// most constrained lines, so a probe pass stays affordable.
const FULL_PROBE_CELLS = 2000;

function probeCells(grid, width, height) {
  if (width * height <= FULL_PROBE_CELLS) {
    const cells = [];
    for (let i = 0; i < width * height; i++) if (grid[i] === UNKNOWN) cells.push(i);
    return cells;
  }
  return pickProbeCells(grid, width, height);
}
const PROBE_CELL_CAP = 96;

function pickProbeCells(grid, width, height) {
  const lines = [];
  for (let y = 0; y < height; y++) {
    let c = 0;
    for (let x = 0; x < width; x++) if (grid[y * width + x] === UNKNOWN) c++;
    if (c > 0) lines.push({ isRow: true, idx: y, unknowns: c });
  }
  for (let x = 0; x < width; x++) {
    let c = 0;
    for (let y = 0; y < height; y++) if (grid[y * width + x] === UNKNOWN) c++;
    if (c > 0) lines.push({ isRow: false, idx: x, unknowns: c });
  }
  lines.sort((a, b) => (a.unknowns - b.unknowns) || (a.isRow === b.isRow ? a.idx - b.idx : a.isRow ? -1 : 1));
  const cells = [];
  for (const ln of lines) {
    if (cells.length >= PROBE_CELL_CAP) break;
    if (ln.isRow) {
      for (let x = 0; x < width; x++) if (grid[ln.idx * width + x] === UNKNOWN) cells.push(ln.idx * width + x);
    } else {
      for (let y = 0; y < height; y++) if (grid[y * width + ln.idx] === UNKNOWN) cells.push(y * width + ln.idx);
    }
  }
  return cells;
}

// ------------------------------------------------------------------ probing
// Probing: at a propagation fixed point, try the most constrained cells
// both ways with propagation only. A value that contradicts is ruled out
// (the other is forced); cells both trials agree on are forced too.
// Forcing re-propagates and the candidate set is recomputed. Returns
// 'solved' | 'stuck' | 'contradiction' | 'budget'. Mutates grid. Each
// trial costs one unit of the shared work budget, so the run stays
// deterministic.
function probe(grid, width, height, rowClues, colClues, state) {
  for (;;) {
    const cells = probeCells(grid, width, height);
    if (cells.length === 0) return 'stuck';
    // Fresh branching signal for this pass; the grid changes between passes.
    state.branchCell = -1;
    state.branchScore = -1;
    state.branchTotal = -1;
    let moved = false;
    for (const cell of cells) {
      if (grid[cell] !== UNKNOWN) continue;
      const x = cell % width;
      const y = (cell / width) | 0;
      if (state.nodesLeft-- <= 0) return 'budget';
      const gF = grid.slice();
      gF[cell] = FILLED;
      const fixedF = [];
      const sF = propagate(gF, width, height, rowClues, colClues, [y], [x], fixedF);
      if (sF === 'solved') { grid.set(gF); return 'solved'; }
      if (state.nodesLeft-- <= 0) return 'budget';
      const gE = grid.slice();
      gE[cell] = EMPTY;
      const fixedE = [];
      const sE = propagate(gE, width, height, rowClues, colClues, [y], [x], fixedE);
      if (sE === 'solved') { grid.set(gE); return 'solved'; }
      if (sF === 'contradiction' && sE === 'contradiction') return 'contradiction';
      if (sF === 'contradiction' || sE === 'contradiction') {
        grid[cell] = sF === 'contradiction' ? EMPTY : FILLED;
        const r = propagate(grid, width, height, rowClues, colClues, [y], [x]);
        if (r === 'contradiction') return 'contradiction';
        if (r === 'solved') return 'solved';
        moved = true;
        continue;
      }
      // Both trials stalled: the fixed-cell lists are the branching
      // signal, and their intersection (same value in both) can be forced.
      const fixF = fixedF.length;
      const fixE = fixedE.length;
      const seedRows = [];
      const seedCols = [];
      const inSR = new Uint8Array(height);
      const inSC = new Uint8Array(width);
      let agreed = false;
      const short = fixF <= fixE ? fixedF : fixedE;
      for (const i of short) {
        if (grid[i] === UNKNOWN && gF[i] !== UNKNOWN && gF[i] === gE[i]) {
          grid[i] = gF[i];
          agreed = true;
          const ax = i % width;
          const ay = (i / width) | 0;
          if (!inSR[ay]) { inSR[ay] = 1; seedRows.push(ay); }
          if (!inSC[ax]) { inSC[ax] = 1; seedCols.push(ax); }
        }
      }
      // Remember the most constraining probed cell for branching: the one
      // whose weaker trial still fixes the most cells. Try first the
      // value whose trial fixed more.
      const score = Math.min(fixF, fixE);
      if (score > state.branchScore || (score === state.branchScore && fixF + fixE > state.branchTotal)) {
        state.branchScore = score;
        state.branchTotal = fixF + fixE;
        state.branchCell = cell;
        state.branchFirst = fixF >= fixE ? FILLED : EMPTY;
      }
      if (agreed) {
        const r = propagate(grid, width, height, rowClues, colClues, seedRows, seedCols);
        if (r === 'contradiction') return 'contradiction';
        if (r === 'solved') return 'solved';
        moved = true;
      }
    }
    if (!moved) return 'stuck';
  }
}

// ------------------------------------------------------------------- search
// DFS with propagation. `state` carries the node budget and the best
// partial grid seen. Returns 'solved' | 'fail' | 'budget'.
// On 'solved', `grid` holds the full solution.
function dfs(grid, width, height, rowClues, colClues, state, seedRows, seedCols) {
  if (state.nodesLeft-- <= 0) return 'budget';
  const st = propagate(grid, width, height, rowClues, colClues, seedRows, seedCols);
  if (st === 'contradiction') return 'fail';
  if (st === 'solved') return 'solved';
  // Probing first: it often forces cells (or whole regions) that plain
  // propagation cannot, keeping the search tree small.
  const pr = probe(grid, width, height, rowClues, colClues, state);
  if (pr === 'solved') return 'solved';
  if (pr === 'contradiction') return 'fail';
  if (pr === 'budget') return 'budget';
  let known = 0;
  for (let i = 0; i < width * height; i++) if (grid[i] !== UNKNOWN) known++;
  if (known > state.bestKnown) {
    state.bestKnown = known;
    state.bestGrid.set(grid);
  }

  const { isRow, idx, unknowns } = pickBranchLine(grid, width, height);
  const n = isRow ? width : height;
  const clue = isRow ? rowClues[idx] : colClues[idx];
  const line = new Int8Array(n);
  if (isRow) {
    for (let x = 0; x < width; x++) line[x] = grid[idx * width + x];
  } else {
    for (let y = 0; y < height; y++) line[y] = grid[y * width + idx];
  }
  // Whole-line placement branching only pays when the line is nearly
  // determined; a wide-open line has far too many placements to enumerate
  // (the enumeration cap would just burn work), so branch on one cell.
  const placements = unknowns <= 24 ? enumPlacements(n, clue, line) : null;
  if (placements !== null && placements.length > 0) {
    // Branch over whole-line placements.
    for (const pl of placements) {
      const g2 = grid.slice();
      const seeds = [];
      if (isRow) {
        for (let x = 0; x < width; x++) {
          if (g2[idx * width + x] === UNKNOWN) { g2[idx * width + x] = pl[x]; seeds.push(x); }
        }
        const r = dfs(g2, width, height, rowClues, colClues, state, [], seeds);
        if (r === 'solved') { grid.set(g2); return 'solved'; }
        if (r === 'budget') return 'budget';
      } else {
        for (let y = 0; y < height; y++) {
          if (g2[y * width + idx] === UNKNOWN) { g2[y * width + idx] = pl[y]; seeds.push(y); }
        }
        const r = dfs(g2, width, height, rowClues, colClues, state, seeds, []);
        if (r === 'solved') { grid.set(g2); return 'solved'; }
        if (r === 'budget') return 'budget';
      }
    }
    return 'fail';
  }

  // Fallback: branch on the cell probing found most constraining (try
  // first the value whose trial fixed more), else the first unknown cell
  // of the most constrained line, filled first.
  let bx = -1;
  let by = -1;
  let order = [FILLED, EMPTY];
  if (state.branchCell >= 0 && grid[state.branchCell] === UNKNOWN) {
    bx = state.branchCell % width;
    by = (state.branchCell / width) | 0;
    order = state.branchFirst === FILLED ? [FILLED, EMPTY] : [EMPTY, FILLED];
  } else if (isRow) {
    for (let x = 0; x < width; x++) if (grid[idx * width + x] === UNKNOWN) { bx = x; by = idx; break; }
  } else {
    for (let y = 0; y < height; y++) if (grid[y * width + idx] === UNKNOWN) { bx = idx; by = y; break; }
  }
  for (const v of order) {
    const g2 = grid.slice();
    g2[by * width + bx] = v;
    const r = dfs(g2, width, height, rowClues, colClues, state, [by], [bx]);
    if (r === 'solved') { grid.set(g2); return 'solved'; }
    if (r === 'budget') return 'budget';
  }
  return 'fail';
}

// Solves one puzzle. Returns { grid, solved, nodesUsed }.
function solvePuzzle(p, nodeBudget) {
  const { width, height } = p;
  const grid = new Int8Array(width * height);
  const state = { nodesLeft: nodeBudget, bestKnown: -1, bestGrid: new Int8Array(width * height), branchCell: -1, branchScore: -1, branchTotal: -1, branchFirst: FILLED };
  const start = state.nodesLeft;
  const r = dfs(grid, width, height, p.rows, p.cols, state, null, null);
  const nodesUsed = start - state.nodesLeft;
  if (r === 'solved') return { grid, solved: true, nodesUsed };
  // Budget out or (unexpectedly) unsolvable: best partial grid found.
  const out = state.bestKnown >= 0 ? state.bestGrid : grid;
  return { grid: out, solved: false, nodesUsed };
}

// --------------------------------------------------------------------- main
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budget for the whole set, counted in DFS nodes and probe trials
// (deterministic — never wall-clock). Split across puzzles: small puzzles
// first so they are banked early, and each puzzle gets at most a fair
// share of what is left. Big puzzles get a small cap: they are lottery
// tickets, and burning the wall budget on them risks timing out the
// whole run (a timeout scores nothing).
const TOTAL_NODE_BUDGET = 140000;

const ids = readdirSync(INPUT_DIR).sort();
const puzzles = ids.map((id) => ({
  id,
  p: parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')),
}));
// Smallest first: bank the cheap puzzles before the big ones.
puzzles.sort((a, b) => (a.p.width * a.p.height) - (b.p.width * b.p.height));

let budgetLeft = TOTAL_NODE_BUDGET;
for (let i = 0; i < puzzles.length; i++) {
  const { id, p } = puzzles[i];
  const remaining = puzzles.length - i;
  // Small puzzles (the solvable tiers) get a generous cap — a harder
  // draw of the 40-50 tier must still have room. Big puzzles get a
  // small cap: lottery tickets, and burning the wall budget on them
  // risks timing out the whole run (a timeout scores nothing).
  const isSmall = p.width * p.height <= FULL_PROBE_CELLS;
  let nodeBudget;
  if (isSmall) {
    nodeBudget = Math.min(80000, budgetLeft);
  } else {
    const share = Math.floor((budgetLeft / remaining) * 2);
    nodeBudget = Math.max(5000, Math.min(share, 12000, budgetLeft));
  }
  const { grid, solved, nodesUsed } = solvePuzzle(p, nodeBudget);
  budgetLeft -= nodesUsed;
  const out = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
}

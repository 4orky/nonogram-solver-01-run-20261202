// Solver v2: exact line solving + belief propagation (cavity-corrected) +
// batch decimation (>=0.99 confidence) + BP-guided single-cell DFS fallback.
// Work-budgeted (deterministic): 1 boolean line solve = 1 unit, 1 weighted
// line DP = 2 units. No clock reads, no randomness.
export const UNKNOWN = 0, FILLED = 1, EMPTY = 2;

export function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return { width: w, height: h, rows: lines.slice(1, 1 + h).map(clue), cols: lines.slice(1 + h, 1 + h + w).map(clue) };
}

// ---------- exact boolean line solver ----------
const MAXL = 128, MAXK = 64;
const _eb = new Int32Array(MAXL + 1), _fb = new Int32Array(MAXL + 1);
const _fwd = new Uint8Array(MAXK * (MAXL + 1));
const _bwd = new Uint8Array(MAXK * (MAXL + 2));
const _canE = new Uint8Array(MAXL);
const _fillMark = new Int32Array(MAXL + 1);

export function solveLine(line, clue, out) {
  const L = line.length, k = clue.length;
  const W1 = L + 1, W2 = L + 2;
  for (let i = 0; i < L; i++) {
    _eb[i + 1] = _eb[i] + (line[i] === EMPTY ? 1 : 0);
    _fb[i + 1] = _fb[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => _eb[b] - _eb[a] === 0;
  const noFilled = (a, b) => _fb[b] - _fb[a] === 0;
  for (let i = 0; i <= L; i++) _fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, prev = (j - 1) * W1;
    _fwd[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = _fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = _fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && _fwd[prev + s - 1] === 1;
      }
      _fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (_fwd[k * W1 + L] !== 1) return false;
  for (let i = 0; i <= L; i++) _bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2, next = (j + 1) * W2;
    _bwd[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && _bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = _bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && _bwd[next + e + 1] === 1;
      }
      _bwd[base + i] = ok ? 1 : 0;
    }
  }
  for (let c = 0; c < L; c++) {
    _canE[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (_fwd[j * W1 + c] === 1 && _bwd[j * W2 + c + 1] === 1) { _canE[c] = 1; break; }
    }
  }
  _fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? _fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && _fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? _bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && _bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      _fillMark[s]++; _fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += _fillMark[c];
    const f = run > 0, e = _canE[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Line solving to a fixed point. Returns 'solved' | 'stuck' | 'contradiction'.
export function lineSolve(puzzle, grid, counter) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowBuf = new Int8Array(W), rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H), colOut = new Int8Array(H);
  const rowDirty = new Uint8Array(H).fill(1), colDirty = new Uint8Array(W).fill(1);
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) { rowBuf[x] = grid[y * W + x]; if (rowBuf[x] === UNKNOWN) unk++; }
      if (unk === 0) continue;
      if (counter) counter.work++;
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; colDirty[x] = 1; more = true; }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) { colBuf[y] = grid[y * W + x]; if (colBuf[y] === UNKNOWN) unk++; }
      if (unk === 0) continue;
      if (counter) counter.work++;
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; rowDirty[y] = 1; more = true; }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

// ---------- weighted line marginals (BP) ----------
const _fW = new Float64Array(MAXL), _eW = new Float64Array(MAXL);
const _fw = new Float64Array(MAXK * (MAXL + 1));
const _bw = new Float64Array(MAXK * (MAXL + 1));
const _prodF = new Float64Array(MAXL + 1);

export function lineMarginals(line, clue, pin, out) {
  const L = line.length, k = clue.length;
  const W1 = L + 1;
  for (let i = 0; i < L; i++) {
    if (line[i] === FILLED) { _fW[i] = 1; _eW[i] = 0; }
    else if (line[i] === EMPTY) { _fW[i] = 0; _eW[i] = 1; }
    else { const p = pin[i]; _fW[i] = p; _eW[i] = 1 - p; }
  }
  _prodF[0] = 1;
  for (let i = 0; i < L; i++) _prodF[i + 1] = _prodF[i] * _fW[i];
  for (let i = 0; i <= L; i++) _fw[i] = i === 0 ? 1 : _fw[i - 1] * _eW[i - 1];
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, prev = (j - 1) * W1;
    _fw[base] = 0;
    for (let i = 1; i <= L; i++) {
      let v = _fw[base + i - 1] * _eW[i - 1];
      const s = i - len;
      if (s >= 0) {
        let bw2 = 0;
        if (_prodF[s] > 0) bw2 = _prodF[i] / _prodF[s];
        else { bw2 = 1; for (let t = s; t < i; t++) bw2 *= _fW[t]; }
        if (bw2 > 0) {
          if (j === 1) v += _fw[s] * bw2;
          else if (s >= 1) v += _fw[prev + s - 1] * _eW[s - 1] * bw2;
        }
      }
      _fw[base + i] = v;
    }
  }
  const Z = _fw[k * W1 + L];
  if (!(Z > 0)) { for (let i = 0; i < L; i++) out[i] = 0.5; return false; }
  for (let i = L; i >= 0; i--) _bw[k * W1 + i] = i === L ? 1 : _bw[k * W1 + i + 1] * _eW[i];
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W1, next = (j + 1) * W1;
    _bw[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let v = _bw[base + i + 1] * _eW[i];
      const e = i + len;
      if (e <= L) {
        let bw2 = 0;
        if (_prodF[i] > 0) bw2 = _prodF[e] / _prodF[i];
        else { bw2 = 1; for (let t = i; t < e; t++) bw2 *= _fW[t]; }
        if (bw2 > 0) {
          if (j === k - 1) v += bw2 * _bw[k * W1 + e];
          else if (e < L) v += bw2 * _eW[e] * _bw[next + e + 1];
        }
      }
      _bw[base + i] = v;
    }
  }
  for (let c = 0; c < L; c++) {
    let pEmpty = 0;
    for (let j = 0; j <= k; j++) pEmpty += _fw[j * W1 + c] * _eW[c] * _bw[j * W1 + c + 1];
    let p = 1 - pEmpty / Z;
    if (p < 0) p = 0; else if (p > 1) p = 1;
    out[c] = p;
  }
  return true;
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => {
  const q = p < 1e-6 ? 1e-6 : p > 1 - 1e-6 ? 1 - 1e-6 : p;
  return Math.log(q / (1 - q));
};

// ---------- solver: BP + batch decimation + DFS ----------
const BP_SWEEPS_ROOT = 25;
const BP_SWEEPS_NODE = 6;
const RANK_REUSE = 5;
const BATCH_CONF = 0.99;

export function solvePuzzle(puzzle, budget, stats) {
  const { width: W, height: H } = puzzle;
  const N = W * H;
  const counter = { work: 0 };
  const rMsg = new Float64Array(N);
  const cMsg = new Float64Array(N);
  const pin = new Float64Array(Math.max(W, H));
  const marg = new Float64Array(Math.max(W, H));
  const lineBuf = new Int8Array(Math.max(W, H));
  let nodes = 0, batches = 0, singleDec = 0;

  // BP sweeps on the current grid (module-level scratch `grid` passed in).
  function bp(grid, sweeps) {
    for (let s = 0; s < sweeps; s++) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) { lineBuf[x] = grid[y * W + x]; pin[x] = sigmoid(cMsg[y * W + x]); }
        if (!lineMarginals(lineBuf, puzzle.rows[y], pin, marg)) continue;
        counter.work += 2;
        for (let x = 0; x < W; x++) {
          const nl = logit(marg[x]) - cMsg[y * W + x];
          rMsg[y * W + x] = 0.5 * rMsg[y * W + x] + 0.5 * nl;
        }
      }
      for (let x = 0; x < W; x++) {
        for (let y = 0; y < H; y++) { lineBuf[y] = grid[y * W + x]; pin[y] = sigmoid(rMsg[y * W + x]); }
        if (!lineMarginals(lineBuf, puzzle.cols[x], pin, marg)) continue;
        counter.work += 2;
        for (let y = 0; y < H; y++) {
          const nl = logit(marg[y]) - rMsg[y * W + x];
          cMsg[y * W + x] = 0.5 * cMsg[y * W + x] + 0.5 * nl;
        }
      }
      if (counter.work > budget) return;
    }
  }

  // Recursive DFS. `rank` is the parent node's confidence ranking of unknown
  // cells, reused for up to RANK_REUSE levels so one BP run guides several
  // single-cell decisions (each still branched both ways: complete search).
  function rankCells(g) {
    const scored = [];
    for (let i = 0; i < N; i++) {
      if (g[i] !== UNKNOWN) continue;
      const p = sigmoid(rMsg[i] + cMsg[i]);
      scored.push([Math.abs(p - 0.5), i, p >= 0.5 ? FILLED : EMPTY]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored;
  }
  function dfs(g, noBatch, first, rank, rankDepth) {
    if (counter.work > budget) return null;
    nodes++;
    const st = lineSolve(puzzle, g, counter);
    if (st === 'contradiction') return null;
    if (st === 'solved') return g;
    if (counter.work > budget) return null;
    // remember the most-filled partial grid, for the fallback answer
    {
      let filled = 0;
      for (let i = 0; i < N; i++) if (g[i] !== UNKNOWN) filled++;
      if (filled > bestFilled) { bestFilled = filled; bestPartial = g.slice(); }
    }
    let ranking = rank;
    let depth = rankDepth || 0;
    if (!ranking || depth >= RANK_REUSE) {
      bp(g, first ? BP_SWEEPS_ROOT : BP_SWEEPS_NODE);
      if (counter.work > budget) return null;
      ranking = rankCells(g);
      depth = 0;
    }
    // most confident still-unknown cell in the ranking
    let best = -1, bestVal = FILLED;
    const batch = [];
    for (const [cert, cell, val] of ranking) {
      if (g[cell] !== UNKNOWN) continue;
      if (best < 0) { best = cell; bestVal = val; }
      if (cert >= BATCH_CONF - 0.5) batch.push(cell, val);
    }
    if (best < 0) return null;
    if (!noBatch && batch.length >= 4) {
      batches++;
      const g2 = g.slice();
      for (let b = 0; b < batch.length; b += 2) g2[batch[b]] = batch[b + 1];
      const sol = dfs(g2, false, false, null, 0);
      if (sol) return sol;
      if (counter.work > budget) return null;
      return dfs(g, true, false, ranking, depth);
    }
    singleDec++;
    for (const v of [bestVal, bestVal === FILLED ? EMPTY : FILLED]) {
      const g2 = g.slice();
      g2[best] = v;
      const sol = dfs(g2, noBatch, false, ranking, depth + 1);
      if (sol) return sol;
      if (counter.work > budget) return null;
    }
    return null;
  }

  const grid = new Int8Array(N);
  let bestPartial = null;
  let bestFilled = -1;
  const sol = dfs(grid, false, true, null, 0);
  if (stats) {
    stats.work = counter.work; stats.nodes = nodes;
    stats.batches = batches; stats.singleDec = singleDec;
  }
  return { solution: sol, partial: bestPartial ?? grid, work: counter.work };
}

export function verify(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const clueOf = (cells) => {
    const o = []; let r = 0;
    for (const c of cells) { if (c === FILLED) r++; else if (r > 0) { o.push(r); r = 0; } }
    if (r > 0) o.push(r);
    return o;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), puzzle.rows[y])) return false;
  for (let x = 0; x < W; x++) if (!same(clueOf(Array.from({ length: H }, (_, y) => grid[y * W + x])), puzzle.cols[x])) return false;
  return true;
}


// ---------- entry point ----------
// One run answers the whole set within a single work budget (never the
// clock: two executions must write the same bytes). Each puzzle gets a
// share of the remaining budget proportional to its area; whatever a
// puzzle does not spend rolls over to the next ones.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TOTAL_WORK = 800000;

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => {
  const p = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  return { id, puzzle: p, area: p.width * p.height };
});
let remainingWork = TOTAL_WORK;
let remainingArea = puzzles.reduce((a, p) => a + p.area, 0);
for (const { id, puzzle, area } of puzzles) {
  const cap = Math.max(1000, Math.floor((remainingWork * area) / remainingArea));
  remainingArea -= area;
  const { solution, partial, work } = solvePuzzle(puzzle, cap, null);
  remainingWork -= work;
  if (remainingWork < 0) remainingWork = 0;
  const grid = solution ?? partial;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}

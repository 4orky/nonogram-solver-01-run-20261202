// Nonogram solver, third build. Strategy in one paragraph: deduce every
// forced cell with an exact per-line dynamic program, estimate the rest
// with belief propagation whose messages are cavity-corrected, fix the
// cells both directions are sure about in one batch, and finish whatever
// remains with a guided depth-first search. A single work allowance is
// shared by the whole set of puzzles; the program never consults a clock
// and never uses randomness, so two runs write identical output bytes.

export const OPEN = 0;
export const INK = 1;
export const BLANK = 2;

export const parsePuzzleText = (text) => {
  const textLines = text.trim().split('\n');
  const dims = textLines[0].split(' ').map(Number);
  const clueFromLine = (raw) => {
    const trimmed = raw.trim();
    if (trimmed === '0') return [];
    return trimmed.split(/\s+/).map(Number); };
  const rowClues = textLines.slice(1, 1 + dims[1]).map(clueFromLine);
  const colClues = textLines.slice(1 + dims[1], 1 + dims[1] + dims[0]).map(clueFromLine);
  return { width: dims[0], height: dims[1], rows: rowClues, cols: colClues }; };

// Scratch space for the exact line deduction. One boolean deduction of a
// line costs one work unit; the weighted variant further down costs two.
const LINE_CAP = 128;
const BLOCK_CAP = 64;
const blankPrefix = new Int32Array(LINE_CAP + 1);
const inkPrefix = new Int32Array(LINE_CAP + 1);
const reachFwd = new Uint8Array(BLOCK_CAP * (LINE_CAP + 1));
const reachBwd = new Uint8Array(BLOCK_CAP * (LINE_CAP + 2));
const blankFeasible = new Uint8Array(LINE_CAP);
const inkDelta = new Int32Array(LINE_CAP + 1);

export const deduceLine = (cells, clue, verdict) => {
  const span = cells.length;
  const blockCount = clue.length;
  const strideF = span + 1;
  const strideB = span + 2;
  for (let pos = 0; pos < span; pos++) {
    blankPrefix[pos + 1] = blankPrefix[pos] + (cells[pos] === BLANK ? 1 : 0);
    inkPrefix[pos + 1] = inkPrefix[pos] + (cells[pos] === INK ? 1 : 0); }
  const spanHasNoBlank = (from, to) => blankPrefix[to] - blankPrefix[from] === 0;
  const spanHasNoInk = (from, to) => inkPrefix[to] - inkPrefix[from] === 0;
  for (let pos = 0; pos <= span; pos++) reachFwd[pos] = spanHasNoInk(0, pos) ? 1 : 0;
  for (let b = 1; b <= blockCount; b++) {
    const runLen = clue[b - 1];
    const rowBase = b * strideF;
    const prevBase = (b - 1) * strideF;
    reachFwd[rowBase] = 0;
    for (let pos = 1; pos <= span; pos++) {
      let ok = reachFwd[rowBase + pos - 1] === 1 && cells[pos - 1] !== INK;
      const start = pos - runLen;
      if (!ok && start >= 0 && spanHasNoBlank(start, pos)) {
        const viaBlock = b === 1
          ? reachFwd[start] === 1
          : start >= 1 && cells[start - 1] !== INK && reachFwd[prevBase + start - 1] === 1;
        ok = viaBlock; }
      reachFwd[rowBase + pos] = ok ? 1 : 0; } }
  if (reachFwd[blockCount * strideF + span] !== 1) return (false);
  for (let pos = 0; pos <= span; pos++) reachBwd[blockCount * strideB + pos] = spanHasNoInk(pos, span) ? 1 : 0;
  for (let b = blockCount - 1; b >= 0; b--) {
    const runLen = clue[b];
    const rowBase = b * strideB;
    const nextBase = (b + 1) * strideB;
    reachBwd[rowBase + span] = 0;
    for (let pos = span - 1; pos >= 0; pos--) {
      let ok = cells[pos] !== INK && reachBwd[rowBase + pos + 1] === 1;
      const end = pos + runLen;
      if (!ok && end <= span && spanHasNoBlank(pos, end)) {
        const viaBlock = b === blockCount - 1
          ? reachBwd[blockCount * strideB + end] === 1
          : end < span && cells[end] !== INK && reachBwd[nextBase + end + 1] === 1;
        ok = viaBlock; }
      reachBwd[rowBase + pos] = ok ? 1 : 0; } }
  for (let pos = 0; pos < span; pos++) {
    blankFeasible[pos] = 0;
    if (cells[pos] === INK) continue;
    for (let b = 0; b <= blockCount; b++) {
      const joined = reachFwd[b * strideF + pos] === 1 && reachBwd[b * strideB + pos + 1] === 1;
      if (joined) { blankFeasible[pos] = 1; break; } } }
  inkDelta.fill(0, 0, span + 1);
  for (let b = 0; b < blockCount; b++) {
    const runLen = clue[b];
    for (let start = 0; start + runLen <= span; start++) {
      if (!spanHasNoBlank(start, start + runLen)) continue;
      const leftOk = b === 0
        ? reachFwd[start] === 1
        : start >= 1 && cells[start - 1] !== INK && reachFwd[b * strideF + start - 1] === 1;
      if (!leftOk) continue;
      const end = start + runLen;
      const rightOk = b === blockCount - 1
        ? reachBwd[blockCount * strideB + end] === 1
        : end < span && cells[end] !== INK && reachBwd[(b + 1) * strideB + end + 1] === 1;
      if (!rightOk) continue;
      inkDelta[start] += 1;
      inkDelta[end] -= 1; } }
  let running = 0;
  for (let pos = 0; pos < span; pos++) {
    running += inkDelta[pos];
    const mustInk = running > 0;
    const mayBlank = blankFeasible[pos] === 1;
    if (!mustInk && !mayBlank) return (false);
    verdict[pos] = mustInk && mayBlank ? OPEN : mustInk ? INK : BLANK; }
  return (true); };

// Deduction applied to rows and columns in turn until nothing moves.
// Reports 'solved', 'stuck' or 'contradiction' to the caller.
export const propagateLines = (puzzle, grid, meter) => {
  const width = puzzle.width;
  const height = puzzle.height;
  const rowScratch = new Int8Array(width);
  const rowVerdict = new Int8Array(width);
  const colScratch = new Int8Array(height);
  const colVerdict = new Int8Array(height);
  const rowStale = new Uint8Array(height).fill(1);
  const colStale = new Uint8Array(width).fill(1);
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < height; y++) {
      if (rowStale[y] === 0) continue;
      rowStale[y] = 0;
      let openCells = 0;
      for (let x = 0; x < width; x++) {
        rowScratch[x] = grid[y * width + x];
        if (rowScratch[x] === OPEN) openCells += 1; }
      if (openCells === 0) continue;
      if (meter) meter.work += 1;
      if (!deduceLine(rowScratch, puzzle.rows[y], rowVerdict)) return ('contradiction');
      for (let x = 0; x < width; x++) {
        if (rowVerdict[x] !== rowScratch[x]) {
          grid[y * width + x] = rowVerdict[x];
          colStale[x] = 1;
          changed = true; } } }
    for (let x = 0; x < width; x++) {
      if (colStale[x] === 0) continue;
      colStale[x] = 0;
      let openCells = 0;
      for (let y = 0; y < height; y++) {
        colScratch[y] = grid[y * width + x];
        if (colScratch[y] === OPEN) openCells += 1; }
      if (openCells === 0) continue;
      if (meter) meter.work += 1;
      if (!deduceLine(colScratch, puzzle.cols[x], colVerdict)) return ('contradiction');
      for (let y = 0; y < height; y++) {
        if (colVerdict[y] !== colScratch[y]) {
          grid[y * width + x] = colVerdict[y];
          rowStale[y] = 1;
          changed = true; } } } }
  for (let idx = 0; idx < grid.length; idx++) {
    if (grid[idx] === OPEN) return ('stuck'); }
  const complete = gridSatisfies(puzzle, grid);
  return complete ? 'solved' : 'contradiction'; };

export const gridSatisfies = (puzzle, grid) => {
  const width = puzzle.width;
  const height = puzzle.height;
  const clueOfCells = (cells) => {
    const found = [];
    let runLength = 0;
    for (const cell of cells) {
      if (cell === INK) runLength += 1;
      else if (runLength > 0) { found.push(runLength); runLength = 0; } }
    if (runLength > 0) found.push(runLength);
    return found; };
  const cluesMatch = (given, actual) => given.length === actual.length && given.every((n, i) => n === actual[i]);
  for (let y = 0; y < height; y++) {
    const rowCells = grid.subarray(y * width, (y + 1) * width);
    if (!cluesMatch(puzzle.rows[y], clueOfCells(rowCells))) return (false); }
  for (let x = 0; x < width; x++) {
    const colCells = [];
    for (let y = 0; y < height; y++) colCells.push(grid[y * width + x]);
    if (!cluesMatch(puzzle.cols[x], clueOfCells(colCells))) return (false); }
  return (true); };

// Weighted line DP: exact per-cell filled probabilities for one line,
// given an independent prior for every still-open cell of that line.
const inkWeight = new Float64Array(LINE_CAP);
const blankWeight = new Float64Array(LINE_CAP);
const dpFwdW = new Float64Array(BLOCK_CAP * (LINE_CAP + 1));
const dpBwdW = new Float64Array(BLOCK_CAP * (LINE_CAP + 1));
const inkRunProduct = new Float64Array(LINE_CAP + 1);

export const weightedLineBeliefs = (cells, clue, prior, beliefs) => {
  const span = cells.length;
  const blockCount = clue.length;
  const stride = span + 1;
  for (let pos = 0; pos < span; pos++) {
    if (cells[pos] === INK) { inkWeight[pos] = 1; blankWeight[pos] = 0; }
    else if (cells[pos] === BLANK) { inkWeight[pos] = 0; blankWeight[pos] = 1; }
    else { inkWeight[pos] = prior[pos]; blankWeight[pos] = 1 - prior[pos]; } }
  inkRunProduct[0] = 1;
  for (let pos = 0; pos < span; pos++) inkRunProduct[pos + 1] = inkRunProduct[pos] * inkWeight[pos];
  const blockWeight = (from, to) => {
    if (inkRunProduct[from] > 0) return inkRunProduct[to] / inkRunProduct[from];
    let acc = 1;
    for (let t = from; t < to; t++) acc *= inkWeight[t];
    return acc; };
  for (let pos = 0; pos <= span; pos++) dpFwdW[pos] = pos === 0 ? 1 : dpFwdW[pos - 1] * blankWeight[pos - 1];
  for (let b = 1; b <= blockCount; b++) {
    const runLen = clue[b - 1];
    const rowBase = b * stride;
    const prevBase = (b - 1) * stride;
    dpFwdW[rowBase] = 0;
    for (let pos = 1; pos <= span; pos++) {
      let total = dpFwdW[rowBase + pos - 1] * blankWeight[pos - 1];
      const start = pos - runLen;
      if (start >= 0) {
        const bw = blockWeight(start, pos);
        if (bw > 0) {
          if (b === 1) total += dpFwdW[start] * bw;
          else if (start >= 1) total += dpFwdW[prevBase + start - 1] * blankWeight[start - 1] * bw; } }
      dpFwdW[rowBase + pos] = total; } }
  const totalWeight = dpFwdW[blockCount * stride + span];
  if (!(totalWeight > 0)) {
    for (let pos = 0; pos < span; pos++) beliefs[pos] = 0.5;
    return (false); }
  for (let pos = span; pos >= 0; pos--) {
    const topBase = blockCount * stride;
    dpBwdW[topBase + pos] = pos === span ? 1 : dpBwdW[topBase + pos + 1] * blankWeight[pos]; }
  for (let b = blockCount - 1; b >= 0; b--) {
    const runLen = clue[b];
    const rowBase = b * stride;
    const nextBase = (b + 1) * stride;
    dpBwdW[rowBase + span] = 0;
    for (let pos = span - 1; pos >= 0; pos--) {
      let total = dpBwdW[rowBase + pos + 1] * blankWeight[pos];
      const end = pos + runLen;
      if (end <= span) {
        const bw = blockWeight(pos, end);
        if (bw > 0) {
          if (b === blockCount - 1) total += bw * dpBwdW[blockCount * stride + end];
          else if (end < span) total += bw * blankWeight[end] * dpBwdW[nextBase + end + 1]; } }
      dpBwdW[rowBase + pos] = total; } }
  for (let pos = 0; pos < span; pos++) {
    let blankShare = 0;
    for (let b = 0; b <= blockCount; b++) blankShare += dpFwdW[b * stride + pos] * blankWeight[pos] * dpBwdW[b * stride + pos + 1];
    let p = 1 - blankShare / totalWeight;
    if (p < 0) p = 0;
    if (p > 1) p = 1;
    beliefs[pos] = p; }
  return (true); };

const squash = (x) => 1 / (1 + Math.exp(-x));
const unsquash = (p) => {
  const clipped = p < 1e-6 ? 1e-6 : p > 1 - 1e-6 ? 1 - 1e-6 : p;
  return Math.log(clipped / (1 - clipped)); };

// Search driver: belief propagation, batch fixing, guided branching.
const ROOT_SWEEPS = 25;
const NODE_SWEEPS = 6;
const RANK_SPAN = 5;
const BATCH_BAR = 0.99;

export const searchSolution = (puzzle, allowance, stats) => {
  const width = puzzle.width;
  const height = puzzle.height;
  const cellCount = width * height;
  const meter = { work: 0 };
  const rowMsg = new Float64Array(cellCount);
  const colMsg = new Float64Array(cellCount);
  const lineLen = Math.max(width, height);
  const prior = new Float64Array(lineLen);
  const beliefs = new Float64Array(lineLen);
  const lineCells = new Int8Array(lineLen);
  let nodeCount = 0;
  let batchCount = 0;
  let singleCount = 0;
  let bestPartial = null, bestDecided = -1;

  const runBp = (grid, sweeps) => {
    for (let sweep = 0; sweep < sweeps; sweep++) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          lineCells[x] = grid[y * width + x];
          prior[x] = squash(colMsg[y * width + x]); }
        if (!weightedLineBeliefs(lineCells, puzzle.rows[y], prior, beliefs)) continue;
        meter.work += 2;
        for (let x = 0; x < width; x++) {
          const fresh = unsquash(beliefs[x]) - colMsg[y * width + x];
          rowMsg[y * width + x] = 0.5 * rowMsg[y * width + x] + 0.5 * fresh; } }
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          lineCells[y] = grid[y * width + x];
          prior[y] = squash(rowMsg[y * width + x]); }
        if (!weightedLineBeliefs(lineCells, puzzle.cols[x], prior, beliefs)) continue;
        meter.work += 2;
        for (let y = 0; y < height; y++) {
          const fresh = unsquash(beliefs[y]) - rowMsg[y * width + x];
          colMsg[y * width + x] = 0.5 * colMsg[y * width + x] + 0.5 * fresh; } }
      if (meter.work > allowance) return; } };

  const rankOpenCells = (grid) => {
    const scored = new Array();
    for (let idx = 0; idx < cellCount; idx++) {
      if (grid[idx] !== OPEN) continue;
      const p = squash(rowMsg[idx] + colMsg[idx]);
      scored.push({ certainty: Math.abs(p - 0.5), cell: idx, guess: p >= 0.5 ? INK : BLANK }); }
    scored.sort((a, b) => b.certainty - a.certainty);
    return scored; };

  const search = (grid, batchForbidden, isRoot, ranking, rankAge) => {
    if (meter.work > allowance) return null;
    nodeCount += 1;
    const state = propagateLines(puzzle, grid, meter);
    if (state === 'contradiction') return null;
    if (state === 'solved') return grid;
    if (meter.work > allowance) return null;
    let decided = 0;
    for (let idx = 0; idx < cellCount; idx++) {
      if (grid[idx] !== OPEN) decided += 1; }
    if (decided > bestDecided) {
      bestDecided = decided;
      bestPartial = grid.slice(); }
    let activeRanking = ranking;
    let age = rankAge || 0;
    if (!activeRanking || age >= RANK_SPAN) {
      runBp(grid, isRoot ? ROOT_SWEEPS : NODE_SWEEPS);
      if (meter.work > allowance) return null;
      activeRanking = rankOpenCells(grid);
      age = 0; }
    let chosen = -1;
    let chosenValue = INK;
    const batchCells = [];
    for (const entry of activeRanking) {
      if (grid[entry.cell] !== OPEN) continue;
      if (chosen < 0) { chosen = entry.cell; chosenValue = entry.guess; }
      if (entry.certainty >= BATCH_BAR - 0.5) batchCells.push(entry.cell, entry.guess); }
    if (chosen < 0) return null;
    if (!batchForbidden && batchCells.length >= 4) {
      batchCount += 1;
      const branched = grid.slice();
      for (let b = 0; b < batchCells.length; b += 2) branched[batchCells[b]] = batchCells[b + 1];
      const solvedByBatch = search(branched, false, false, null, 0);
      if (solvedByBatch) return solvedByBatch;
      if (meter.work > allowance) return null;
      return search(grid, true, false, activeRanking, age); }
    singleCount += 1;
    const alternatives = [chosenValue, chosenValue === INK ? BLANK : INK];
    for (const value of alternatives) {
      const branched = grid.slice();
      branched[chosen] = value;
      const solved = search(branched, batchForbidden, false, activeRanking, age + 1);
      if (solved) return solved;
      if (meter.work > allowance) return null; }
    return null; };

  const startGrid = new Int8Array(cellCount);
  const found = search(startGrid, false, true, null, 0);
  if (stats != null) {
    stats.work = meter.work;
    stats.nodes = nodeCount;
    stats.batches = batchCount;
    stats.singleDec = singleCount; }
  const fallback = bestPartial ?? startGrid;
  return { solution: found, partial: fallback, work: meter.work }; };

// Entry point. The whole set is answered in one run under one shared
// work allowance: each puzzle is offered a slice of what remains, in
// proportion to its area, and whatever it leaves unspent rolls forward
// to the puzzles after it. A puzzle that exhausts its slice answers
// with the most-decided partial grid it reached, in the same format.
import { mkdirSync as makeDirSync, readdirSync as listEntries, readFileSync as readUtf8, writeFileSync as writeUtf8 } from 'node:fs';
import { join as joinPath } from 'node:path';

const WORK_POOL = 800000;

const renderGrid = (puzzle, grid) => {
  const linesOut = [];
  const heightLimit = puzzle.height;
  for (let y = 0; y < heightLimit; y++) {
    let rowText = '';
    for (let x = 0; x < puzzle.width; x++) rowText += grid[y * puzzle.width + x] === INK ? '#' : '.';
    linesOut.push(rowText); }
  return linesOut.join('\n') + '\n'; };

const inputRoot = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputRoot = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const instanceIds = listEntries(inputRoot).sort();
const jobs = instanceIds.map((id) => {
  const parsed = parsePuzzleText(readUtf8(joinPath(inputRoot, id, 'puzzle.txt'), 'utf8'));
  return { id, puzzle: parsed, area: parsed.width * parsed.height }; });
let workLeft = WORK_POOL;
let areaLeft = jobs.reduce((sum, job) => sum + job.area, 0);
for (const job of jobs) {
  const cap = Math.max(1000, Math.floor((workLeft * job.area) / areaLeft));
  areaLeft -= job.area;
  const outcome = searchSolution(job.puzzle, cap, null);
  workLeft -= outcome.work;
  if (workLeft < 0) workLeft = 0;
  const finalGrid = outcome.solution ?? outcome.partial;
  makeDirSync(joinPath(outputRoot, job.id), { recursive: true });
  writeUtf8(joinPath(outputRoot, job.id, 'solution.txt'), renderGrid(job.puzzle, finalGrid)); }

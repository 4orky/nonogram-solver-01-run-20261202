[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/4orky/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/4orky/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

Built for make.fun's [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty.

One program answers a whole set of 10 nonograms in a single run, inside one
work budget, deterministically: two executions write the same bytes.

## How it solves

- **Exact line solving.** Each row and column is solved exactly by a
  forward/backward dynamic program over its block placements; the solver
  propagates forced cells to a fixed point. Line solving alone cannot
  finish these puzzles (the generator keeps only puzzles it leaves
  unsolved), so the solver searches.
- **Belief propagation.** A factor graph over rows and columns passes
  messages computed by a weighted forward/backward DP per line. The
  factor-to-cell messages divide out the cell's own incoming message
  (cavity correction), which keeps the marginals calibrated instead of
  runaway-confident. After a few damped sweeps each cell has a combined
  filled probability from its row and its column.
- **Batch decimation.** Cells both directions agree on with probability
  >= 0.99 are fixed in one batch, then propagation runs again.
- **BP-guided depth-first search.** Whatever is left is branched on one
  cell at a time, most confident first, likely value first, with full
  backtracking. One belief-propagation run guides several decisions
  (ranking reuse), so the search stays cheap.
- **Work budget, never the clock.** The whole set shares one budget
  counted in line solves (a weighted line DP counts double), handed out
  per puzzle in proportion to its area, unspent budget rolling over. A
  puzzle that runs out of budget answers with its most-filled partial
  grid, still in the stated format. Nothing is read from the clock and
  nothing is random, so the output is byte-identical every run.

## Running it

```shell
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` for every instance. Node 22, standard library
only, no install step.

## Practice score

9 of 10 practice instances solved (900,000); the remaining one answers
with a partial grid. One run takes about 16 seconds on this machine, well
inside the 60-second wall budget.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>

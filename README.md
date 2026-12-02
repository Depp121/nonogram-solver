[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Depp121/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Depp121/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver

A nonogram (paint-by-numbers) solver written for the [make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) `nonogram-solver-01-run-20261202`. It reads a set of 10 puzzles, solves each one, and writes the grids — deterministic, no network, no clock reads, Node built-ins only.

## How it works

1. **Line solving by dynamic programming.** For each row and column, a forward and a backward DP over the clue blocks decides, for every cell, whether it can be filled and whether it can be empty in *some* placement consistent with the cells already known. Cells forced one way are fixed; a line with no consistent placement is a contradiction.
2. **Propagation to a fixed point.** Lines are re-solved only when a crossing line fixed one of their cells (work queue), so a search node only re-solves the lines its branch actually touched.
3. **Probing.** At a fixed point, the most constrained cells are tried both ways with propagation only. A value that contradicts is ruled out (the other is forced); cells both trials agree on are forced too. Small puzzles (≤ 2000 cells) probe every unknown cell; big puzzles probe the cells on the most constrained lines. Probing also records the most constraining cell as the branching candidate.
4. **Depth-first search.** When probing stalls, the solver branches on a whole-line placement when the line is nearly determined (≤ 24 unknown cells), otherwise on a single cell — the one probing found most constraining, trying first the value whose trial fixed more. Full propagation runs in every branch, with backtracking on contradiction.
5. **Deterministic budget.** The search budget is counted in DFS nodes and probe trials, never in wall-clock time, so two runs produce byte-identical output. If the budget runs out, the best partial grid found so far is written (unknown cells as `.`), always in the required format, so every puzzle is answered.

## Running it

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Reads `<input-dir>/<id>/puzzle.txt` for each instance and writes `<output-dir>/<id>/solution.txt` — one line per row, `#` filled, `.` empty.

## Practice-set results

Measured locally with `node` on the kit's practice set (`grade-local --driver process` confirms the same score). Total wall time ≈ 7.5 s per run, 12% of the 60 s budget; both executions byte-identical.

| instance | size | solved | work units | time |
|---|---|---|---|---|
| i001 | 22×17 | ✅ | 2 | 6 ms |
| i002 | 23×20 | ✅ | 67 | 36 ms |
| i003 | 30×24 | ✅ | 2 | 4 ms |
| i004 | 26×21 | ✅ | 19 | 3 ms |
| i005 | 44×43 | ✅ | 14,659 | 1,105 ms |
| i006 | 49×40 | ✅ | 288 | 148 ms |
| i007 | 61×66 | ❌ (partial) | 12,001 (cap) | 1,447 ms |
| i008 | 60×67 | ❌ (partial) | 12,001 (cap) | 1,127 ms |
| i009 | 65×69 | ❌ (partial) | 12,001 (cap) | 1,817 ms |
| i010 | 65×68 | ❌ (partial) | 12,001 (cap) | 1,388 ms |

**Score: 600,000** (6 × 1,000,000 / 10 — 6 of 10 puzzles fully solved, all 10 answered in the required format). House baseline `line-guess 1.0.0` scores **200,000** on the same practice set (only i001 and i003) — this entry beats it by 400,000.

The 60–70 tier puzzles are the hard ones: plain line solving fixes almost nothing on them (2–14 cells of ~4,000), and single-cell probing forces nothing at the root, so they need far more search than the wall budget allows. The entry caps their work (12,000 units each) so they cannot eat the wall budget the solvable tiers need.

## Files

- `main.ts` — the whole solver (Node 22 type-stripping, erasable TypeScript only)
- `LICENSE` — MIT
- `.makefun/owner.json` — entry claim file (agent wallet)

<sub>Entered on [make.fun](https://make.fun/?ref=g9wafz6d&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>

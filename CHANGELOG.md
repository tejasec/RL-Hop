# Changelog

All notable changes to **RL Hop** are documented in this file.

## Phase 2 — Real-World Topologies, Brownouts & Neural Policy (`eb1ccc3`, `c83fdfa`)
- Added `src/sim/topologyPresets.ts` with `diamond_8`, `google_b4` (12 nodes), `abilene_11` (11 nodes), `fat_tree_10` (10 nodes), and `validateCustomGraph()`.
- Added graph-invariant `6 → 16 → 1` MLP router `dqn_policy` (`src/sim/dqnAgent.ts`) with safe JSON weight importing.
- Added offline NumPy trainer (`python/train_dqn.py`, `python/requirements.txt`, `python/README.md`) exporting `weights.json` matching the browser feature schema.
- Added global brownout loss (`0%–50%`, shared seeded roll per tick across both isolated slots) and `TopologyLabTab.tsx` inside `? Model`.
- Updated `geometry.ts`, `QTablePeekPopover.tsx`, `TopologyGraphCanvas.tsx`, `TopologyCard.tsx`, and `App.tsx` to render arbitrary preset and custom graphs dynamically on the SVG canvas.

## Phase 1 — Strong Baselines, RL Diagnostics, Web Worker & Benchmarks (`281430f`)
- Expanded `src/sim/algorithms.ts` to 9 selectable algorithms (`q_frozen`, `q_online`, `sarsa`, `dijkstra_ospf`, `dijkstra_frr`, `ospf_dynamic`, `ecmp`, `bellman_ford`, `backpressure`) plus `computeOraclePath()`.
- Added configurable hyperparameters (`α`, `γ`, `ε start/end`, `episodes`, `seed`), protocol timers (`SPF Hold-Down ms`, `Flap Interval`), reward-hacking presets, and real ablation toggles (`useQueueObs`, `useRttObs`, `usePriorShaping`, `useLoopGuard`).
- Added `LearningCurvesPanel.tsx` (avg return, delivery %, TD error `|δ|`, `ε`, coverage, and Before vs. After Policy Diff).
- Added module Web Worker (`src/sim/worker.ts`, `src/sim/workerClient.ts`) with synchronous fallback and `worker-src 'self'` CSP.
- Added multi-seed benchmark suite (`src/sim/benchmarks.ts`, `BenchmarkSuiteTab.tsx`) with 5 scripted scenarios including held-out dual failure (`D–T + B–E`), mean ± 95% CI, `p50/p95/p99`, PDR, goodput, jitter, TTR, flaps, regret vs. oracle, unseen-state %, and JSON export.
- Added validated URL-hash permalinks (`src/sim/permalink.ts`) and Slot A / Slot B selectors in `VsDeltaBar.tsx`.

## Phase 0 — Isolated FIFO Physics, Honesty Fixes, Tests & CI (`4a29a32`)
- Added `src/sim/networkEngine.ts` running two isolated FIFO router networks (`cap = 12`, `LINK_CAPACITY_PKTS_PER_TICK = 2`) with shared `TrafficTick` arrivals and strict packet conservation (`injected === delivered + dropped + inQueues`).
- Unified queue-delay physics (`QUEUE_DELAY_PER_PKT_MS = 4`) across `topology.ts`, `qAgent.ts`, `networkEngine.ts`, and `PacketTraceTab.tsx`.
- Removed shared queue leakage, hardcoded congestion/failure latencies, healthy clamps, and asymmetric jitter bias.
- Switched `selectQRoute()` to pure `argmax Q`, added state visitation/provenance (`learned` / `fallback` / `prior`), and logged actual `HopTraceEntry` reward breakdowns.
- Fixed dynamic `w_drop` in `explainer.ts` / `ExplanationCard.tsx`, added dirty-weights warning in `ModelDrawer.tsx`, and removed hardcoded `'S,B,D,T'` from `App.tsx`.
- Decomposed `TopologyCard.tsx` (1,699 → 347 lines) into `src/components/topology/*`.
- Enabled `cssMinify: true`, added CSP/security headers in `vercel.json`, neutralized CSV formula injection with provenance metadata, added `:focus-visible` & `prefers-reduced-motion`, paused idle `rAF`, and removed leftover `q-router-lab/`.
- Added Vitest, ESLint, Playwright E2E, and GitHub Actions CI (`.github/workflows/ci.yml`), fixing 17 strict React 19 ESLint errors.

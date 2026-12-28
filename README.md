# RL Hop

**Interactive, browser-based reinforcement-learning vs. classical packet routing sandbox** *(educational & research-prototyping instrument — not a production SDN controller)*.

[![Live Demo](https://img.shields.io/badge/Live_Demo-rl--hop.vercel.app-4A9EFF?style=flat-square)](https://rl-hop.vercel.app)
[![100% Client-Side](https://img.shields.io/badge/100%25_Client--Side-Web_Worker_%2B_No_API_Keys-3FB950?style=flat-square)](#architecture--project-structure)
[![TypeScript](https://img.shields.io/badge/TypeScript-React_19_%2B_Vite-F0F0EC?style=flat-square)](#architecture--project-structure)
[![CI](https://img.shields.io/badge/CI-Vitest_%2B_ESLint_%2B_Playwright-38BDF8?style=flat-square)](#testing--verification)

> **Live Demo:** [https://rl-hop.vercel.app](https://rl-hop.vercel.app)

![RL Hop failover demo — adaptive RL rerouting around broken links while static Dijkstra incurs SPF reconvergence drops](docs/rl-hop-failover.gif)

*(Static high-DPI capture: [docs/rl-hop-failover.png](docs/rl-hop-failover.png))*

---

## Why RL Hop?

Experimenting with adaptive reinforcement-learning routing versus classical OSPF/Dijkstra usually requires spinning up Mininet VMs, configuring virtual switches, and parsing terminal logs. **RL Hop** runs **isolated FIFO packet-level networks** directly in the browser with zero backend servers, zero API keys, and reproducible seeded experiments.

Every algorithm pair receives the **exact same per-tick traffic arrivals** on **separate router buffer instances** (`injected === delivered + dropped + inQueues`), eliminating shared-state leakage and synthetic latency bias.

---

## Key Features

### 10 Selectable Routing Algorithms (Head-to-Head Slot A vs. Slot B)
| Category | ID | Algorithm | What It Demonstrates |
|---|---|---|---|
| **RL** | `q_frozen` | **Q-Learning (Frozen)** | Off-policy tabular Q-learning evaluated at `ε = 0` with pure `argmax Q` |
| **RL** | `q_online` | **Q-Learning (Online)** | Continual live updates from real isolated FIFO transition rewards |
| **RL** | `sarsa` | **SARSA (On-Policy)** | On-policy updates via `Q(s′, a′)` favoring safer margins near congestion |
| **RL** | `dqn_policy` | **DQN Policy (`6→16→1` MLP)** | Graph-invariant neural policy generalizing zero-shot across unseen topologies |
| **Classical** | `dijkstra_ospf` | **Dijkstra (OSPF SPF)** | Static shortest-path routing with configurable SPF hold-down timer (default `4.0 s`) |
| **Classical** | `dijkstra_frr` | **Dijkstra (BFD + FRR)** | Fast-reroute baseline (`250 ms` / 1-tick detection) without congestion awareness |
| **Classical** | `ospf_dynamic` | **Dynamic OSPF** | Recomputes Dijkstra using live queue delays (reveals oscillation under load) |
| **Classical** | `ecmp` | **ECMP** | Round-robin load balancing across exact equal-cost shortest paths |
| **Classical** | `bellman_ford` | **Bellman-Ford / RIP** | Synchronous distance-vector exchange illustrating hop-by-hop reconvergence |
| **Classical** | `backpressure` | **Backpressure Routing** | Non-ML adaptive queue-differential baseline (`ownQ − neighborQ`) |

### Real-World Topologies, Custom Graphs & Stress Scenarios
- **4 built-in presets** rendered dynamically on the SVG canvas with animated packets, clickable links, and node inspection:
  - **Diamond (8 nodes, 13 links)** — default teaching graph (`S → B → D → T` centerline)
  - **Google B4 WAN (12 nodes, 20 links)** — inter-DC WAN with transoceanic paths (`SEA` → `TYO`)
  - **Abilene Backbone (11 nodes, 15 links)** — US Internet2 research backbone (`SEA` → `NYC`)
  - **Leaf-Spine Fat-Tree (10 nodes, 16 links)** — symmetric data-center Clos fabric (`H1` → `H2`)
- **Custom Topology Editor (JSON):** Edit/add/remove nodes and links with live connectivity, delay, and loss-rate validation.
- **Fault & Traffic Controls:** Arbitrary link cuts, **Kill Link D–T**, **Burst `1× / 3×`** cross-traffic, **Flap D–T** (configurable interval), **Brownout Loss `0%–50%`** (identical seeded roll across both isolated networks), `Pause / Step +1 / 0.5×–2×`, `Overlay | Split` views, and **Style ▾** presets.

### RL Diagnostics, Web Worker & Multi-Seed Benchmarks
- **Model Tab (`? Model` → `Model`):** Reward sliders + reward-hacking presets (`Balanced`, `Latency-Obsessed`, `Zero Queue Cost`, `Drop-Indifferent`), dirty-weights warning, hyperparameters (`α`, `γ`, `ε start/end`, `episodes`, `seed`), protocol timers (`SPF ms`, `Flap Interval`), real **ablation toggles** (`Queue obs`, `RTT obs`, `Prior shaping`, `Loop guard`), **Learning Curves** (`Avg Return`, `Delivery Rate`, `TD Error |δ|`, `ε`), visitation coverage, and **Before vs. After Policy Diff**.
- **Packet Trace Tab (`Trace`):** Logged hop-by-hop reward breakdown, honest `argmax Q` vs. `loop guard` labels, state provenance (`learned` / `fallback` / `prior`), and snapshot freeze.
- **Multi-Seed Benchmark Suite (`Benchmarks`):** Runs off the main thread in a bundled **Web Worker** across 5 scripted scenarios (`Nominal 1×`, `Burst 3×`, `Failover D–T`, `Flap D–T`, and `HELD-OUT` `Dual Failure D–T + B–E`) with `3 / 5 / 10` seeds. Reports mean ± 95% CI, `p50 / p95 / p99`, PDR %, goodput, jitter, TTR, route flaps, regret vs. oracle, and unseen-state %, with JSON export.
- **Shareable Permalinks (`Share`) & CSV Export (`Export CSV`):** Encodes active algorithms, failures, congestion, weights, hyperparams, ablations, and timers into validated `#s=...` URL hashes. CSV exports neutralize formula-injection prefixes and record provenance headers (`seed`, `episodes`, reward weights, truncation status).

---

## Offline Python DQN Trainer (Optional — No Live Backend)

Train a graph-invariant `6 → 16 → 1` MLP policy offline and import the exported JSON in **`? Model` → `Topology` → `Import DQN Weights`**:

```bash
cd python
pip install -r requirements.txt
python train_dqn.py --steps 1200 --seed 42 --out sample_weights.json
```

A pre-generated sample file is included at [python/sample_weights.json](python/sample_weights.json).

---

## Architecture & Project Structure

```text
├── .github/workflows/ci.yml        # CI: lint, typecheck, Vitest, build, Playwright E2E
├── e2e/smoke.spec.ts               # Chromium end-to-end tests
├── python/                         # Offline NumPy DQN trainer + sample_weights.json
└── src/
    ├── sim/
    │   ├── topology.ts             # Canonical 8-node graph, link normalizer, unified delay physics
    │   ├── topologyPresets.ts      # Diamond, Google B4, Abilene, Fat-Tree + custom validator
    │   ├── networkEngine.ts        # Isolated FIFO buffers & packet conservation accounting
    │   ├── qAgent.ts               # Tabular Q-learning, SARSA, online updates, ablations, curves
    │   ├── dqnAgent.ts             # 6→16→1 neural policy & safe JSON weight validator
    │   ├── algorithms.ts           # 10-algorithm registry + oracle, ECMP, Bellman-Ford, Backpressure
    │   ├── simulator.ts            # Dual-slot simulation controller & snapshot builder
    │   ├── benchmarks.ts           # Multi-seed suite, CI95, p50/p95/p99, regret vs. oracle
    │   ├── permalink.ts            # Validated URL-hash encoder/decoder
    │   ├── explainer.ts            # Deterministic 3-part natural-language analyzer
    │   ├── benchmarkExport.ts      # Provenance-tagged, formula-safe CSV exporter
    │   ├── worker.ts               # Module Web Worker for training & benchmark sweeps
    │   └── workerClient.ts         # Promise client with synchronous fallback
    └── components/
        ├── topology/               # geometry, NodeShapeGroup, QTablePeekPopover, TopologyGraphCanvas
        ├── TopologyCard.tsx        # Controls bar, Overlay/Split switcher, dynamic SVG host
        ├── TopologyLabTab.tsx      # Presets, brownout loss slider, custom JSON editor, DQN loader
        ├── BenchmarkSuiteTab.tsx   # Multi-seed suite UI & JSON export
        ├── LearningCurvesPanel.tsx # Return, delivery, TD error, ε charts & policy diff
        ├── ModelDrawer.tsx         # 5-tab deep-dive drawer shell
        ├── PacketTraceTab.tsx      # Logged hop-by-hop reward trace + snapshot freeze
        ├── ExplanationCard.tsx     # Decision feed with inline graph hover sync
        ├── VsDeltaBar.tsx          # Slot A vs. Slot B selectors, oracle readout, sparklines
        ├── MetricCard.tsx          # Adaptive telemetry cards & SPF countdown badges
        ├── RealWorldTab.tsx        # OSPF/IS-IS, SDN + INT, and scaling reference
        ├── StyleMenu.tsx           # Visual style & Calm Mode presets
        └── InfoTooltip.tsx         # Viewport-clamped universal hover guides
```

---

## Quick Start

```bash
git clone https://github.com/tejasec/RL-Hop.git
cd RL-Hop
npm install
npm run dev
```

## Testing & Verification

```bash
npm run lint           # ESLint (flat config)
npm run typecheck      # TypeScript strict check
npm test               # Vitest unit, invariant & component tests
npm run test:coverage  # V8 coverage report across src/sim/
npm run build          # Production build (cssMinify + bundled Web Worker)
npm run test:e2e       # Playwright Chromium end-to-end suite
```

---

## Security & Accessibility

- Strict HTTP security headers and CSP (including `worker-src 'self'`) configured in [vercel.json](vercel.json).
- CSV formula-injection neutralization on string fields in `src/sim/benchmarkExport.ts`.
- Strict URL-hash and custom JSON validation with safe allowlists and bounds.
- Global `:focus-visible` outlines and `@media (prefers-reduced-motion: reduce)` support; SVG `requestAnimationFrame` pauses automatically when paused, hidden, or reduced-motion is enabled.

---

## References

- Boyan, J. A., & Littman, M. L. (1994). *Packet Routing in Dynamically Changing Networks: A Reinforcement Learning Approach*. NIPS.
- Moy, J. (1998). *OSPF Version 2* (IETF RFC 2328) — Link-State Advertisements & SPF reconvergence.
- Valadarsky, A., Schapira, M., Shahaf, D., & Tamar, A. (2017). *Learning to Route*. ACM HotNets.

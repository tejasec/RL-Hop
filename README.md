# RL Hop

**Interactive, browser-based Q-Routing vs. Dijkstra packet routing & congestion control sandbox** *(educational instrument — not a production SDN controller)*.

[![Live Demo](https://img.shields.io/badge/Live_Demo-rl--hop.vercel.app-4A9EFF?style=flat-square)](https://rl-hop.vercel.app)
[![100% Client-Side](https://img.shields.io/badge/100%25_Client--Side-No_API_Keys_Required-3FB950?style=flat-square)](#architecture--project-structure)
[![TypeScript](https://img.shields.io/badge/TypeScript-React_19_+_Vite-F0F0EC?style=flat-square)](#architecture--project-structure)
[![Tailwind CSS](https://img.shields.io/badge/Styling-Tailwind_CSS-38BDF8?style=flat-square)](#architecture--project-structure)

> **Live Demo:** [https://rl-hop.vercel.app](https://rl-hop.vercel.app)

![RL Hop failover demo — Q-learning rerouting cleanly around broken D–T while Dijkstra spikes in latency and drops packets](docs/rl-hop-failover.gif)

*(Static high-DPI capture: [docs/rl-hop-failover.png](docs/rl-hop-failover.png))*

---

## Problem & Real-World Value

Experimenting with adaptive reinforcement-learning routing versus classical OSPF/Dijkstra usually requires spinning up heavy Mininet VMs, configuring virtual switches, and parsing dense terminal logs. Even then, students rarely get immediate visual proof of how local queue feedback differs from a global link-state recompute.

**RL Hop** turns that workflow into a zero-setup visual instrument for CS students, educators, and systems engineers. Every router's local Q-table, Dijkstra's `4.0s` SPF reconvergence timer, congestion bursts, and CSV telemetry run deterministically in the browser with zero backend servers or external API keys.

---

## Interactive Features (What You Can Try in 60 Seconds)

- **Arbitrary Link Failures & Quick Preset:** Click any of the 13 edges in the 8-router graph to sever or restore it, or click **Kill Link D–T** to trigger instant failover.
- **Live Side-by-Side Telemetry:** Watch the **VS Delta Bar** (`Latency Delta`, `Drops Prevented`, 25-tick dual-line sparklines), 4-state outer queue rings (`empty`, `low`, `med`, `high`), and rolling `σ` standard deviation.
- **Router Q-Table Peek:** Click any router node (`S`–`T`) to inspect its live buffer occupancy (`0–12`), queue bucket, and candidate next-hop Q-values (`★` marks the active next hop).
- **Deterministic Real-Time Explanation Feed:** The **why it rerouted** feed explains every transition (`What changed` → `Mechanism` → `Learner takeaway`) with interactive inline chips that highlight nodes, links, and routes directly on the topology SVG.
- **Congestion Burst (`1× / 3×`), Link Flapping (`Flap D–T`) & Playback:** Test soft congestion avoidance, `1.5s` flapping stress, `Pause / Step +1 / 0.5×–2×`, `Overlay | Split` views, `Style ▾` presets, and the 3-tab **`? Model`** drawer (`Model & Rewards` live sliders, `Packet Trace` hop anatomy, `Real-World Systems`).
- **One-Click Benchmark Export:** Download `rl-hop-benchmark-*.csv` with `#` metadata summary headers and explicit event markers.

---

## How It Works

### Topology & Local Observability
The network models an 8-router diamond topology (`S`, `A`, `B`, `C`, `E`, `D`, `F`, `T`) with 13 undirected links (`S → B → D → T` is the unique lowest-cost healthy centerline at `46 ms`). Each router observes only its local neighborhood—never the global graph:
- **Own queue length:** 4 discrete buckets over buffer capacity `12` (`empty`: `0`, `low`: `1–3`, `med`: `4–7`, `high`: `8+`)
- **Neighbor state:** candidate next-hop queue buckets, binary link state (`up` / `down`), and discretized link RTT (`fast` / `ok` / `slow`)

### Q-Learning Formulation
- **State space:** Local observation tuple `(ownQueueBucket, neighborQueueBuckets, neighborLinkUp, neighborLatencyBucket)` per router.
- **Action space:** Candidate up-link next-hop neighbors at the current router (enforcing `maxHops = 6` TTL and anti-ping-pong loop prevention).
- **Reward function:** Per-packet reward using strictly positive weight magnitudes so `w_drop >> w_latency > w_queue`:

```text
r = + w_deliver * 1[delivered]
    - w_latency * (latency_ms / latency_max_ms)
    - w_drop    * 1[dropped]
    - w_queue   * (queue_occupancy / queue_capacity)
```

| Weight | Default | Role |
|---|---:|---|
| `w_deliver` | `10.0` | Primary incentive for successful delivery to `T` |
| `w_latency` | `2.0` | Penalizes slow hops and queued paths |
| `w_drop` | `50.0` | Dominant penalty to avoid dropped packets and dead links |
| `w_queue` | `0.5` | Discourages buffer saturation |

- **Training & evaluation setup:** Seeded Mulberry32 curriculum (`1,500` episodes, `α = 0.1`, `γ = 0.9`, `ε` decaying `0.30 → 0.05`) across 40% healthy topologies and 60% single-link failures + congestion bursts, evaluated frozen (`ε = 0`) during live ticks. Use **`? Model` → `Model & Rewards`** to tune weights and re-train in `< 100 ms`.
- **Fair Baseline Design:** Dijkstra models a realistic `4.0s` (`16`-tick) OSPF/SPF reconvergence delay whenever an active path link breaks, rather than instantaneous global teleportation.
- **Deterministic Explainer:** `src/sim/explainer.ts` inspects live simulation state locally with zero external LLM or API dependencies.

---

## Data Export (`rl-hop-benchmark-*.csv`)

Click **Export CSV** to download up to `2,000` ticks prefixed with `#` summary metadata comments (`exported_at`, `samples`, `q_avg_latency_ms`, `dijkstra_avg_latency_ms`, `q_latency_std_ms`, `dijkstra_latency_std_ms`, `q_total_drops`, `dijkstra_total_drops`).

### Column Schema

| Column | Type / Values | Description |
|---|---|---|
| `tick`, `elapsed_ms` | `int` | Simulation step index and elapsed time (`250 ms`/tick) |
| `event` | `string` | Transition marker (`KILL_LINK:D-T`, `RESTORE_LINK:D-T`, `FLAP_START:D-T`, `CONGESTION_BURST:3x`, `RESET`, or empty) |
| `failed_links` | `string` | Semicolon-separated list of down links (or `none`) |
| `congestion_multiplier` | `1 \| 3` | Active centerline traffic multiplier |
| `q_route`, `dijkstra_route` | `string` | Active paths (`S->B->E->T`, `S->B->D->T`, or `none`) |
| `q_latency_ms`, `dijkstra_latency_ms` | `int` | Live end-to-end latency in ms |
| `latency_delta_ms` | `int` | `dijkstra_latency_ms - q_latency_ms` |
| `q_latency_std_ms`, `dijkstra_latency_std_ms` | `float` | Rolling 25-tick latency standard deviation |
| `q_drops_total`, `dijkstra_drops_total` | `int` | Cumulative packet drops |
| `dijkstra_spf_state` | `converged \| reconverging` | Makes the `4.0s` SPF reconvergence window directly measurable |
| `max_queue_bucket` | `empty \| low \| med \| high` | Highest router buffer state on that tick |

**Example Use (Excel, Google Sheets, or Python):**

```python
import pandas as pd
df = pd.read_csv("rl-hop-benchmark-2026-12-08.csv", comment="#")
df.plot(x="elapsed_ms", y=["q_latency_ms", "dijkstra_latency_ms"])
```

---

## Architecture & Project Structure

- **Tech Stack:** TypeScript, React 19, Vite, Tailwind CSS, inline SVG (`getPointAtLength()`), and a client-side `250 ms` simulation loop.

```text
src/
├── sim/
│   ├── topology.ts         # Canonical 8-node graph, link ID normalizer, 4 queue buckets, BFS reachability
│   ├── qAgent.ts           # Local-view Q-table, reward function, seeded 1500-episode trainer
│   ├── simulator.ts        # 250ms tick engine, 4s Dijkstra SPF timer, burst & 1.5s flapping
│   ├── explainer.ts        # Deterministic 3-part natural-language state analyzer
│   └── benchmarkExport.ts  # Rolling 2000-tick CSV formatter & Blob downloader
├── components/
│   ├── TopologyCard.tsx    # Interactive SVG (Overlay/Split, node shapes, edge styles, Q-Table Peek)
│   ├── ExplanationCard.tsx # Timestamped decision feed with inline graph hover sync
│   ├── VsDeltaBar.tsx      # Head-to-head delta strip + synced 25-tick dual-line sparkline
│   ├── MetricCard.tsx      # Telemetry cards with 25-tick sparklines & SPF countdown badges
│   ├── ModelDrawer.tsx     # 3-tab deep-dive drawer shell
│   ├── PacketTraceTab.tsx  # 5-stage hop-by-hop packet anatomy + Freeze Snapshot
│   ├── RealWorldTab.tsx    # OSPF/IS-IS, SDN + INT telemetry, and scaling reference
│   ├── StyleMenu.tsx       # Visual style & Calm Mode presets
│   └── InfoTooltip.tsx     # Viewport-clamped universal hover guides
└── App.tsx
```

---

## Quick Start (Local Development)

**Prerequisites:** Node.js 18+

```bash
git clone https://github.com/tejasec/RL-Hop.git
cd RL-Hop
npm install
npm run dev
```

---

## Limitations & Roadmap

### Honest Scope Note
Tabular Q-learning hits a combinatorial state-space ceiling beyond roughly 10 routers as per-neighbor queue and RTT tuples expand exponentially. **RL Hop** is intentionally scoped as an interactive educational and prototyping sandbox rather than a production SDN controller.

### Phased Roadmap

| Phase | Focus | Status / Planned Additions |
|---|---|---|
| **Phase 1** | Additional Routing Baselines | ECMP, Bellman-Ford, Congestion-Aware OSPF, SARSA, Backpressure |
| **Phase 2** | Scaling Beyond Tables | Live reward-shaping sliders *(implemented in `? Model`)*; Browser DQN via ONNX / TF.js |
| **Phase 3** | Chaos & Traffic Scenarios | `3×` congestion bursts & `1.5s` link flapping *(implemented)*; brownouts & multi-flow traffic |
| **Phase 4** | Custom Topologies | Interactive topology editor & real-world presets (Google B4, Leaf-Spine Fat-Tree) |

---

## References

- Boyan, J. A., & Littman, M. L. (1994). *Packet Routing in Dynamically Changing Networks: A Reinforcement Learning Approach*. Advances in Neural Information Processing Systems (NIPS).
- Moy, J. (1998). *OSPF Version 2* (IETF RFC 2328) — Link-State Advertisements & SPF reconvergence.
- Valadarsky, A., Schapira, M., Shahaf, D., & Tamar, A. (2017). *Learning to Route*. ACM HotNets.

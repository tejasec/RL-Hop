import { DEFAULT_DQN_WEIGHTS, selectDqnRoute } from './dqnAgent';
import { TOPOLOGY_PRESETS } from './topologyPresets';
import {
  BellmanFordState,
  RoutingAlgorithmId,
  computeBackpressureRoute,
  computeEcmpPaths,
  computeOraclePath,
  createBellmanFordState,
  stepBellmanFord,
} from './algorithms';
import {
  createNetworkInstance,
  createTrafficTick,
  getPrimaryConservation,
  getQueueLengths,
  stepIsolatedNetwork,
} from './networkEngine';
import {
  AgentAblations,
  AgentHyperparams,
  DEFAULT_ABLATIONS,
  DEFAULT_HYPERPARAMS,
  DEFAULT_REWARD_WEIGHTS,
  MAX_LATENCY_SCALE_MS,
  QTable,
  RewardWeights,
  cloneQTable,
  onlineUpdateQTable,
  selectQRoute,
  trainAgentTable,
} from './qAgent';
import { NodeId, SpfState, getEdgeBetween } from './topology';

export const BENCHMARK_TICK_MS = 250;

export interface MetricSummary {
  mean: number;
  std: number;
  ci95: number;
  min: number;
  max: number;
}

export interface BenchmarkScenarioSpec {
  id:
    | 'nominal_1x'
    | 'burst_3x'
    | 'failover_dt'
    | 'flap_dt'
    | 'dual_cascade_heldout';
  label: string;
  heldOut: boolean;
  ticks: number;
  description: string;
}

export const BENCHMARK_SCENARIOS: BenchmarkScenarioSpec[] = [
  {
    id: 'nominal_1x',
    label: 'Nominal (1×)',
    heldOut: false,
    ticks: 24,
    description: 'Healthy 8-node graph with steady 1× primary traffic.',
  },
  {
    id: 'burst_3x',
    label: 'Burst (3×)',
    heldOut: false,
    ticks: 32,
    description: 'Injects 3× cross-traffic on D→T at tick 4 while all links stay up.',
  },
  {
    id: 'failover_dt',
    label: 'Failover D–T',
    heldOut: false,
    ticks: 36,
    description: 'Severs D–T at tick 4; measures recovery time (TTR) and drops.',
  },
  {
    id: 'flap_dt',
    label: 'Flap D–T (1.5s)',
    heldOut: false,
    ticks: 40,
    description: 'Toggles D–T up/down every 6 ticks to stress SPF timers.',
  },
  {
    id: 'dual_cascade_heldout',
    label: 'Dual Failure (Held-Out)',
    heldOut: true,
    ticks: 36,
    description: 'Severs D–T + B–E simultaneously at tick 4 (unseen during single-link training).',
  },
];

export interface AlgoScenarioStats {
  avgLatencyMs: MetricSummary;
  p50Ms: MetricSummary;
  p95Ms: MetricSummary;
  p99Ms: MetricSummary;
  pdrPct: MetricSummary;
  goodputPerTick: MetricSummary;
  jitterMs: MetricSummary;
  ttrMs: MetricSummary;
  flapCount: MetricSummary;
  regretVsOracleMs: MetricSummary;
  unseenStatePct: MetricSummary;
}

export interface ScenarioBenchmarkResult {
  scenario: BenchmarkScenarioSpec;
  algoA: AlgoScenarioStats;
  algoB: AlgoScenarioStats;
}

export interface BenchmarkSuiteInput {
  algoA: RoutingAlgorithmId;
  algoB: RoutingAlgorithmId;
  weights: RewardWeights;
  hyperparams: AgentHyperparams;
  ablations: AgentAblations;
  seeds: number;
  spfMs: number;
  flapIntervalTicks?: number;
}

export interface BenchmarkSuiteReport {
  generatedAt: string;
  algoA: RoutingAlgorithmId;
  algoB: RoutingAlgorithmId;
  seeds: number;
  baseSeed: number;
  spfMs: number;
  weights: RewardWeights;
  hyperparams: AgentHyperparams;
  ablations: AgentAblations;
  durationMs: number;
  scenarios: ScenarioBenchmarkResult[];
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Number(sorted[rank].toFixed(2));
}

export function meanStdCi95(values: number[]): MetricSummary {
  if (values.length === 0) return { mean: 0, std: 0, ci95: 0, min: 0, max: 0 };
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance =
    n > 1 ? values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (n - 1) : 0;
  const std = Math.sqrt(variance);
  const ci95 = n > 1 ? 1.96 * (std / Math.sqrt(n)) : 0;
  return {
    mean: Number(mean.toFixed(2)),
    std: Number(std.toFixed(2)),
    ci95: Number(ci95.toFixed(2)),
    min: Number(Math.min(...values).toFixed(2)),
    max: Number(Math.max(...values).toFixed(2)),
  };
}

export function computeJitter(latencies: number[]): number {
  if (latencies.length <= 1) return 0;
  let sum = 0;
  for (let i = 1; i < latencies.length; i++) {
    sum += Math.abs(latencies[i] - latencies[i - 1]);
  }
  return Number((sum / (latencies.length - 1)).toFixed(2));
}

export function countRouteFlaps(routes: string[]): number {
  let flips = 0;
  for (let i = 1; i < routes.length; i++) {
    if (routes[i] !== routes[i - 1]) flips += 1;
  }
  return flips;
}

interface SingleRunMetrics {
  avgLatencyMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  pdrPct: number;
  goodputPerTick: number;
  jitterMs: number;
  ttrMs: number;
  flapCount: number;
  regretVsOracleMs: number;
  unseenStatePct: number;
}

interface RunnerState {
  algo: RoutingAlgorithmId;
  qTable: QTable;
  net: ReturnType<typeof createNetworkInstance>;
  bf: BellmanFordState;
  route: NodeId[];
  spfState: SpfState;
  spfRemainingMs: number;
  latencies: number[];
  routes: string[];
  regrets: number[];
  seenLookups: number;
  unseenLookups: number;
  firstDropTick: number | null;
  recoveredTick: number | null;
}

function findStalled(path: NodeId[], failed: Set<string>): boolean {
  for (let i = 0; i < path.length - 1; i++) {
    const e = getEdgeBetween(path[i], path[i + 1]);
    if (e && failed.has(e.id)) return true;
  }
  return false;
}

function createRunner(
  algo: RoutingAlgorithmId,
  qBase: QTable,
  sarsaBase: QTable
): RunnerState {
  const qTable =
    algo === 'sarsa'
      ? cloneQTable(sarsaBase)
      : cloneQTable(qBase);
  let bf = createBellmanFordState();
  for (let i = 0; i < 6; i++) {
    bf = stepBellmanFord(bf, new Set());
  }
  return {
    algo,
    qTable,
    net: createNetworkInstance(46),
    bf,
    route: ['S', 'B', 'D', 'T'],
    spfState: 'converged',
    spfRemainingMs: 0,
    latencies: [],
    routes: [],
    regrets: [],
    seenLookups: 0,
    unseenLookups: 0,
    firstDropTick: null,
    recoveredTick: null,
  };
}

function stepRunner(
  r: RunnerState,
  failed: Set<string>,
  congestionMultiplier: number,
  tick: number,
  spfMs: number
): void {
  const queues = getQueueLengths(r.net);
  const oracle = computeOraclePath('S', 'T', failed, queues);
  const traffic = createTrafficTick(congestionMultiplier);
  let nextRoute: NodeId[] = r.route;
  let hopTrace: ReturnType<typeof selectQRoute>['hopTrace'] = [];

  if (r.algo === 'dqn_policy') {
    nextRoute = selectDqnRoute(
      TOPOLOGY_PRESETS.diamond_8,
      DEFAULT_DQN_WEIGHTS,
      queues,
      failed,
      0
    ).route as NodeId[];
  } else if (r.algo === 'q_frozen' || r.algo === 'q_online' || r.algo === 'sarsa') {
    const res = selectQRoute(r.qTable, queues, failed);
    nextRoute = res.route;
    hopTrace = res.hopTrace;
    for (const h of hopTrace) {
      r.seenLookups += 1;
      if (h.stateSource !== 'learned') r.unseenLookups += 1;
    }
  } else if (r.algo === 'dijkstra_ospf' || r.algo === 'dijkstra_frr') {
    const effectiveSpf = r.algo === 'dijkstra_frr' ? BENCHMARK_TICK_MS : spfMs;
    if (findStalled(r.route, failed) && r.spfState !== 'reconverging') {
      r.spfState = 'reconverging';
      r.spfRemainingMs = effectiveSpf;
    }
    if (r.spfState === 'reconverging') {
      r.spfRemainingMs = Math.max(0, r.spfRemainingMs - BENCHMARK_TICK_MS);
      if (r.spfRemainingMs === 0) {
        r.spfState = 'converged';
        nextRoute = computeOraclePath('S', 'T', failed, {
          S: 0,
          A: 0,
          B: 0,
          C: 0,
          D: 0,
          E: 0,
          F: 0,
          T: 0,
        }).path;
      }
    } else if (r.route.length === 0 || failed.size === 0) {
      nextRoute = computeOraclePath('S', 'T', failed, {
        S: 0,
        A: 0,
        B: 0,
        C: 0,
        D: 0,
        E: 0,
        F: 0,
        T: 0,
      }).path;
    }
  } else if (r.algo === 'ospf_dynamic') {
    nextRoute = oracle.path;
  } else if (r.algo === 'ecmp') {
    const paths = computeEcmpPaths('S', 'T', failed);
    nextRoute = paths.length > 0 ? paths[tick % paths.length] : [];
  } else if (r.algo === 'bellman_ford') {
    r.bf = stepBellmanFord(r.bf, failed);
    nextRoute = r.bf.route;
  } else if (r.algo === 'backpressure') {
    nextRoute = computeBackpressureRoute(queues, failed);
  }

  r.route = nextRoute;
  const step = stepIsolatedNetwork(
    r.net,
    nextRoute,
    failed,
    traffic,
    tick,
    MAX_LATENCY_SCALE_MS
  );

  if (r.algo === 'q_online' && hopTrace.length > 0) {
    onlineUpdateQTable(r.qTable, hopTrace, failed);
  }

  r.latencies.push(step.latencyMs);
  r.routes.push(nextRoute.join('->') || 'none');
  const oracleLat = oracle.reachable ? oracle.latencyMs : MAX_LATENCY_SCALE_MS;
  r.regrets.push(Math.max(0, step.latencyMs - oracleLat));

  if (step.droppedPrimary > 0 && r.firstDropTick === null) {
    r.firstDropTick = tick;
  } else if (
    r.firstDropTick !== null &&
    r.recoveredTick === null &&
    step.deliveredPrimary > 0 &&
    step.droppedPrimary === 0
  ) {
    r.recoveredTick = tick;
  }
}

function finalizeRunner(r: RunnerState, ticks: number): SingleRunMetrics {
  const c = getPrimaryConservation(r.net);
  const avgLat =
    r.latencies.length > 0
      ? r.latencies.reduce((a, b) => a + b, 0) / r.latencies.length
      : 0;
  const regret =
    r.regrets.length > 0 ? r.regrets.reduce((a, b) => a + b, 0) / r.regrets.length : 0;
  const ttrMs =
    r.firstDropTick === null
      ? 0
      : r.recoveredTick === null
        ? (ticks - r.firstDropTick) * BENCHMARK_TICK_MS
        : (r.recoveredTick - r.firstDropTick) * BENCHMARK_TICK_MS;
  const pdrPct = c.injected > 0 ? (c.delivered / c.injected) * 100 : 100;

  return {
    avgLatencyMs: Number(avgLat.toFixed(2)),
    p50Ms: percentile(r.latencies, 50),
    p95Ms: percentile(r.latencies, 95),
    p99Ms: percentile(r.latencies, 99),
    pdrPct: Number(pdrPct.toFixed(2)),
    goodputPerTick: Number((c.delivered / Math.max(1, ticks)).toFixed(3)),
    jitterMs: computeJitter(r.latencies),
    ttrMs,
    flapCount: countRouteFlaps(r.routes),
    regretVsOracleMs: Number(regret.toFixed(2)),
    unseenStatePct:
      r.seenLookups > 0 ? Number(((r.unseenLookups / r.seenLookups) * 100).toFixed(1)) : 0,
  };
}

function aggregateRuns(runs: SingleRunMetrics[]): AlgoScenarioStats {
  return {
    avgLatencyMs: meanStdCi95(runs.map((x) => x.avgLatencyMs)),
    p50Ms: meanStdCi95(runs.map((x) => x.p50Ms)),
    p95Ms: meanStdCi95(runs.map((x) => x.p95Ms)),
    p99Ms: meanStdCi95(runs.map((x) => x.p99Ms)),
    pdrPct: meanStdCi95(runs.map((x) => x.pdrPct)),
    goodputPerTick: meanStdCi95(runs.map((x) => x.goodputPerTick)),
    jitterMs: meanStdCi95(runs.map((x) => x.jitterMs)),
    ttrMs: meanStdCi95(runs.map((x) => x.ttrMs)),
    flapCount: meanStdCi95(runs.map((x) => x.flapCount)),
    regretVsOracleMs: meanStdCi95(runs.map((x) => x.regretVsOracleMs)),
    unseenStatePct: meanStdCi95(runs.map((x) => x.unseenStatePct)),
  };
}

export function runBenchmarkSuite(input: BenchmarkSuiteInput): BenchmarkSuiteReport {
  const t0 = performance.now();
  const safeSeeds = Math.max(1, Math.min(30, Math.round(input.seeds)));
  const flapInterval = Math.max(2, Math.round(input.flapIntervalTicks ?? 6));
  const weights = input.weights ?? DEFAULT_REWARD_WEIGHTS;
  const hyperparams = input.hyperparams ?? DEFAULT_HYPERPARAMS;
  const ablations = input.ablations ?? DEFAULT_ABLATIONS;

  const qTables: QTable[] = [];
  const sarsaTables: QTable[] = [];
  for (let s = 0; s < safeSeeds; s++) {
    const seed = hyperparams.seed + s;
    qTables.push(trainAgentTable(weights, { ...hyperparams, seed }, ablations, 'q').qTable);
    if (input.algoA === 'sarsa' || input.algoB === 'sarsa') {
      sarsaTables.push(
        trainAgentTable(weights, { ...hyperparams, seed }, ablations, 'sarsa').qTable
      );
    } else {
      sarsaTables.push(qTables[s]);
    }
  }

  const scenarios: ScenarioBenchmarkResult[] = BENCHMARK_SCENARIOS.map((spec) => {
    const runsA: SingleRunMetrics[] = [];
    const runsB: SingleRunMetrics[] = [];

    for (let s = 0; s < safeSeeds; s++) {
      const rA = createRunner(input.algoA, qTables[s], sarsaTables[s]);
      const rB = createRunner(input.algoB, qTables[s], sarsaTables[s]);

      for (let tick = 1; tick <= spec.ticks; tick++) {
        const failed = new Set<string>();
        let congestion = 1;

        if (spec.id === 'burst_3x' && tick >= 4) {
          congestion = 3;
        } else if (spec.id === 'failover_dt' && tick >= 4) {
          failed.add('D-T');
        } else if (spec.id === 'flap_dt' && tick >= 4) {
          if (Math.floor((tick - 4) / flapInterval) % 2 === 0) {
            failed.add('D-T');
          }
        } else if (spec.id === 'dual_cascade_heldout' && tick >= 4) {
          failed.add('D-T');
          failed.add('B-E');
        }

        stepRunner(rA, failed, congestion, tick, input.spfMs);
        stepRunner(rB, failed, congestion, tick, input.spfMs);
      }

      runsA.push(finalizeRunner(rA, spec.ticks));
      runsB.push(finalizeRunner(rB, spec.ticks));
    }

    return {
      scenario: spec,
      algoA: aggregateRuns(runsA),
      algoB: aggregateRuns(runsB),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    algoA: input.algoA,
    algoB: input.algoB,
    seeds: safeSeeds,
    baseSeed: hyperparams.seed,
    spfMs: input.spfMs,
    weights: { ...weights },
    hyperparams: { ...hyperparams },
    ablations: { ...ablations },
    durationMs: Number((performance.now() - t0).toFixed(2)),
    scenarios,
  };
}

export function buildBenchmarkJsonReport(report: BenchmarkSuiteReport): string {
  return JSON.stringify(report, null, 2);
}

export function downloadBenchmarkJson(report: BenchmarkSuiteReport): void {
  const json = buildBenchmarkJsonReport(report);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = url;
  a.download = `rl-hop-suite-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

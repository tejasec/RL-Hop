import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_META,
  RoutingAlgorithmId,
  computeBackpressureRoute,
  computeEcmpPaths,
  computeOraclePath,
  createBellmanFordState,
  stepBellmanFord,
} from '../algorithms';
import {
  DEFAULT_ABLATIONS,
  DEFAULT_HYPERPARAMS,
  DEFAULT_REWARD_WEIGHTS,
  computePolicyDiff,
  onlineUpdateQTable,
  selectQRoute,
  trainAgentTable,
} from '../qAgent';
import {
  BENCHMARK_SCENARIOS,
  meanStdCi95,
  percentile,
  runBenchmarkSuite,
} from '../benchmarks';
import { decodeScenarioHash, encodeScenarioHash } from '../permalink';
import {
  createSimulation,
  setAlgorithmSlots,
  setTimingConfig,
  stepSimulation,
  toggleLinkFailure,
} from '../simulator';

describe('Phase 1 routing algorithms & baselines', () => {
  it('registers all 9 algorithms including strong classical and RL variants', () => {
    const ids = Object.keys(ALGORITHM_META) as RoutingAlgorithmId[];
    expect(ids).toEqual(
      expect.arrayContaining([
        'q_frozen',
        'q_online',
        'sarsa',
        'dijkstra_ospf',
        'dijkstra_frr',
        'ospf_dynamic',
        'ecmp',
        'bellman_ford',
        'backpressure',
      ])
    );
  });

  it('computes oracle queue-aware shortest path and ECMP equal-cost sets', () => {
    const healthyQueues = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, T: 0 };
    const congestedD = { ...healthyQueues, D: 10 };

    const oracleHealthy = computeOraclePath('S', 'T', new Set(), healthyQueues);
    const oracleCongested = computeOraclePath('S', 'T', new Set(), congestedD);
    expect(oracleHealthy.path).toEqual(['S', 'B', 'D', 'T']);
    expect(oracleCongested.path).not.toContain('D');
    expect(oracleCongested.latencyMs).toBeLessThan(
      oracleHealthy.latencyMs + 10 * 4
    );

    const ecmp = computeEcmpPaths('S', 'T', new Set());
    expect(ecmp.length).toBeGreaterThanOrEqual(1);
    expect(ecmp[0][0]).toBe('S');
    expect(ecmp[0][ecmp[0].length - 1]).toBe('T');
  });

  it('routes Backpressure away from congested neighbor D toward emptier neighbors', () => {
    const congestedD = { S: 0, A: 0, B: 2, C: 0, D: 11, E: 0, F: 0, T: 0 };
    const route = computeBackpressureRoute(congestedD, new Set());
    expect(route[0]).toBe('S');
    expect(route[route.length - 1]).toBe('T');
    expect(route).not.toContain('D');
  });

  it('propagates Bellman-Ford distance vectors and adapts around severed D-T', () => {
    let bf = createBellmanFordState();
    for (let i = 0; i < 6; i++) {
      bf = stepBellmanFord(bf, new Set());
    }
    expect(bf.route).toEqual(['S', 'B', 'D', 'T']);

    for (let i = 0; i < 8; i++) {
      bf = stepBellmanFord(bf, new Set(['D-T']));
    }
    expect(bf.route[0]).toBe('S');
    expect(bf.route[bf.route.length - 1]).toBe('T');
    expect(bf.route).not.toEqual(['S', 'B', 'D', 'T']);
  });
});

describe('Phase 1 RL telemetry, SARSA, ablations, online updates & policy diff', () => {
  it('trains Q-learning and SARSA with learning curves and visitation coverage', () => {
    const qRes = trainAgentTable(
      DEFAULT_REWARD_WEIGHTS,
      { ...DEFAULT_HYPERPARAMS, episodes: 400, seed: 7 },
      DEFAULT_ABLATIONS,
      'q'
    );
    const sarsaRes = trainAgentTable(
      DEFAULT_REWARD_WEIGHTS,
      { ...DEFAULT_HYPERPARAMS, episodes: 400, seed: 7 },
      DEFAULT_ABLATIONS,
      'sarsa'
    );

    expect(qRes.telemetry.points.length).toBeGreaterThanOrEqual(8);
    expect(qRes.telemetry.visitedStates).toBeGreaterThan(0);
    expect(qRes.telemetry.coveragePct).toBeGreaterThan(0);
    expect(qRes.telemetry.coveragePct).toBeLessThanOrEqual(100);
    expect(sarsaRes.telemetry.points.length).toBeGreaterThanOrEqual(8);
    expect(Number.isFinite(qRes.telemetry.points[0].avgTdError)).toBe(true);
    expect(qRes.telemetry.points[0].epsilon).toBeGreaterThanOrEqual(
      qRes.telemetry.points[qRes.telemetry.points.length - 1].epsilon
    );
  });

  it('respects ablations (no prior shaping starts unseen states at 0; queue obs masked)', () => {
    const noPrior = trainAgentTable(
      DEFAULT_REWARD_WEIGHTS,
      { ...DEFAULT_HYPERPARAMS, episodes: 0, seed: 1 },
      { ...DEFAULT_ABLATIONS, usePriorShaping: false },
      'q'
    );
    expect(noPrior.telemetry.visitedStates).toBe(0);
    const emptyQ = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, T: 0 };
    const res = selectQRoute(noPrior.qTable, emptyQ, new Set());
    expect(res.hopTrace[0].candidateQValues.A).toBe(0);
    expect(res.hopTrace[0].candidateQValues.B).toBe(0);

    const noQueue = trainAgentTable(
      DEFAULT_REWARD_WEIGHTS,
      { ...DEFAULT_HYPERPARAMS, episodes: 200, seed: 1 },
      { ...DEFAULT_ABLATIONS, useQueueObs: false },
      'q'
    );
    expect(noQueue.qTable.ablations.useQueueObs).toBe(false);
  });

  it('updates online Q-table live and computes policy diff between two tables', () => {
    const base = trainAgentTable(
      DEFAULT_REWARD_WEIGHTS,
      { ...DEFAULT_HYPERPARAMS, episodes: 300, seed: 42 },
      DEFAULT_ABLATIONS,
      'q'
    ).qTable;
    const alt = trainAgentTable(
      { deliver: 1, latency: 20, drop: 0, queue: 0 },
      { ...DEFAULT_HYPERPARAMS, episodes: 300, seed: 42 },
      { ...DEFAULT_ABLATIONS, usePriorShaping: false },
      'q'
    ).qTable;

    const diff = computePolicyDiff(base, alt);
    expect(diff.scenarios.length).toBeGreaterThanOrEqual(3);
    expect(typeof diff.changedCount).toBe('number');

    const emptyQ = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, T: 0 };
    const trace = selectQRoute(base, emptyQ, new Set()).hopTrace;
    const beforeVisits = base.visits.S.size;
    onlineUpdateQTable(base, trace, new Set());
    expect(base.visits.S.size).toBeGreaterThanOrEqual(beforeVisits);
  });

  it('supports switching Slot A / Slot B algorithms and custom SPF/flap timing in simulator', () => {
    const sim = createSimulation();
    setTimingConfig(sim, { spfMs: 1000, flapIntervalTicks: 4 });
    setAlgorithmSlots(sim, 'sarsa', 'dijkstra_frr');
    toggleLinkFailure(sim, 'D-T');

    expect(sim.state.slotAId).toBe('sarsa');
    expect(sim.state.slotBId).toBe('dijkstra_frr');
    expect(sim.state.spfMs).toBe(1000);
    expect(sim.state.flapIntervalTicks).toBe(4);
    expect(sim.state.oracleLatencyMs).toBeGreaterThan(0);

    // Fast-reroute Dijkstra recovers within 1 tick (250ms), not 4.0s
    stepSimulation(sim);
    expect(sim.state.dijkstra.spfState).toBe('converged');
  });
});

describe('Phase 1 multi-seed benchmark suite & URL permalinks', () => {
  it('computes percentiles and mean/std/ci95 accurately', () => {
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBeGreaterThanOrEqual(40);
    const stats = meanStdCi95([40, 42, 44, 46, 48]);
    expect(stats.mean).toBeCloseTo(44, 2);
    expect(stats.ci95).toBeGreaterThan(0);
  });

  it('runs multi-seed benchmark suite including held-out dual failure scenario', () => {
    expect(BENCHMARK_SCENARIOS.map((s) => s.id)).toContain('dual_cascade_heldout');
    const report = runBenchmarkSuite({
      algoA: 'q_frozen',
      algoB: 'dijkstra_ospf',
      weights: DEFAULT_REWARD_WEIGHTS,
      hyperparams: { ...DEFAULT_HYPERPARAMS, episodes: 150, seed: 42 },
      ablations: DEFAULT_ABLATIONS,
      seeds: 2,
      spfMs: 4000,
    });

    expect(report.scenarios.length).toBe(BENCHMARK_SCENARIOS.length);
    for (const s of report.scenarios) {
      expect(s.algoA.pdrPct.mean).toBeGreaterThanOrEqual(0);
      expect(s.algoA.pdrPct.mean).toBeLessThanOrEqual(100);
      expect(s.algoA.p95Ms.mean).toBeGreaterThanOrEqual(s.algoA.p50Ms.mean);
      expect(s.algoA.p99Ms.mean).toBeGreaterThanOrEqual(s.algoA.p95Ms.mean);
      expect(Number.isFinite(s.algoA.regretVsOracleMs.mean)).toBe(true);
    }
  });

  it('round-trips valid URL-hash permalinks and rejects invalid entries safely', () => {
    const hash = encodeScenarioHash({
      slotA: 'sarsa',
      slotB: 'backpressure',
      failedLinks: ['D-T'],
      congestionMultiplier: 3,
      weights: { deliver: 12, latency: 3, drop: 60, queue: 1 },
      hyperparams: { ...DEFAULT_HYPERPARAMS, alpha: 0.2, gamma: 0.85, episodes: 800, seed: 9 },
      ablations: { ...DEFAULT_ABLATIONS, useQueueObs: false },
      spfMs: 2000,
      flapIntervalTicks: 8,
    });
    const decoded = decodeScenarioHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded?.slotA).toBe('sarsa');
    expect(decoded?.slotB).toBe('backpressure');
    expect(decoded?.failedLinks).toEqual(['D-T']);
    expect(decoded?.ablations?.useQueueObs).toBe(false);
    expect(decoded?.spfMs).toBe(2000);

    expect(decodeScenarioHash('#bad=not-json')).toBeNull();
    expect(decodeScenarioHash('#s=%7B%22slotA%22%3A%22__proto__%22%7D')?.slotA).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import {
  NETWORK_EDGES,
  QUEUE_CAPACITY,
  QUEUE_DELAY_PER_PKT_MS,
  effectiveLinkDelayMs,
  isReachable,
  normalizeLinkId,
  queueDelayMs,
  queueToBucket,
} from '../topology';
import { buildBenchmarkCsv } from '../benchmarkExport';
import {
  DEFAULT_REWARD_WEIGHTS,
  computeReward,
  selectQRoute,
  trainQTable,
} from '../qAgent';
import {
  createSimulation,
  retrainSimulationQTable,
  setCongestionMultiplier,
  stepSimulation,
  toggleLinkFailure,
} from '../simulator';
import { buildExplanation } from '../explainer';

describe('topology physics & normalization', () => {
  it('exports unified queue delay physics helpers', () => {
    expect(QUEUE_DELAY_PER_PKT_MS).toBeGreaterThan(0);
    expect(queueDelayMs(0)).toBe(0);
    expect(queueDelayMs(3)).toBe(3 * QUEUE_DELAY_PER_PKT_MS);
    expect(effectiveLinkDelayMs(15, 2)).toBe(15 + 2 * QUEUE_DELAY_PER_PKT_MS);
  });

  it('normalizes reversed endpoints and unicode dashes', () => {
    expect(normalizeLinkId('D–T')).toBe('D-T');
    expect(normalizeLinkId('t-d')).toBe('D-T');
    expect(normalizeLinkId('E → B')).toBe('B-E');
    expect(() => normalizeLinkId('S-T')).toThrow();
  });

  it('maps queue lengths into 4 discrete buckets', () => {
    expect(queueToBucket(0).bucket).toBe('empty');
    expect(queueToBucket(3).bucket).toBe('low');
    expect(queueToBucket(7).bucket).toBe('med');
    expect(queueToBucket(8).bucket).toBe('high');
  });

  it('detects graph partition when all links into T are severed', () => {
    const cut = new Set(['E-T', 'D-T', 'F-T']);
    expect(isReachable('S', 'T', cut)).toBe(false);
    expect(isReachable('S', 'T', new Set(['D-T']))).toBe(true);
  });
});

describe('isolated FIFO simulation fairness & conservation', () => {
  it('gives identical latency and zero drops on healthy 1x load (zero jitter bias)', () => {
    const sim = createSimulation();
    expect(sim.state.qAgent.latencyMs).toBe(sim.state.dijkstra.latencyMs);

    for (let i = 0; i < 20; i++) {
      const snap = stepSimulation(sim);
      expect(snap.qAgent.route).toEqual(snap.dijkstra.route);
      expect(snap.qAgent.latencyMs).toBe(snap.dijkstra.latencyMs);
      expect(snap.qAgent.dropsTotal).toBe(0);
      expect(snap.dijkstra.dropsTotal).toBe(0);
      expect(Number.isFinite(snap.qAgent.latencyMs)).toBe(true);
    }
  });

  it('isolates Q-learning and Dijkstra router queues in separate network instances', () => {
    const sim = createSimulation();
    setCongestionMultiplier(sim, 3);

    for (let i = 0; i < 16; i++) {
      stepSimulation(sim);
    }

    const snap = sim.state;
    // Both networks must expose independent per-network node queue snapshots
    expect(snap.qNodes).toBeDefined();
    expect(snap.dijkstraNodes).toBeDefined();

    // Under 3x cross-traffic at D with Dijkstra stuck on S->B->D->T and Q rerouting off D,
    // Dijkstra's D buffer must build higher than Q's D buffer (emergent isolation, no shared map).
    expect(snap.qAgent.route).not.toEqual(['S', 'B', 'D', 'T']);
    expect(snap.dijkstra.route).toEqual(['S', 'B', 'D', 'T']);
    expect(snap.dijkstraNodes.D.queueLen).toBeGreaterThan(snap.qNodes.D.queueLen);
    expect(snap.dijkstra.dropsTotal).toBeGreaterThan(snap.qAgent.dropsTotal);
    expect(snap.dijkstra.latencyMs).toBeGreaterThan(snap.qAgent.latencyMs);
  });

  it('conserves every packet in both isolated networks (injected == delivered + dropped + inQueues)', () => {
    const sim = createSimulation();
    setCongestionMultiplier(sim, 3);
    for (let i = 0; i < 25; i++) {
      stepSimulation(sim);
    }

    toggleLinkFailure(sim, 'D-T');
    for (let i = 0; i < 25; i++) {
      stepSimulation(sim);
    }

    const { qConservation, dijkstraConservation } = sim.state;
    expect(qConservation.injected).toBeGreaterThan(0);
    expect(qConservation.injected).toBe(
      qConservation.delivered + qConservation.dropped + qConservation.inQueues
    );
    expect(dijkstraConservation.injected).toBe(
      dijkstraConservation.delivered +
        dijkstraConservation.dropped +
        dijkstraConservation.inQueues
    );
  });

  it('uses symmetric timeout penalty on severed-link drops and reconverges after 4.0s SPF', () => {
    const sim = createSimulation();
    toggleLinkFailure(sim, 'D-T');

    expect(sim.state.dijkstra.spfState).toBe('reconverging');
    // Isolated 1-hop Q-router B cannot telepathically see D-T down; D deflects locally
    // without traversing severed D-T and delivers with 0 drops.
    const qRoute = sim.state.qAgent.route;
    expect(qRoute[0]).toBe('S');
    expect(qRoute[qRoute.length - 1]).toBe('T');
    for (let i = 0; i < qRoute.length - 1; i++) {
      expect([qRoute[i], qRoute[i + 1]].sort().join('-')).not.toBe('D-T');
    }
    expect(sim.state.qAgent.dropsTotal).toBe(0);

    // No hardcoded 142ms or 136+(tick*5)%16: dropped tick reports MAX_LATENCY_SCALE_MS symmetrically
    expect(sim.state.dijkstra.dropsTotal).toBeGreaterThan(0);
    expect(sim.state.dijkstra.latencyMs).toBe(155);

    for (let i = 0; i < 16; i++) {
      stepSimulation(sim);
    }

    expect(sim.state.dijkstra.spfState).toBe('converged');
    expect(sim.state.dijkstra.route.length).toBeGreaterThan(1);
    expect(sim.state.dijkstra.route).not.toEqual(['S', 'B', 'D', 'T']);
    expect(sim.state.dijkstra.latencyMs).toBeLessThan(155);
  });

  it('handles full graph partition safely with valid JSON output', () => {
    const sim = createSimulation();
    toggleLinkFailure(sim, 'E-T');
    toggleLinkFailure(sim, 'D-T');
    toggleLinkFailure(sim, 'F-T');

    for (let i = 0; i < 5; i++) {
      const snap = stepSimulation(sim);
      expect(snap.reachable).toBe(false);
      expect(snap.qAgent.route).toEqual([]);
      expect(snap.dijkstra.route).toEqual([]);
      expect(() => JSON.stringify(snap)).not.toThrow();
    }
  });
});

describe('qAgent honesty, reward consistency & explainer', () => {
  it('satisfies reward sign sanity check', () => {
    expect(
      computeReward({ delivered: false, dropped: true, weights: DEFAULT_REWARD_WEIGHTS })
    ).toBeLessThan(-40);
    expect(
      computeReward({
        delivered: true,
        dropped: false,
        latencyMs: 46,
        queueOccupancy: 0,
        weights: DEFAULT_REWARD_WEIGHTS,
      })
    ).toBeGreaterThan(0);
  });

  it('selects next hop matching raw Q-values (pure argmax Q with no hidden penalty bias)', () => {
    const qTable = trainQTable(DEFAULT_REWARD_WEIGHTS, 1500, 42);
    const queues = { S: 0, A: 0, B: 0, C: 0, D: 10, E: 0, F: 0, T: 0 };
    const res = selectQRoute(qTable, queues, new Set());
    expect(res.hopTrace.length).toBe(res.route.length - 1);
    for (const hop of res.hopTrace) {
      expect(hop.chosenNextHop).toBe(hop.to);
      // Verify the chosen hop actually has the maximum Q-value among candidate up neighbors
      const maxCandidateQ = Math.max(
        ...Object.values(hop.candidateQValues)
      );
      expect(hop.candidateQValues[hop.to]).toBe(maxCandidateQ);
    }
  });

  it('logs active rewardWeights and per-hop trace inside snapshot after re-training', () => {
    const sim = createSimulation();
    const customWeights = { deliver: 12, latency: 4, drop: 75, queue: 1.5 };
    retrainSimulationQTable(sim, customWeights, 500, 99);
    const snap = stepSimulation(sim);

    expect(snap.rewardWeights).toEqual(customWeights);
    expect(snap.seed).toBe(99);
    expect(snap.qHopTrace.length).toBeGreaterThan(0);
    expect(snap.qHopTrace[snap.qHopTrace.length - 1].rewardBreakdown.deliver).toBe(12);
  });

  it('uses actual w_drop weight in explainer instead of hardcoded -50', () => {
    const text = buildExplanation({
      reachable: true,
      failedLinks: ['D-T'],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'E', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'reconverging',
      dijkstraSpfRemainingMs: 3500,
      qDrops: 0,
      dijkstraDrops: 2,
      nodeBuckets: {
        S: 'empty',
        A: 'empty',
        B: 'low',
        C: 'empty',
        D: 'high',
        E: 'low',
        F: 'empty',
        T: 'empty',
      },
      lastEvent: 'KILL_LINK:D-T',
      dropPenaltyWeight: 75,
    });

    expect(text).toContain('-75 drop penalty');
    expect(text).not.toContain('-50 drop penalty');
  });

  it('is deterministic for identical seed and preserves valid topology invariants', () => {
    const a = trainQTable(DEFAULT_REWARD_WEIGHTS, 300, 7);
    const b = trainQTable(DEFAULT_REWARD_WEIGHTS, 300, 7);
    const q = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, T: 0 };
    expect(selectQRoute(a, q, new Set())).toEqual(selectQRoute(b, q, new Set()));
    expect(NETWORK_EDGES.length).toBe(13);
    expect(QUEUE_CAPACITY).toBe(12);
  });
});

describe('benchmark CSV export security & provenance', () => {
  it('neutralizes formula injection prefixes in string cells and includes provenance metadata', () => {
    const csv = buildBenchmarkCsv(
      [
        {
          tick: 1,
          elapsedMs: 250,
          event: '=CMD("calc")',
          failedLinks: ['@D-T'],
          congestionMultiplier: 1,
          qRoute: 'S->B->D->T',
          dijkstraRoute: 'S->B->D->T',
          qLatencyMs: 46,
          dijkstraLatencyMs: 50,
          qLatencyStdMs: 0,
          dijkstraLatencyStdMs: 0,
          qDropsTotal: 0,
          dijkstraDropsTotal: 0,
          dijkstraSpfState: 'converged',
          maxQueueBucket: 'empty',
        },
      ],
      {
        seed: 42,
        episodes: 1500,
        weights: DEFAULT_REWARD_WEIGHTS,
        truncated: true,
      }
    );

    expect(csv).toContain('# seed,42');
    expect(csv).toContain('# episodes,1500');
    expect(csv).toContain('# w_deliver,10,w_latency,2,w_drop,50,w_queue,0.5');
    expect(csv).toContain('# truncated,true');
    expect(csv).toContain("'=CMD(\"\"calc\"\")");
    expect(csv).toContain("'@D-T");
    // Numeric negative delta stays unquoted/unprefixed number
    expect(csv).toContain(',46,50,4,');
  });
});

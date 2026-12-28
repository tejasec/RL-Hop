import { describe, expect, it } from 'vitest';
import { buildBenchmarkCsv } from '../benchmarkExport';
import { DEFAULT_EXPLANATION, buildExplanation } from '../explainer';
import { DEFAULT_REWARD_WEIGHTS } from '../qAgent';
import { NodeId, QueueBucket } from '../topology';

const emptyBuckets: Record<NodeId, QueueBucket> = {
  S: 'empty',
  A: 'empty',
  B: 'empty',
  C: 'empty',
  D: 'empty',
  E: 'empty',
  F: 'empty',
  T: 'empty',
};

describe('explainer branch coverage', () => {
  it('returns default explanation on nominal state', () => {
    const text = buildExplanation({
      reachable: true,
      failedLinks: [],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'D', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 0,
      dijkstraDrops: 0,
      nodeBuckets: emptyBuckets,
      lastEvent: '',
    });
    expect(text).toBe(DEFAULT_EXPLANATION);
  });

  it('describes graph partition cleanly', () => {
    const text = buildExplanation({
      reachable: false,
      failedLinks: ['E-T', 'D-T', 'F-T'],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: [],
      dijkstraRoute: [],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 3,
      dijkstraDrops: 3,
      nodeBuckets: emptyBuckets,
      lastEvent: 'PARTITION',
    });
    expect(text).toContain('topology partitioned');
    expect(text).toContain('3 q / 3 dijkstra lost');
  });

  it('describes active flapping and flap stop recovery', () => {
    const active = buildExplanation({
      reachable: true,
      failedLinks: ['D-T'],
      flappingLinks: ['D-T'],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'E', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'reconverging',
      dijkstraSpfRemainingMs: 3000,
      qDrops: 0,
      dijkstraDrops: 5,
      nodeBuckets: emptyBuckets,
      lastEvent: 'FLAP_START:D-T',
    });
    expect(active).toContain('flapping every 1.5s');
    expect(active).toContain('currently down');

    const stopped = buildExplanation({
      reachable: true,
      failedLinks: [],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'D', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 0,
      dijkstraDrops: 8,
      nodeBuckets: emptyBuckets,
      lastEvent: 'FLAP_STOP:D-T',
    });
    expect(stopped).toContain('flapping stopped');
    expect(stopped).toContain('D–T');
  });

  it('describes congestion burst 3x with hot node detection', () => {
    const text = buildExplanation({
      reachable: true,
      failedLinks: [],
      flappingLinks: [],
      congestionMultiplier: 3,
      qRoute: ['S', 'B', 'E', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 0,
      dijkstraDrops: 4,
      nodeBuckets: { ...emptyBuckets, D: 'high', B: 'med' },
      lastEvent: 'CONGESTION_BURST:3x',
    });
    expect(text).toContain('congestion burst 3x');
    expect(text).toContain('B, D');
  });

  it('describes outer link failures and converged failover states', () => {
    const outer = buildExplanation({
      reachable: true,
      failedLinks: ['A-E'],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'D', 'T'],
      dijkstraRoute: ['S', 'B', 'D', 'T'],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 0,
      dijkstraDrops: 0,
      nodeBuckets: emptyBuckets,
      lastEvent: 'KILL_LINK:A-E',
    });
    expect(outer).toContain('outer link A–E severed');

    const converged = buildExplanation({
      reachable: true,
      failedLinks: ['D-T'],
      flappingLinks: [],
      congestionMultiplier: 1,
      qRoute: ['S', 'B', 'E', 'T'],
      dijkstraRoute: ['S', 'B', 'E', 'T'],
      dijkstraSpfState: 'converged',
      dijkstraSpfRemainingMs: 0,
      qDrops: 0,
      dijkstraDrops: 12,
      nodeBuckets: emptyBuckets,
      lastEvent: '',
    });
    expect(converged).toContain('SPF converged');
  });
});

describe('benchmark CSV edge cases', () => {
  it('returns header-only CSV when given zero rows', () => {
    const csv = buildBenchmarkCsv([]);
    expect(csv.startsWith('tick,elapsed_ms,event,')).toBe(true);
    expect(csv.split('\n').length).toBe(1);
  });

  it('escapes quotes, commas, and negative numeric deltas cleanly', () => {
    const csv = buildBenchmarkCsv(
      [
        {
          tick: 2,
          elapsedMs: 500,
          event: 'note, "quoted"',
          failedLinks: ['B-D', 'D-T'],
          congestionMultiplier: 3,
          qRoute: 'S->B->E->T',
          dijkstraRoute: 'S->B->D->T',
          qLatencyMs: 60,
          dijkstraLatencyMs: 50,
          qLatencyStdMs: 1.5,
          dijkstraLatencyStdMs: 4.25,
          qDropsTotal: 0,
          dijkstraDropsTotal: 2,
          dijkstraSpfState: 'reconverging',
          maxQueueBucket: 'high',
        },
      ],
      { seed: 7, episodes: 500, weights: DEFAULT_REWARD_WEIGHTS, truncated: false }
    );
    expect(csv).toContain('"note, ""quoted"""');
    expect(csv).toContain('B-D;D-T');
    expect(csv).toContain(',60,50,-10,');
    expect(csv).toContain('# truncated,false');
  });
});

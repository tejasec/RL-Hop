import { describe, expect, it } from 'vitest';
import {
  TOPOLOGY_PRESETS,
  computeGraphDijkstra,
  isGraphReachable,
  validateCustomGraph,
} from '../topologyPresets';
import {
  DEFAULT_DQN_WEIGHTS,
  DQN_INPUT_DIM,
  parseDqnWeightsJson,
  scoreCandidateDqn,
  selectDqnRoute,
} from '../dqnAgent';
import { ALGORITHM_META } from '../algorithms';
import {
  createSimulation,
  setBrownoutLossRate,
  setTopologyPreset,
  stepSimulation,
} from '../simulator';

describe('Phase 2 topology presets & custom graph validation', () => {
  it('provides diamond_8, google_b4, abilene_11, and fat_tree_10 presets all reachable S -> T', () => {
    const ids = Object.keys(TOPOLOGY_PRESETS);
    expect(ids).toEqual(
      expect.arrayContaining(['diamond_8', 'google_b4', 'abilene_11', 'fat_tree_10'])
    );

    for (const preset of Object.values(TOPOLOGY_PRESETS)) {
      expect(preset.nodes.length).toBeGreaterThanOrEqual(8);
      expect(preset.edges.length).toBeGreaterThanOrEqual(12);
      expect(
        isGraphReachable(preset, preset.sourceId, preset.targetId, new Set())
      ).toBe(true);
      const sp = computeGraphDijkstra(
        preset,
        preset.sourceId,
        preset.targetId,
        new Set()
      );
      expect(sp.reachable).toBe(true);
      expect(sp.path[0]).toBe(preset.sourceId);
      expect(sp.path[sp.path.length - 1]).toBe(preset.targetId);
    }
  });

  it('validates custom graphs and rejects invalid endpoints, negative delay, or disconnected targets', () => {
    const valid = validateCustomGraph(TOPOLOGY_PRESETS.diamond_8);
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);

    const broken = validateCustomGraph({
      id: 'custom',
      name: 'Broken',
      description: 'test',
      sourceId: 'S',
      targetId: 'T',
      nodes: [
        { id: 'S', xPct: 10, yPct: 50, label: 'S' },
        { id: 'T', xPct: 90, yPct: 50, label: 'T' },
      ],
      edges: [{ id: 'S-NOPE', from: 'S', to: 'NOPE', baseDelayMs: -5, lossRate: 0.9 }],
    });
    expect(broken.valid).toBe(false);
    expect(broken.errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Phase 2 DQN neural policy (zero-shot multi-topology generalization)', () => {
  it('registers dqn_policy in ALGORITHM_META', () => {
    expect(ALGORITHM_META.dqn_policy).toBeDefined();
    expect(ALGORITHM_META.dqn_policy.category).toBe('rl');
  });

  it('scores candidate features with 6->16->1 MLP and prefers low queue / forward progress', () => {
    expect(DEFAULT_DQN_WEIGHTS.inputDim).toBe(DQN_INPUT_DIM);
    const goodScore = scoreCandidateDqn(DEFAULT_DQN_WEIGHTS, [0, 0.0, 0.3, 1, 0, 1]);
    const congestedScore = scoreCandidateDqn(DEFAULT_DQN_WEIGHTS, [0, 0.95, 0.3, 1, 0, 1]);
    const lossyScore = scoreCandidateDqn(DEFAULT_DQN_WEIGHTS, [0, 0.0, 0.3, 1, 0.4, 1]);
    expect(goodScore).toBeGreaterThan(congestedScore);
    expect(goodScore).toBeGreaterThan(lossyScore);
  });

  it('routes zero-shot across Google B4, Abilene, and Fat-Tree presets', () => {
    for (const preset of Object.values(TOPOLOGY_PRESETS)) {
      const zeroQ: Record<string, number> = {};
      for (const n of preset.nodes) zeroQ[n.id] = 0;
      const res = selectDqnRoute(preset, DEFAULT_DQN_WEIGHTS, zeroQ, new Set(), 0);
      expect(res.reachable).toBe(true);
      expect(res.route[0]).toBe(preset.sourceId);
      expect(res.route[res.route.length - 1]).toBe(preset.targetId);
    }
  });

  it('validates imported DQN weight JSON and rejects malformed payloads', () => {
    const ok = parseDqnWeightsJson(JSON.stringify(DEFAULT_DQN_WEIGHTS));
    expect(ok).not.toBeNull();
    expect(ok?.hiddenDim).toBe(DEFAULT_DQN_WEIGHTS.hiddenDim);

    expect(parseDqnWeightsJson('{bad json')).toBeNull();
    expect(parseDqnWeightsJson(JSON.stringify({ inputDim: 3 }))).toBeNull();
  });
});

describe('Phase 2 brownout loss & topology switching in simulator', () => {
  it('supports switching topology preset and applying brownout loss rate cleanly', () => {
    const sim = createSimulation();
    setTopologyPreset(sim, 'google_b4');
    expect(sim.state.topologyId).toBe('google_b4');
    expect(sim.state.brownoutLossRate).toBe(0);

    setBrownoutLossRate(sim, 0.15);
    expect(sim.state.brownoutLossRate).toBe(0.15);
    for (let i = 0; i < 6; i++) {
      const snap = stepSimulation(sim);
      expect(Number.isFinite(snap.qAgent.latencyMs)).toBe(true);
    }
  });
});

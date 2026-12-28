import { QUEUE_CAPACITY } from './topology';
import {
  TopologyGraph,
  computeGraphHopDistances,
  getGraphNeighbors,
  isGraphReachable,
} from './topologyPresets';

export const DQN_INPUT_DIM = 6;

export interface DqnWeights {
  version: 1;
  inputDim: number;
  hiddenDim: number;
  w1: number[][]; // [hiddenDim][inputDim]
  b1: number[]; // [hiddenDim]
  w2: number[]; // [hiddenDim]
  b2: number;
  trainedOn: string;
  notes: string;
}

/**
 * Compact 6 -> 16 -> 1 graph-invariant MLP matching python/train_dqn.py.
 * Features: [normOwnQ, normNbQ, normBaseDelay, normHopProgress, normLinkLoss, isLinkUp]
 */
export const DEFAULT_DQN_WEIGHTS: DqnWeights = {
  version: 1,
  inputDim: 6,
  hiddenDim: 16,
  w1: [
    [0.05, -2.4, -0.9, 2.2, -3.2, 0.5],
    [0.0, -1.8, -0.6, 1.8, -2.5, 0.4],
    [0.1, -3.0, -0.4, 1.2, -2.8, 0.3],
    [0.0, -1.2, -1.4, 1.5, -1.8, 0.2],
    [0.0, -0.8, -0.8, 2.5, -1.5, 0.6],
    [0.0, -2.0, -0.5, 1.0, -3.5, 0.2],
    [-0.1, 1.5, 0.8, -2.0, 2.2, -0.3],
    [0.0, -1.6, -1.1, 1.9, -2.1, 0.4],
    [0.0, -2.2, -0.7, 1.6, -2.6, 0.3],
    [0.0, -0.9, -1.2, 2.1, -1.9, 0.5],
    [0.05, -2.6, -0.6, 1.4, -3.0, 0.4],
    [0.0, 1.2, 0.6, -1.6, 1.8, -0.2],
    [0.0, -1.5, -0.8, 2.0, -2.2, 0.4],
    [0.0, -1.9, -1.0, 1.7, -2.7, 0.3],
    [0.0, -2.1, -0.5, 1.3, -2.4, 0.5],
    [0.0, -1.3, -0.9, 2.3, -2.0, 0.4],
  ],
  b1: [1.5, 1.2, 1.3, 1.1, 1.0, 1.4, -0.2, 1.2, 1.3, 1.1, 1.4, -0.1, 1.2, 1.3, 1.2, 1.1],
  w2: [
    0.85, 0.65, 0.72, 0.58, 0.78, 0.66, -0.7, 0.62, 0.7, 0.6, 0.74, -0.55, 0.64, 0.68,
    0.62, 0.66,
  ],
  b2: -0.5,
  trainedOn: 'multi-topology synthetic curriculum (diamond_8, b4, abilene, fat_tree)',
  notes: 'Built-in zero-setup weights. Replace via JSON exported from python/train_dqn.py.',
};

function relu(x: number): number {
  return x > 0 ? x : 0;
}

export function scoreCandidateDqn(weights: DqnWeights, features: number[]): number {
  let out = weights.b2;
  for (let h = 0; h < weights.hiddenDim; h++) {
    const row = weights.w1[h];
    let sum = weights.b1[h];
    for (let i = 0; i < weights.inputDim; i++) {
      sum += row[i] * (features[i] ?? 0);
    }
    out += weights.w2[h] * relu(sum);
  }
  return Number.isFinite(out) ? Number(out.toFixed(4)) : -1e6;
}

export function selectDqnRoute(
  graph: TopologyGraph,
  weights: DqnWeights,
  queues: Record<string, number>,
  failedLinks: Set<string>,
  brownoutLossRate = 0
): { route: string[]; reachable: boolean } {
  if (!isGraphReachable(graph, graph.sourceId, graph.targetId, failedLinks)) {
    return { route: [], reachable: false };
  }

  const hopsToTarget = computeGraphHopDistances(graph, graph.targetId, failedLinks);
  const maxHops = Math.max(8, graph.nodes.length + 2);
  const route: string[] = [graph.sourceId];
  const visited = new Set<string>([graph.sourceId]);
  let cur = graph.sourceId;

  for (let step = 0; step < maxHops && cur !== graph.targetId; step++) {
    const up = getGraphNeighbors(graph, cur, failedLinks);
    if (up.length === 0) return { route: [], reachable: false };
    const fresh = up.filter(({ neighbor }) => !visited.has(neighbor));
    const pool = fresh.length > 0 ? fresh : up;

    let bestNb = pool[0].neighbor;
    let bestScore = -Infinity;
    const ownQ = (queues[cur] ?? 0) / QUEUE_CAPACITY;

    for (const { neighbor, edge } of pool) {
      const nbQ = (queues[neighbor] ?? 0) / QUEUE_CAPACITY;
      const baseNorm = Math.min(1, edge.baseDelayMs / 50);
      const progress = Math.max(
        -1,
        Math.min(1, ((hopsToTarget[cur] ?? 0) - (hopsToTarget[neighbor] ?? 0)) / 3)
      );
      const effLoss = Math.min(1, (edge.lossRate ?? 0) + brownoutLossRate);
      const score = scoreCandidateDqn(weights, [ownQ, nbQ, baseNorm, progress, effLoss, 1]);
      if (score > bestScore) {
        bestScore = score;
        bestNb = neighbor;
      }
    }

    route.push(bestNb);
    visited.add(bestNb);
    cur = bestNb;
  }

  return cur === graph.targetId
    ? { route, reachable: true }
    : { route: [], reachable: false };
}

export function parseDqnWeightsJson(raw: string): DqnWeights | null {
  try {
    const obj = JSON.parse(raw) as Partial<DqnWeights>;
    if (!obj || typeof obj !== 'object') return null;
    if (obj.inputDim !== DQN_INPUT_DIM) return null;
    if (typeof obj.hiddenDim !== 'number' || obj.hiddenDim < 1 || obj.hiddenDim > 128) {
      return null;
    }
    if (!Array.isArray(obj.w1) || obj.w1.length !== obj.hiddenDim) return null;
    for (const row of obj.w1) {
      if (!Array.isArray(row) || row.length !== DQN_INPUT_DIM) return null;
      if (!row.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    }
    if (
      !Array.isArray(obj.b1) ||
      obj.b1.length !== obj.hiddenDim ||
      !obj.b1.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return null;
    }
    if (
      !Array.isArray(obj.w2) ||
      obj.w2.length !== obj.hiddenDim ||
      !obj.w2.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return null;
    }
    if (typeof obj.b2 !== 'number' || !Number.isFinite(obj.b2)) return null;

    return {
      version: 1,
      inputDim: DQN_INPUT_DIM,
      hiddenDim: obj.hiddenDim,
      w1: obj.w1,
      b1: obj.b1,
      w2: obj.w2,
      b2: obj.b2,
      trainedOn: typeof obj.trainedOn === 'string' ? obj.trainedOn : 'custom upload',
      notes: typeof obj.notes === 'string' ? obj.notes : '',
    };
  } catch {
    return null;
  }
}

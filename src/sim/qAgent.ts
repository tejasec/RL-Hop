import {
  ALL_NEIGHBORS,
  NETWORK_EDGES,
  NODE_IDS,
  QUEUE_CAPACITY,
  NodeId,
  getEdgeBetween,
  getNeighbors,
  isReachable,
  queueToBucket,
} from './topology';

export const MAX_LATENCY_SCALE_MS = 155;
export const MAX_HOPS = 6;
const ALPHA = 0.1;
const GAMMA = 0.9;

export interface RewardWeights {
  deliver: number;
  latency: number;
  drop: number;
  queue: number;
}

export const DEFAULT_REWARD_WEIGHTS: RewardWeights = {
  deliver: 10.0,
  latency: 2.0,
  drop: 50.0,
  queue: 0.5,
};

export interface QTable {
  weights: RewardWeights;
  table: Record<NodeId, Map<string, Record<string, number>>>;
}

export interface RewardInput {
  delivered: boolean;
  dropped: boolean;
  latencyMs?: number;
  latencyMaxMs?: number;
  queueOccupancy?: number;
  queueCapacity?: number;
  weights?: RewardWeights;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Per-packet reward function using strictly positive weight magnitudes:
 *   r = + deliver * 1[delivered]
 *       - latency * (latencyMs / latencyMaxMs)
 *       - drop    * 1[dropped]
 *       - queue   * (queueOccupancy / queueCapacity)
 */
export function computeReward({
  delivered,
  dropped,
  latencyMs = 46,
  latencyMaxMs = MAX_LATENCY_SCALE_MS,
  queueOccupancy = 0,
  queueCapacity = QUEUE_CAPACITY,
  weights = DEFAULT_REWARD_WEIGHTS,
}: RewardInput): number {
  const safeLatMax = Math.max(1, latencyMaxMs);
  const safeQCap = Math.max(1, queueCapacity);
  const latNorm = Math.min(1.5, Math.max(0, latencyMs / safeLatMax));
  const qNorm = Math.min(1, Math.max(0, queueOccupancy / safeQCap));

  const reward =
    +weights.deliver * (delivered ? 1 : 0) -
    weights.latency * latNorm -
    weights.drop * (dropped ? 1 : 0) -
    weights.queue * qNorm;

  return Number.isFinite(reward) ? reward : -weights.drop;
}

function latencyBucket(effectiveDelayMs: number): number {
  if (effectiveDelayMs <= 17) return 0; // fast
  if (effectiveDelayMs <= 21) return 1; // ok
  return 2; // slow
}

function hopDistanceHint(node: NodeId): number {
  if (node === 'T') return 0;
  if (node === 'D' || node === 'E' || node === 'F') return 1;
  if (node === 'A' || node === 'B' || node === 'C') return 2;
  return 3;
}

function priorQ(
  node: NodeId,
  neighbor: NodeId,
  isUp: boolean,
  nbBucket: number,
  weights: RewardWeights
): number {
  if (!isUp) return -weights.drop;
  const edge = getEdgeBetween(node, neighbor);
  const delay = edge ? edge.baseDelayMs : 20;
  const hopEst = hopDistanceHint(neighbor) + 1;
  const estLat = delay + hopEst * 16 + nbBucket * 4;
  return (
    weights.deliver * Math.pow(GAMMA, Math.max(0, hopEst - 1)) -
    weights.latency * (estLat / MAX_LATENCY_SCALE_MS) -
    weights.queue * (nbBucket / 3) * 0.5
  );
}

export function observeLocalState(
  node: NodeId,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): { key: string; upMask: string } {
  const ownB = queueToBucket(queues[node] ?? 0).index;
  const nbB: number[] = [];
  const nbUp: number[] = [];
  const nbLat: number[] = [];

  for (const { neighbor, edge } of ALL_NEIGHBORS[node]) {
    const bIdx = queueToBucket(queues[neighbor] ?? 0).index;
    const isUp = failedLinks.has(edge.id) ? 0 : 1;
    const effDelay = edge.baseDelayMs + bIdx * 4;
    nbB.push(bIdx);
    nbUp.push(isUp);
    nbLat.push(isUp ? latencyBucket(effDelay) : 2);
  }

  const upMask = nbUp.join(',');
  return {
    key: `${ownB}|${nbB.join(',')}|${upMask}|${nbLat.join(',')}`,
    upMask,
  };
}

function ensureState(
  qTable: QTable,
  node: NodeId,
  stateKey: string,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): Record<string, number> {
  const map = qTable.table[node];
  let actions = map.get(stateKey);
  if (!actions) {
    actions = {};
    for (const { neighbor, edge } of ALL_NEIGHBORS[node]) {
      const isUp = !failedLinks.has(edge.id);
      const nbB = queueToBucket(queues[neighbor] ?? 0).index;
      actions[neighbor] = priorQ(node, neighbor, isUp, nbB, qTable.weights);
    }
    map.set(stateKey, actions);
  }
  return actions;
}

export function getNodeActionValues(
  qTable: QTable,
  node: NodeId,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): Record<string, number> {
  const { key, upMask } = observeLocalState(node, queues, failedLinks);
  const stored = qTable.table[node].get(key);
  const out: Record<string, number> = {};

  for (const { neighbor, edge } of ALL_NEIGHBORS[node]) {
    const isUp = !failedLinks.has(edge.id);
    if (!isUp) {
      out[neighbor] = Number((-qTable.weights.drop).toFixed(2));
      continue;
    }

    const nbB = queueToBucket(queues[neighbor] ?? 0).index;
    let val: number;
    if (stored && neighbor in stored) {
      val = stored[neighbor];
    } else {
      const matches: number[] = [];
      for (const [k, acts] of qTable.table[node].entries()) {
        const parts = k.split('|');
        if (parts[2] === upMask && neighbor in acts) {
          matches.push(acts[neighbor]);
        }
      }
      if (matches.length > 0) {
        const avg = matches.reduce((a, b) => a + b, 0) / matches.length;
        val = avg - qTable.weights.queue * (nbB / 3);
      } else {
        val = priorQ(node, neighbor, true, nbB, qTable.weights);
      }
    }

    out[neighbor] = Number(
      (Number.isFinite(val) ? val : -qTable.weights.drop).toFixed(2)
    );
  }

  return out;
}

export function countQStates(qTable: QTable): number {
  return NODE_IDS.reduce((sum, nid) => sum + qTable.table[nid].size, 0);
}

/**
 * Seeded curriculum trainer (40% healthy graph, 60% single-link failures + 3x congestion bursts).
 * Runs deterministically in < 100ms in JS.
 */
export function trainQTable(
  weights: RewardWeights = DEFAULT_REWARD_WEIGHTS,
  episodes = 1500,
  seed = 42
): QTable {
  const safeWeights: RewardWeights = {
    deliver: Math.max(0, weights.deliver),
    latency: Math.max(0, weights.latency),
    drop: Math.max(0, weights.drop),
    queue: Math.max(0, weights.queue),
  };

  const table = NODE_IDS.reduce(
    (acc, nid) => {
      acc[nid] = new Map();
      return acc;
    },
    {} as Record<NodeId, Map<string, Record<string, number>>>
  );
  const qTable: QTable = { weights: safeWeights, table };
  const rand = mulberry32(seed);

  for (let ep = 0; ep < episodes; ep++) {
    const eps = Math.max(0.05, 0.3 * (1 - ep / Math.max(1, episodes)));
    const isHealthy = rand() < 0.4;
    const failedLinks = new Set<string>();
    if (!isHealthy) {
      const edge = NETWORK_EDGES[Math.floor(rand() * NETWORK_EDGES.length)];
      failedLinks.add(edge.id);
    }

    const queues: Record<NodeId, number> = {
      S: 0,
      A: 0,
      B: 0,
      C: 0,
      D: 0,
      E: 0,
      F: 0,
      T: 0,
    };
    if (!isHealthy || ep % 3 === 0) {
      for (const nid of ['A', 'B', 'C', 'D', 'E', 'F'] as NodeId[]) {
        if (rand() < 0.35) {
          queues[nid] = 1 + Math.floor(rand() * (QUEUE_CAPACITY - 1));
        }
      }
    }

    if (!isReachable('S', 'T', failedLinks)) continue;

    let cur: NodeId = 'S';
    let prevHop: NodeId | null = null;
    for (let hop = 0; hop < MAX_HOPS && cur !== 'T'; hop++) {
      const currentNode: NodeId = cur;
      const { key } = observeLocalState(currentNode, queues, failedLinks);
      const qActions = ensureState(qTable, currentNode, key, queues, failedLinks);
      const upNbs = getNeighbors(currentNode, failedLinks);
      if (upNbs.length === 0) break;

      const nonBack = upNbs.filter(({ neighbor }) => neighbor !== prevHop);
      const candidates = nonBack.length > 0 ? nonBack : upNbs;

      if (rand() < eps * 0.25 && ALL_NEIGHBORS[currentNode].length > upNbs.length) {
        const downNbs = ALL_NEIGHBORS[currentNode].filter(({ edge }) =>
          failedLinks.has(edge.id)
        );
        if (downNbs.length > 0) {
          const picked = downNbs[Math.floor(rand() * downNbs.length)].neighbor;
          const r = computeReward({
            delivered: false,
            dropped: true,
            latencyMs: MAX_LATENCY_SCALE_MS,
            queueOccupancy: queues[currentNode],
            weights: safeWeights,
          });
          qActions[picked] = qActions[picked] + ALPHA * (r - qActions[picked]);
        }
      }

      const chosen: { neighbor: NodeId; edge: (typeof upNbs)[number]['edge'] } =
        rand() < eps
          ? candidates[Math.floor(rand() * candidates.length)]
          : candidates.reduce((best, item) =>
              (qActions[item.neighbor] ?? -safeWeights.drop) >
              (qActions[best.neighbor] ?? -safeWeights.drop)
                ? item
                : best
            );

      const nbQ = queues[chosen.neighbor];
      const nbB = queueToBucket(nbQ).index;
      const stepLat = chosen.edge.baseDelayMs + nbB * 5;
      const dropped = nbQ >= QUEUE_CAPACITY;
      const delivered = chosen.neighbor === 'T' && !dropped;

      const r = computeReward({
        delivered,
        dropped,
        latencyMs: stepLat,
        queueOccupancy: nbQ,
        weights: safeWeights,
      });

      let target: number;
      if (delivered || dropped) {
        target = r;
      } else {
        const ns = observeLocalState(chosen.neighbor, queues, failedLinks).key;
        const na = ensureState(qTable, chosen.neighbor, ns, queues, failedLinks);
        const nextUp = getNeighbors(chosen.neighbor, failedLinks).map(
          ({ neighbor }) => na[neighbor] ?? -safeWeights.drop
        );
        const maxNext = nextUp.length > 0 ? Math.max(...nextUp) : -safeWeights.drop;
        target = r + GAMMA * maxNext;
      }

      qActions[chosen.neighbor] =
        qActions[chosen.neighbor] + ALPHA * (target - qActions[chosen.neighbor]);
      if (dropped) break;
      prevHop = currentNode;
      cur = chosen.neighbor;
    }
  }

  // Healthy-state polish pass
  const cleanQueues: Record<NodeId, number> = {
    S: 0,
    A: 0,
    B: 0,
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    T: 0,
  };
  const emptyFailed = new Set<string>();
  for (let pass = 0; pass < 40; pass++) {
    for (const nid of [...NODE_IDS].reverse()) {
      if (nid === 'T') continue;
      const sKey = observeLocalState(nid, cleanQueues, emptyFailed).key;
      const actions = ensureState(qTable, nid, sKey, cleanQueues, emptyFailed);
      for (const { neighbor, edge } of ALL_NEIGHBORS[nid]) {
        const delivered = neighbor === 'T';
        const r = computeReward({
          delivered,
          dropped: false,
          latencyMs: edge.baseDelayMs,
          queueOccupancy: 0,
          weights: safeWeights,
        });
        let target: number;
        if (delivered) {
          target = r;
        } else {
          const ns = observeLocalState(neighbor, cleanQueues, emptyFailed).key;
          const na = ensureState(qTable, neighbor, ns, cleanQueues, emptyFailed);
          const vals = Object.values(na);
          const maxNext = vals.length > 0 ? Math.max(...vals) : 0;
          target = r + GAMMA * maxNext;
        }
        actions[neighbor] = actions[neighbor] + 0.25 * (target - actions[neighbor]);
      }
    }
  }

  return qTable;
}

/**
 * Frozen policy evaluation (epsilon = 0) with maxHops = 6 and anti-ping-pong safety.
 */
export function selectQRoute(
  qTable: QTable,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): { route: NodeId[]; latencyMs: number; reachable: boolean; dropsInStep: number } {
  if (!isReachable('S', 'T', failedLinks)) {
    return { route: [], latencyMs: 0, reachable: false, dropsInStep: 1 };
  }

  const route: NodeId[] = ['S'];
  const visited = new Set<NodeId>(['S']);
  let cur: NodeId = 'S';
  let prevHop: NodeId | null = null;
  let totalLatency = 0;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const upNbs = getNeighbors(cur, failedLinks);
    if (upNbs.length === 0) {
      return { route, latencyMs: 0, reachable: false, dropsInStep: 1 };
    }

    const fresh = upNbs.filter(({ neighbor }) => !visited.has(neighbor));
    const nonBack = upNbs.filter(({ neighbor }) => neighbor !== prevHop);
    const candidates = fresh.length > 0 ? fresh : nonBack.length > 0 ? nonBack : upNbs;

    const actionVals = getNodeActionValues(qTable, cur, queues, failedLinks);

    const score = (nb: NodeId) => {
      const edge = getEdgeBetween(cur, nb);
      const qVal = actionVals[nb] ?? -qTable.weights.drop;
      const nbB = queueToBucket(queues[nb] ?? 0).index;
      return (
        qVal -
        qTable.weights.queue * nbB * 1.4 -
        (edge ? edge.baseDelayMs * 0.03 : 0)
      );
    };

    let chosen = candidates[0];
    let bestScore = score(chosen.neighbor);
    for (let i = 1; i < candidates.length; i++) {
      const s = score(candidates[i].neighbor);
      if (s > bestScore) {
        bestScore = s;
        chosen = candidates[i];
      }
    }

    const nbB = queueToBucket(queues[chosen.neighbor] ?? 0).index;
    totalLatency += chosen.edge.baseDelayMs + nbB * 4;
    route.push(chosen.neighbor);
    visited.add(chosen.neighbor);
    prevHop = cur;
    cur = chosen.neighbor;

    if (cur === 'T') {
      return { route, latencyMs: totalLatency, reachable: true, dropsInStep: 0 };
    }
  }

  return { route, latencyMs: totalLatency, reachable: true, dropsInStep: 1 };
}

import {
  ALL_NEIGHBORS,
  NETWORK_EDGES,
  NODE_IDS,
  QUEUE_CAPACITY,
  NodeId,
  effectiveLinkDelayMs,
  getEdgeBetween,
  getNeighbors,
  isReachable,
  queueDelayMs,
  queueToBucket,
} from './topology';

export const MAX_LATENCY_SCALE_MS = 155;
export const MAX_HOPS = 6;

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

export interface AgentHyperparams {
  alpha: number;
  gamma: number;
  epsilonStart: number;
  epsilonEnd: number;
  episodes: number;
  seed: number;
}

export const DEFAULT_HYPERPARAMS: AgentHyperparams = {
  alpha: 0.1,
  gamma: 0.9,
  epsilonStart: 0.3,
  epsilonEnd: 0.05,
  episodes: 1500,
  seed: 42,
};

export interface AgentAblations {
  useQueueObs: boolean;
  useRttObs: boolean;
  usePriorShaping: boolean;
  useLoopGuard: boolean;
}

export const DEFAULT_ABLATIONS: AgentAblations = {
  useQueueObs: true,
  useRttObs: true,
  usePriorShaping: true,
  useLoopGuard: true,
};

export interface RewardBreakdown {
  deliver: number;
  latency: number;
  drop: number;
  queue: number;
  total: number;
}

export interface HopTraceEntry {
  from: NodeId;
  to: NodeId;
  stateKey: string;
  baseDelayMs: number;
  queueDelayMs: number;
  hopLatencyMs: number;
  fromQueueLen: number;
  toQueueLen: number;
  dropped: boolean;
  dropReason: string;
  chosenNextHop: NodeId;
  chosenBy: 'argmax_q' | 'loop_guard';
  stateSource: 'learned' | 'fallback' | 'prior';
  candidateQValues: Record<string, number>;
  rewardBreakdown: RewardBreakdown;
}

export interface LearningCurvePoint {
  episode: number;
  avgReturn: number;
  deliveryRate: number;
  avgLatencyMs: number;
  avgTdError: number;
  epsilon: number;
}

export interface TrainingTelemetry {
  points: LearningCurvePoint[];
  totalStates: number;
  visitedStates: number;
  coveragePct: number;
  durationMs: number;
}

export interface PolicyDiffScenario {
  label: string;
  beforeRoute: NodeId[];
  afterRoute: NodeId[];
  changed: boolean;
}

export interface PolicyDiffSummary {
  scenarios: PolicyDiffScenario[];
  changedCount: number;
}

export interface QTable {
  algo: 'q' | 'sarsa';
  weights: RewardWeights;
  hyperparams: AgentHyperparams;
  ablations: AgentAblations;
  seed: number;
  episodes: number;
  table: Record<NodeId, Map<string, Record<string, number>>>;
  visits: Record<NodeId, Map<string, number>>;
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

export interface RewardPreset {
  id: string;
  label: string;
  description: string;
  weights: RewardWeights;
}

export const REWARD_PRESETS: RewardPreset[] = [
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Default hierarchy: w_drop >> w_latency > w_queue.',
    weights: { ...DEFAULT_REWARD_WEIGHTS },
  },
  {
    id: 'latency_obsessed',
    label: 'Latency-Obsessed',
    description: 'High latency penalty encourages aggressive queue avoidance.',
    weights: { deliver: 6.0, latency: 20.0, drop: 15.0, queue: 2.0 },
  },
  {
    id: 'zero_queue',
    label: 'Zero Queue Cost',
    description: 'Ignores buffer occupancy penalty; waits for latency spikes or drops.',
    weights: { deliver: 10.0, latency: 2.0, drop: 50.0, queue: 0.0 },
  },
  {
    id: 'drop_indifferent',
    label: 'Drop-Indifferent',
    description: 'Reward-hacking preset: low drop penalty degrades failure avoidance.',
    weights: { deliver: 2.0, latency: 12.0, drop: 1.0, queue: 4.0 },
  },
];

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeRewardBreakdown({
  delivered,
  dropped,
  latencyMs = 46,
  latencyMaxMs = MAX_LATENCY_SCALE_MS,
  queueOccupancy = 0,
  queueCapacity = QUEUE_CAPACITY,
  weights = DEFAULT_REWARD_WEIGHTS,
}: RewardInput): RewardBreakdown {
  const safeLatMax = Math.max(1, latencyMaxMs);
  const safeQCap = Math.max(1, queueCapacity);
  const latNorm = Math.min(1.5, Math.max(0, latencyMs / safeLatMax));
  const qNorm = Math.min(1, Math.max(0, queueOccupancy / safeQCap));

  const deliver = +weights.deliver * (delivered ? 1 : 0);
  const latency = -weights.latency * latNorm;
  const drop = -weights.drop * (dropped ? 1 : 0);
  const queue = -weights.queue * qNorm;
  const rawTotal = deliver + latency + drop + queue;
  const total = Number.isFinite(rawTotal) ? rawTotal : -weights.drop;

  return { deliver, latency, drop, queue, total };
}

export function computeReward(input: RewardInput): number {
  return computeRewardBreakdown(input).total;
}

function latencyBucket(effectiveDelayMs: number): number {
  if (effectiveDelayMs <= 17) return 0;
  if (effectiveDelayMs <= 21) return 1;
  return 2;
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
  nbQueueLen: number,
  weights: RewardWeights,
  gamma: number,
  usePriorShaping: boolean
): number {
  if (!usePriorShaping) return 0;
  if (!isUp) return -weights.drop;
  const edge = getEdgeBetween(node, neighbor);
  const delay = edge ? edge.baseDelayMs : 20;
  const hopEst = hopDistanceHint(neighbor) + 1;
  const estLat = effectiveLinkDelayMs(delay, nbQueueLen) + hopEst * 16;
  return (
    weights.deliver * Math.pow(gamma, Math.max(0, hopEst - 1)) -
    weights.latency * (estLat / MAX_LATENCY_SCALE_MS) -
    weights.queue * (nbQueueLen / QUEUE_CAPACITY)
  );
}

export function observeLocalState(
  node: NodeId,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>,
  ablations: AgentAblations = DEFAULT_ABLATIONS
): { key: string; upMask: string } {
  const ownB = ablations.useQueueObs ? queueToBucket(queues[node] ?? 0).index : 0;
  const nbB: number[] = [];
  const nbUp: number[] = [];
  const nbLat: number[] = [];

  for (const { neighbor, edge } of ALL_NEIGHBORS[node]) {
    const nbQ = queues[neighbor] ?? 0;
    const bIdx = ablations.useQueueObs ? queueToBucket(nbQ).index : 0;
    const isUp = failedLinks.has(edge.id) ? 0 : 1;
    const effDelay = effectiveLinkDelayMs(edge.baseDelayMs, nbQ);
    nbB.push(bIdx);
    nbUp.push(isUp);
    nbLat.push(ablations.useRttObs ? (isUp ? latencyBucket(effDelay) : 2) : 1);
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
      const nbQ = queues[neighbor] ?? 0;
      actions[neighbor] = priorQ(
        node,
        neighbor,
        isUp,
        nbQ,
        qTable.weights,
        qTable.hyperparams.gamma,
        qTable.ablations.usePriorShaping
      );
    }
    map.set(stateKey, actions);
  }
  return actions;
}

export function getNodeStateSource(
  qTable: QTable,
  node: NodeId,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): { source: 'learned' | 'fallback' | 'prior'; visits: number } {
  const { key, upMask } = observeLocalState(node, queues, failedLinks, qTable.ablations);
  const visits = qTable.visits[node].get(key) ?? 0;
  if (qTable.table[node].has(key) && visits > 0) {
    return { source: 'learned', visits };
  }
  for (const k of qTable.table[node].keys()) {
    if (k.split('|')[2] === upMask) {
      return { source: 'fallback', visits: 0 };
    }
  }
  return { source: 'prior', visits: 0 };
}

export function getNodeActionValues(
  qTable: QTable,
  node: NodeId,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): Record<string, number> {
  const { key, upMask } = observeLocalState(node, queues, failedLinks, qTable.ablations);
  const stored = qTable.table[node].get(key);
  const out: Record<string, number> = {};

  for (const { neighbor, edge } of ALL_NEIGHBORS[node]) {
    const isUp = !failedLinks.has(edge.id);
    if (!isUp) {
      out[neighbor] = qTable.ablations.usePriorShaping
        ? Number((-qTable.weights.drop).toFixed(2))
        : Number((stored?.[neighbor] ?? 0).toFixed(2));
      continue;
    }

    const nbQ = queues[neighbor] ?? 0;
    const nbB = qTable.ablations.useQueueObs ? queueToBucket(nbQ).index : 0;
    let val: number;
    if (stored && neighbor in stored) {
      val = stored[neighbor];
    } else if (qTable.ablations.usePriorShaping) {
      const nbEntries = ALL_NEIGHBORS[node];
      const nbIdx = nbEntries.findIndex((entry) => entry.neighbor === neighbor);
      const exactNbMatches: number[] = [];
      const maskMatches: number[] = [];
      for (const [k, acts] of qTable.table[node].entries()) {
        const parts = k.split('|');
        if (parts[2] === upMask && neighbor in acts) {
          maskMatches.push(acts[neighbor]);
          const nbBuckets = parts[1].split(',');
          if (nbIdx >= 0 && nbBuckets[nbIdx] === String(nbB)) {
            exactNbMatches.push(acts[neighbor]);
          }
        }
      }
      const chosenMatches = exactNbMatches.length > 0 ? exactNbMatches : maskMatches;
      if (chosenMatches.length > 0) {
        const avg = chosenMatches.reduce((a, b) => a + b, 0) / chosenMatches.length;
        val =
          exactNbMatches.length > 0
            ? avg
            : avg - qTable.weights.queue * (nbQ / QUEUE_CAPACITY);
      } else {
        val = priorQ(node, neighbor, true, nbQ, qTable.weights, qTable.hyperparams.gamma, true);
      }
    } else {
      val = 0;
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

export function countVisitedStates(qTable: QTable): number {
  return NODE_IDS.reduce((sum, nid) => sum + qTable.visits[nid].size, 0);
}

export function cloneQTable(src: QTable): QTable {
  const table = {} as Record<NodeId, Map<string, Record<string, number>>>;
  const visits = {} as Record<NodeId, Map<string, number>>;
  for (const nid of NODE_IDS) {
    const tMap = new Map<string, Record<string, number>>();
    for (const [k, v] of src.table[nid].entries()) tMap.set(k, { ...v });
    table[nid] = tMap;
    visits[nid] = new Map(src.visits[nid]);
  }
  return {
    algo: src.algo,
    weights: { ...src.weights },
    hyperparams: { ...src.hyperparams },
    ablations: { ...src.ablations },
    seed: src.seed,
    episodes: src.episodes,
    table,
    visits,
  };
}

function sanitizeWeights(weights: RewardWeights): RewardWeights {
  return {
    deliver: Math.max(0, Number.isFinite(weights.deliver) ? weights.deliver : 0),
    latency: Math.max(0, Number.isFinite(weights.latency) ? weights.latency : 0),
    drop: Math.max(0, Number.isFinite(weights.drop) ? weights.drop : 0),
    queue: Math.max(0, Number.isFinite(weights.queue) ? weights.queue : 0),
  };
}

function sanitizeHyperparams(hp: Partial<AgentHyperparams>): AgentHyperparams {
  return {
    alpha: Math.max(0.01, Math.min(1, hp.alpha ?? DEFAULT_HYPERPARAMS.alpha)),
    gamma: Math.max(0, Math.min(0.99, hp.gamma ?? DEFAULT_HYPERPARAMS.gamma)),
    epsilonStart: Math.max(0, Math.min(1, hp.epsilonStart ?? DEFAULT_HYPERPARAMS.epsilonStart)),
    epsilonEnd: Math.max(0, Math.min(1, hp.epsilonEnd ?? DEFAULT_HYPERPARAMS.epsilonEnd)),
    episodes: Math.max(0, Math.min(10000, Math.round(hp.episodes ?? DEFAULT_HYPERPARAMS.episodes))),
    seed: Math.round(hp.seed ?? DEFAULT_HYPERPARAMS.seed),
  };
}

export function trainAgentTable(
  weights: RewardWeights = DEFAULT_REWARD_WEIGHTS,
  hyperparamsInput: Partial<AgentHyperparams> = DEFAULT_HYPERPARAMS,
  ablationsInput: Partial<AgentAblations> = DEFAULT_ABLATIONS,
  algo: 'q' | 'sarsa' = 'q'
): { qTable: QTable; telemetry: TrainingTelemetry } {
  const t0 = performance.now();
  const safeWeights = sanitizeWeights(weights);
  const hp = sanitizeHyperparams(hyperparamsInput);
  const ablations: AgentAblations = { ...DEFAULT_ABLATIONS, ...ablationsInput };

  const table = NODE_IDS.reduce(
    (acc, nid) => {
      acc[nid] = new Map();
      return acc;
    },
    {} as Record<NodeId, Map<string, Record<string, number>>>
  );
  const visits = NODE_IDS.reduce(
    (acc, nid) => {
      acc[nid] = new Map();
      return acc;
    },
    {} as Record<NodeId, Map<string, number>>
  );

  const qTable: QTable = {
    algo,
    weights: safeWeights,
    hyperparams: hp,
    ablations,
    seed: hp.seed,
    episodes: hp.episodes,
    table,
    visits,
  };

  const rand = mulberry32(hp.seed);
  const bucketCount = Math.max(1, Math.min(25, Math.ceil(hp.episodes / 20)));
  const bucketSize = Math.max(1, Math.ceil(Math.max(1, hp.episodes) / bucketCount));
  const points: LearningCurvePoint[] = [];

  let bReturn = 0;
  let bDelivered = 0;
  let bLatency = 0;
  let bTd = 0;
  let bTdSteps = 0;
  let bCount = 0;

  type NeighborChoice = { neighbor: NodeId; edge: (typeof NETWORK_EDGES)[number] };
  const chooseAction = (
    qActions: Record<string, number>,
    candidates: NeighborChoice[],
    eps: number
  ): NeighborChoice =>
    rand() < eps
      ? candidates[Math.floor(rand() * candidates.length)]
      : candidates.reduce((best, item) =>
          (qActions[item.neighbor] ?? -safeWeights.drop) >
          (qActions[best.neighbor] ?? -safeWeights.drop)
            ? item
            : best
        );

  for (let ep = 0; ep < hp.episodes; ep++) {
    const progress = hp.episodes <= 1 ? 1 : ep / (hp.episodes - 1);
    const eps = Math.max(
      Math.min(hp.epsilonStart, hp.epsilonEnd),
      hp.epsilonStart + (hp.epsilonEnd - hp.epsilonStart) * progress
    );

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
    let epReturn = 0;
    let epLat = 0;
    let epDelivered = false;

    const pickCandidates = (node: NodeId, prev: NodeId | null) => {
      const upNbs = getNeighbors(node, failedLinks);
      const nonBack = upNbs.filter(({ neighbor }) => neighbor !== prev);
      return nonBack.length > 0 ? nonBack : upNbs;
    };

    let curObs = observeLocalState(cur, queues, failedLinks, ablations).key;
    let curActions = ensureState(qTable, cur, curObs, queues, failedLinks);
    const initialCands = pickCandidates(cur, null);
    let curChoice: NeighborChoice | null =
      initialCands.length > 0 ? chooseAction(curActions, initialCands, eps) : null;

    for (let hop = 0; hop < MAX_HOPS && cur !== 'T' && curChoice; hop++) {
      const currentNode: NodeId = cur;
      qTable.visits[currentNode].set(curObs, (qTable.visits[currentNode].get(curObs) ?? 0) + 1);
      const upNbs = getNeighbors(currentNode, failedLinks);

      if (rand() < eps * 0.25 && ALL_NEIGHBORS[currentNode].length > upNbs.length) {
        const downNbs: NeighborChoice[] = ALL_NEIGHBORS[currentNode].filter(({ edge }) =>
          failedLinks.has(edge.id)
        );
        if (downNbs.length > 0) {
          const picked = downNbs[Math.floor(rand() * downNbs.length)].neighbor;
          const rDown = computeReward({
            delivered: false,
            dropped: true,
            latencyMs: MAX_LATENCY_SCALE_MS,
            queueOccupancy: queues[currentNode],
            weights: safeWeights,
          });
          curActions[picked] = curActions[picked] + hp.alpha * (rDown - curActions[picked]);
        }
      }

      const nbQ = queues[curChoice.neighbor];
      const stepLat = effectiveLinkDelayMs(curChoice.edge.baseDelayMs, nbQ);
      const dropped = nbQ >= QUEUE_CAPACITY;
      const delivered = curChoice.neighbor === 'T' && !dropped;

      const r = computeReward({
        delivered,
        dropped,
        latencyMs: stepLat,
        queueOccupancy: nbQ,
        weights: safeWeights,
      });
      epReturn += r;
      epLat += stepLat;

      let target: number;
      let nextObs = '';
      let nextActions: Record<string, number> | null = null;
      let nextCands: NeighborChoice[] = [];
      let nextChoice: NeighborChoice | null = null;

      if (delivered || dropped) {
        target = r;
        epDelivered = delivered;
      } else {
        nextObs = observeLocalState(curChoice.neighbor, queues, failedLinks, ablations).key;
        nextActions = ensureState(qTable, curChoice.neighbor, nextObs, queues, failedLinks);
        nextCands = pickCandidates(curChoice.neighbor, cur);
        if (algo === 'sarsa' && nextCands.length > 0) {
          nextChoice = chooseAction(nextActions, nextCands, eps);
          target = r + hp.gamma * (nextActions[nextChoice.neighbor] ?? -safeWeights.drop);
        } else {
          const nextUpVals = getNeighbors(curChoice.neighbor, failedLinks).map(
            ({ neighbor }) => nextActions![neighbor] ?? -safeWeights.drop
          );
          const maxNext = nextUpVals.length > 0 ? Math.max(...nextUpVals) : -safeWeights.drop;
          target = r + hp.gamma * maxNext;
        }
      }

      const tdErr = target - curActions[curChoice.neighbor];
      curActions[curChoice.neighbor] = curActions[curChoice.neighbor] + hp.alpha * tdErr;
      bTd += Math.abs(tdErr);
      bTdSteps += 1;

      if (delivered || dropped) break;

      cur = curChoice.neighbor;
      curObs = nextObs;
      curActions = nextActions!;
      curChoice = nextChoice ?? (nextCands.length > 0 ? chooseAction(curActions, nextCands, eps) : null);
    }

    bReturn += epReturn;
    bDelivered += epDelivered ? 1 : 0;
    bLatency += epLat;
    bCount += 1;

    if ((ep + 1) % bucketSize === 0 || ep === hp.episodes - 1) {
      points.push({
        episode: ep + 1,
        avgReturn: Number((bReturn / Math.max(1, bCount)).toFixed(2)),
        deliveryRate: Number(((bDelivered / Math.max(1, bCount)) * 100).toFixed(1)),
        avgLatencyMs: Number((bLatency / Math.max(1, bCount)).toFixed(1)),
        avgTdError: Number((bTd / Math.max(1, bTdSteps)).toFixed(3)),
        epsilon: Number(eps.toFixed(3)),
      });
      bReturn = 0;
      bDelivered = 0;
      bLatency = 0;
      bTd = 0;
      bTdSteps = 0;
      bCount = 0;
    }
  }

  // Healthy-state polish only when prior shaping is enabled (keeps ablations pure & honest)
  if (hp.episodes > 0 && ablations.usePriorShaping) {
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
        const sKey = observeLocalState(nid, cleanQueues, emptyFailed, ablations).key;
        const actions = ensureState(qTable, nid, sKey, cleanQueues, emptyFailed);
        qTable.visits[nid].set(sKey, (qTable.visits[nid].get(sKey) ?? 0) + 1);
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
            const ns = observeLocalState(neighbor, cleanQueues, emptyFailed, ablations).key;
            const na = ensureState(qTable, neighbor, ns, cleanQueues, emptyFailed);
            const vals = Object.values(na);
            target = r + hp.gamma * (vals.length > 0 ? Math.max(...vals) : 0);
          }
          actions[neighbor] = actions[neighbor] + 0.25 * (target - actions[neighbor]);
        }
      }
    }
  }

  const totalStates = countQStates(qTable);
  const visitedStates = countVisitedStates(qTable);
  const coveragePct =
    totalStates > 0 ? Number(((visitedStates / totalStates) * 100).toFixed(1)) : 0;

  return {
    qTable,
    telemetry: {
      points,
      totalStates,
      visitedStates,
      coveragePct,
      durationMs: Number((performance.now() - t0).toFixed(2)),
    },
  };
}

/**
 * Backward-compatible wrapper used by existing Phase 0 callers/tests.
 */
export function trainQTable(
  weights: RewardWeights = DEFAULT_REWARD_WEIGHTS,
  episodes = 1500,
  seed = 42
): QTable {
  return trainAgentTable(
    weights,
    { ...DEFAULT_HYPERPARAMS, episodes, seed },
    DEFAULT_ABLATIONS,
    'q'
  ).qTable;
}

/**
 * Online continual Q-learning update using real transition rewards emitted by the FIFO network.
 */
export function onlineUpdateQTable(
  qTable: QTable,
  hopTrace: HopTraceEntry[],
  failedLinks: Set<string>
): void {
  const alpha = qTable.hyperparams.alpha;
  const gamma = qTable.hyperparams.gamma;

  for (let i = 0; i < hopTrace.length; i++) {
    const hop = hopTrace[i];
    const map = qTable.table[hop.from];
    let actions = map.get(hop.stateKey);
    if (!actions) {
      actions = {};
      for (const { neighbor, edge } of ALL_NEIGHBORS[hop.from]) {
        const isUp = !failedLinks.has(edge.id);
        actions[neighbor] = priorQ(
          hop.from,
          neighbor,
          isUp,
          0,
          qTable.weights,
          gamma,
          qTable.ablations.usePriorShaping
        );
      }
      map.set(hop.stateKey, actions);
    }

    qTable.visits[hop.from].set(hop.stateKey, (qTable.visits[hop.from].get(hop.stateKey) ?? 0) + 1);
    const r = hop.rewardBreakdown.total;
    let target = r;
    if (!hop.dropped && hop.to !== 'T' && i + 1 < hopTrace.length) {
      const nextHop = hopTrace[i + 1];
      const nextMax = Math.max(...Object.values(nextHop.candidateQValues));
      target = r + gamma * (Number.isFinite(nextMax) ? nextMax : 0);
    }

    const prevVal = actions[hop.to] ?? 0;
    actions[hop.to] = prevVal + alpha * (target - prevVal);
  }
}

export function selectQRoute(
  qTable: QTable,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): {
  route: NodeId[];
  latencyMs: number;
  reachable: boolean;
  dropsInStep: number;
  hopTrace: HopTraceEntry[];
} {
  if (!isReachable('S', 'T', failedLinks)) {
    return { route: [], latencyMs: 0, reachable: false, dropsInStep: 1, hopTrace: [] };
  }

  const route: NodeId[] = ['S'];
  const visited = new Set<NodeId>(['S']);
  const hopTrace: HopTraceEntry[] = [];
  let cur: NodeId = 'S';
  let prevHop: NodeId | null = null;
  let totalLatency = 0;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const upNbs = getNeighbors(cur, failedLinks);
    if (upNbs.length === 0) {
      return { route, latencyMs: 0, reachable: false, dropsInStep: 1, hopTrace };
    }

    const fresh = upNbs.filter(({ neighbor }) => !visited.has(neighbor));
    const nonBack = upNbs.filter(({ neighbor }) => neighbor !== prevHop);
    const candidates = qTable.ablations.useLoopGuard
      ? fresh.length > 0
        ? fresh
        : nonBack.length > 0
          ? nonBack
          : upNbs
      : upNbs;

    const { key: stateKey } = observeLocalState(cur, queues, failedLinks, qTable.ablations);
    const { source: stateSource } = getNodeStateSource(qTable, cur, queues, failedLinks);
    const actionVals = getNodeActionValues(qTable, cur, queues, failedLinks);
    const candidateQValues: Record<string, number> = {};
    for (const { neighbor } of candidates) {
      candidateQValues[neighbor] = actionVals[neighbor] ?? -qTable.weights.drop;
    }

    const pickArgmax = (pool: typeof upNbs) => {
      let best = pool[0];
      let bestVal = actionVals[best.neighbor] ?? -qTable.weights.drop;
      for (let i = 1; i < pool.length; i++) {
        const val = actionVals[pool[i].neighbor] ?? -qTable.weights.drop;
        if (val > bestVal) {
          bestVal = val;
          best = pool[i];
        }
      }
      return best;
    };

    const rawBest = pickArgmax(upNbs);
    const chosen = pickArgmax(candidates);
    const chosenBy: 'argmax_q' | 'loop_guard' =
      chosen.neighbor === rawBest.neighbor ? 'argmax_q' : 'loop_guard';

    const fromQueueLen = queues[cur] ?? 0;
    const toQueueLen = queues[chosen.neighbor] ?? 0;
    const qDelay = queueDelayMs(toQueueLen);
    const hopLatencyMs = effectiveLinkDelayMs(chosen.edge.baseDelayMs, toQueueLen);
    const dropped = toQueueLen >= QUEUE_CAPACITY;
    const delivered = chosen.neighbor === 'T' && !dropped;

    const rewardBreakdown = computeRewardBreakdown({
      delivered,
      dropped,
      latencyMs: hopLatencyMs,
      queueOccupancy: toQueueLen,
      weights: qTable.weights,
    });

    hopTrace.push({
      from: cur,
      to: chosen.neighbor,
      stateKey,
      baseDelayMs: chosen.edge.baseDelayMs,
      queueDelayMs: qDelay,
      hopLatencyMs,
      fromQueueLen,
      toQueueLen,
      dropped,
      dropReason: dropped ? `buffer full ${QUEUE_CAPACITY}/${QUEUE_CAPACITY}` : '',
      chosenNextHop: chosen.neighbor,
      chosenBy,
      stateSource,
      candidateQValues,
      rewardBreakdown,
    });

    totalLatency += hopLatencyMs;
    route.push(chosen.neighbor);
    visited.add(chosen.neighbor);
    prevHop = cur;
    cur = chosen.neighbor;

    if (dropped) {
      return { route, latencyMs: totalLatency, reachable: true, dropsInStep: 1, hopTrace };
    }
    if (cur === 'T') {
      return { route, latencyMs: totalLatency, reachable: true, dropsInStep: 0, hopTrace };
    }
  }

  return { route, latencyMs: totalLatency, reachable: true, dropsInStep: 1, hopTrace };
}

export function computePolicyDiff(before: QTable, after: QTable): PolicyDiffSummary {
  const zeroQ: Record<NodeId, number> = {
    S: 0,
    A: 0,
    B: 0,
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    T: 0,
  };
  const probes: Array<{ label: string; queues: Record<NodeId, number>; failed: string[] }> = [
    { label: 'Nominal (1×)', queues: zeroQ, failed: [] },
    { label: 'Congestion D=10', queues: { ...zeroQ, D: 10 }, failed: [] },
    { label: 'Fail D–T', queues: zeroQ, failed: ['D-T'] },
    { label: 'Fail B–D', queues: zeroQ, failed: ['B-D'] },
  ];

  const scenarios: PolicyDiffScenario[] = probes.map((p) => {
    const fSet = new Set(p.failed);
    const beforeRoute = selectQRoute(before, p.queues, fSet).route;
    const afterRoute = selectQRoute(after, p.queues, fSet).route;
    return {
      label: p.label,
      beforeRoute,
      afterRoute,
      changed: beforeRoute.join(',') !== afterRoute.join(','),
    };
  });

  return {
    scenarios,
    changedCount: scenarios.filter((s) => s.changed).length,
  };
}

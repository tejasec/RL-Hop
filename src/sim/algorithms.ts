import {
  ALL_NEIGHBORS,
  NETWORK_EDGES,
  NODE_IDS,
  NodeId,
  ROUTER_NODES,
  effectiveLinkDelayMs,
  getEdgeBetween,
  getNeighbors,
  isReachable,
} from './topology';

export type RoutingAlgorithmId =
  | 'q_frozen'
  | 'q_online'
  | 'sarsa'
  | 'dqn_policy'
  | 'dijkstra_ospf'
  | 'dijkstra_frr'
  | 'ospf_dynamic'
  | 'ecmp'
  | 'bellman_ford'
  | 'backpressure';

export interface AlgorithmMeta {
  id: RoutingAlgorithmId;
  label: string;
  shortLabel: string;
  badge: string;
  category: 'rl' | 'classical';
  description: string;
}

export const ALGORITHM_META: Record<RoutingAlgorithmId, AlgorithmMeta> = {
  q_frozen: {
    id: 'q_frozen',
    label: 'Q-Learning (Frozen)',
    shortLabel: 'Q-Frozen',
    badge: 'ADAPTIVE RL',
    category: 'rl',
    description: 'Off-policy tabular Q-learning trained offline and evaluated frozen (ε = 0).',
  },
  q_online: {
    id: 'q_online',
    label: 'Q-Learning (Online)',
    shortLabel: 'Q-Online',
    badge: 'ONLINE RL',
    category: 'rl',
    description: 'Updates local Q-values live on every tick from real isolated FIFO rewards.',
  },
  sarsa: {
    id: 'sarsa',
    label: 'SARSA (On-Policy)',
    shortLabel: 'SARSA',
    badge: 'ON-POLICY RL',
    category: 'rl',
    description: 'On-policy RL updating via Q(s′, a′); tends toward safer margins near congestion.',
  },
  dqn_policy: {
    id: 'dqn_policy',
    label: 'DQN Policy (MLP 6→16→1)',
    shortLabel: 'DQN (MLP)',
    badge: 'NEURAL RL',
    category: 'rl',
    description: 'Graph-invariant neural policy generalizing zero-shot across unseen topologies.',
  },
  dijkstra_ospf: {
    id: 'dijkstra_ospf',
    label: 'Dijkstra (OSPF SPF)',
    shortLabel: 'OSPF SPF',
    badge: 'STATIC BASELINE',
    category: 'classical',
    description: 'Static shortest-path link-state routing with configurable SPF hold-down timer.',
  },
  dijkstra_frr: {
    id: 'dijkstra_frr',
    label: 'Dijkstra (BFD + FRR)',
    shortLabel: 'BFD + FRR',
    badge: 'FAST REROUTE',
    category: 'classical',
    description: 'Fast-failure-detection baseline (1-tick / 250ms reconvergence) without congestion awareness.',
  },
  ospf_dynamic: {
    id: 'ospf_dynamic',
    label: 'Dynamic OSPF (Queue Cost)',
    shortLabel: 'Dyn-OSPF',
    badge: 'DYNAMIC OSPF',
    category: 'classical',
    description: 'Recomputes Dijkstra each tick using live queue delay; exposes route oscillation under bursts.',
  },
  ecmp: {
    id: 'ecmp',
    label: 'ECMP (Equal-Cost)',
    shortLabel: 'ECMP',
    badge: 'LOAD BALANCED',
    category: 'classical',
    description: 'Splits traffic round-robin across equal-cost shortest paths when ties exist.',
  },
  bellman_ford: {
    id: 'bellman_ford',
    label: 'Bellman-Ford / RIP',
    shortLabel: 'Bellman-Ford',
    badge: 'DISTANCE VECTOR',
    category: 'classical',
    description: 'Decentralized distance-vector exchange showing hop-by-hop reconvergence delay.',
  },
  backpressure: {
    id: 'backpressure',
    label: 'Backpressure Routing',
    shortLabel: 'Backpressure',
    badge: 'QUEUE THEORY',
    category: 'classical',
    description: 'Non-ML adaptive baseline routing along queue differentials (ownQ − neighborQ).',
  },
};

export const ALGORITHM_IDS = Object.keys(ALGORITHM_META) as RoutingAlgorithmId[];

export function isValidAlgorithmId(value: unknown): value is RoutingAlgorithmId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ALGORITHM_META, value);
}

/**
 * Queue-aware shortest path using live effectiveLinkDelayMs(base, neighborQueueLen).
 * Also serves as the omniscient per-tick oracle baseline for regret measurement.
 */
export function computeOraclePath(
  source: NodeId,
  target: NodeId,
  failedLinks: Set<string>,
  queues: Record<NodeId, number>
): { path: NodeId[]; latencyMs: number; reachable: boolean } {
  if (!isReachable(source, target, failedLinks)) {
    return { path: [], latencyMs: 0, reachable: false };
  }

  const dist = {} as Record<NodeId, number>;
  const prev: Partial<Record<NodeId, NodeId>> = {};
  const unvisited = new Set<NodeId>();

  for (const node of ROUTER_NODES) {
    dist[node.id] = Infinity;
    unvisited.add(node.id);
  }
  dist[source] = 0;

  while (unvisited.size > 0) {
    let current: NodeId | null = null;
    let smallest = Infinity;
    for (const id of unvisited) {
      if (dist[id] < smallest) {
        smallest = dist[id];
        current = id;
      }
    }
    if (current === null || current === target || smallest === Infinity) break;
    unvisited.delete(current);

    for (const { neighbor, edge } of getNeighbors(current, failedLinks)) {
      if (!unvisited.has(neighbor)) continue;
      const alt = dist[current] + effectiveLinkDelayMs(edge.baseDelayMs, queues[neighbor] ?? 0);
      if (alt < dist[neighbor]) {
        dist[neighbor] = alt;
        prev[neighbor] = current;
      }
    }
  }

  const path: NodeId[] = [];
  let cursor: NodeId | undefined = target;
  while (cursor) {
    path.unshift(cursor);
    if (cursor === source) break;
    cursor = prev[cursor];
  }
  if (path[0] !== source) return { path: [], latencyMs: 0, reachable: false };
  return { path, latencyMs: dist[target], reachable: true };
}

/**
 * Returns all exact equal-cost shortest paths (using base propagation delays).
 */
export function computeEcmpPaths(
  source: NodeId,
  target: NodeId,
  failedLinks: Set<string>
): NodeId[][] {
  if (!isReachable(source, target, failedLinks)) return [];

  const dist = {} as Record<NodeId, number>;
  const preds = {} as Record<NodeId, NodeId[]>;
  const unvisited = new Set<NodeId>();

  for (const node of ROUTER_NODES) {
    dist[node.id] = Infinity;
    preds[node.id] = [];
    unvisited.add(node.id);
  }
  dist[source] = 0;

  while (unvisited.size > 0) {
    let current: NodeId | null = null;
    let smallest = Infinity;
    for (const id of unvisited) {
      if (dist[id] < smallest) {
        smallest = dist[id];
        current = id;
      }
    }
    if (current === null || smallest === Infinity) break;
    unvisited.delete(current);

    for (const edge of NETWORK_EDGES) {
      if (failedLinks.has(edge.id)) continue;
      let neighbor: NodeId | null = null;
      if (edge.from === current) neighbor = edge.to;
      else if (edge.to === current) neighbor = edge.from;
      if (!neighbor || !unvisited.has(neighbor)) continue;

      const alt = dist[current] + edge.baseDelayMs;
      if (alt < dist[neighbor]) {
        dist[neighbor] = alt;
        preds[neighbor] = [current];
      } else if (alt === dist[neighbor]) {
        preds[neighbor].push(current);
      }
    }
  }

  const results: NodeId[][] = [];
  const dfs = (node: NodeId, acc: NodeId[]) => {
    if (results.length >= 8) return;
    if (node === source) {
      results.push([source, ...acc]);
      return;
    }
    for (const p of preds[node]) {
      dfs(p, [node, ...acc]);
    }
  };
  if (Number.isFinite(dist[target])) {
    dfs(target, []);
  }
  return results;
}

/**
 * Non-ML adaptive queue-differential routing (classic Lyapunov backpressure intuition).
 * Picks neighbor maximizing (ownQueue - neighborQueue) + hop-distance progress bias.
 */
export function computeBackpressureRoute(
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): NodeId[] {
  if (!isReachable('S', 'T', failedLinks)) return [];

  // BFS hop distance to T on current up graph for loop-free progress tie-break
  const hopsToT = {} as Record<NodeId, number>;
  for (const id of NODE_IDS) hopsToT[id] = 99;
  hopsToT.T = 0;
  const bfsQueue: NodeId[] = ['T'];
  while (bfsQueue.length > 0) {
    const cur = bfsQueue.shift()!;
    for (const { neighbor } of getNeighbors(cur, failedLinks)) {
      if (hopsToT[neighbor] > hopsToT[cur] + 1) {
        hopsToT[neighbor] = hopsToT[cur] + 1;
        bfsQueue.push(neighbor);
      }
    }
  }

  const route: NodeId[] = ['S'];
  const visited = new Set<NodeId>(['S']);
  let cur: NodeId = 'S';

  for (let hop = 0; hop < 6 && cur !== 'T'; hop++) {
    const up = getNeighbors(cur, failedLinks);
    if (up.length === 0) return [];
    const fresh = up.filter(({ neighbor }) => !visited.has(neighbor));
    const pool = fresh.length > 0 ? fresh : up;

    const ownQ = queues[cur] ?? 0;
    let best = pool[0];
    let bestScore = -Infinity;
    for (const item of pool) {
      const nbQ = queues[item.neighbor] ?? 0;
      const qDiff = ownQ - nbQ;
      const progress = hopsToT[cur] - hopsToT[item.neighbor];
      const score = qDiff * 2.0 + progress * 5.0 - item.edge.baseDelayMs * 0.1;
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    route.push(best.neighbor);
    visited.add(best.neighbor);
    cur = best.neighbor;
  }

  return cur === 'T' ? route : [];
}

const BELLMAN_INFINITY = 400;

export interface BellmanFordState {
  dist: Record<NodeId, number>;
  nextHop: Partial<Record<NodeId, NodeId>>;
  route: NodeId[];
}

export function createBellmanFordState(): BellmanFordState {
  const dist = {} as Record<NodeId, number>;
  for (const id of NODE_IDS) dist[id] = id === 'T' ? 0 : BELLMAN_INFINITY;
  return { dist, nextHop: {}, route: [] };
}

/**
 * Synchronous 1-round distance-vector exchange across adjacent up links.
 * Naturally exhibits multi-tick reconvergence delay and transient loops on breaks.
 */
export function stepBellmanFord(
  prev: BellmanFordState,
  failedLinks: Set<string>
): BellmanFordState {
  const nextDist = {} as Record<NodeId, number>;
  const nextHop: Partial<Record<NodeId, NodeId>> = {};
  nextDist.T = 0;

  for (const nid of NODE_IDS) {
    if (nid === 'T') continue;
    let bestCost = BELLMAN_INFINITY;
    let bestNb: NodeId | undefined;

    for (const { neighbor, edge } of ALL_NEIGHBORS[nid]) {
      if (failedLinks.has(edge.id)) continue;
      const cand = Math.min(BELLMAN_INFINITY, edge.baseDelayMs + prev.dist[neighbor]);
      if (cand < bestCost) {
        bestCost = cand;
        bestNb = neighbor;
      }
    }
    nextDist[nid] = bestCost;
    if (bestNb && bestCost < BELLMAN_INFINITY) {
      nextHop[nid] = bestNb;
    }
  }

  const route: NodeId[] = ['S'];
  const seen = new Set<NodeId>(['S']);
  let cur: NodeId = 'S';
  for (let hop = 0; hop < 6 && cur !== 'T'; hop++) {
    const nh: NodeId | undefined = nextHop[cur];
    if (!nh || seen.has(nh)) break;
    const edge = getEdgeBetween(cur, nh);
    if (!edge || failedLinks.has(edge.id)) break;
    route.push(nh);
    seen.add(nh);
    cur = nh;
  }

  return {
    dist: nextDist,
    nextHop,
    route: cur === 'T' ? route : [],
  };
}

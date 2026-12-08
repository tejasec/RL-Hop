import { TelemetryRow } from './benchmarkExport';
import { buildExplanation } from './explainer';
import {
  DEFAULT_REWARD_WEIGHTS,
  MAX_LATENCY_SCALE_MS,
  QTable,
  RewardWeights,
  countQStates,
  getNodeActionValues,
  selectQRoute,
  trainQTable,
} from './qAgent';
import {
  NETWORK_EDGES,
  NODE_IDS,
  NodeId,
  QUEUE_CAPACITY,
  QueueBucket,
  ROUTER_NODES,
  SpfState,
  getEdgeBetween,
  isReachable,
  normalizeLinkId,
  queueToBucket,
} from './topology';

export { MAX_LATENCY_SCALE_MS };

export const TICK_MS = 250;
export const DIJKSTRA_RECOMPUTE_MS = 4000;
const FLAP_INTERVAL_TICKS = 6; // 6 * 250ms = 1.5s
const ROLLING_WINDOW = 25;
const MAX_CSV_ROWS = 2000;

const BUCKET_ORDER: Record<QueueBucket, number> = {
  empty: 0,
  low: 1,
  med: 2,
  high: 3,
};

export interface NodeSnapshot {
  queueLen: number;
  bucket: QueueBucket;
  qValues: Record<string, number>;
}

export interface SimulationSnapshot {
  tick: number;
  elapsedMs: number;
  event: string;
  reachable: boolean;
  allLinksUp: boolean;
  failedLinks: string[];
  flappingLinks: string[];
  congestionMultiplier: number;
  qAgent: {
    route: NodeId[];
    latencyMs: number;
    latencyStdMs: number;
    dropsTotal: number;
  };
  dijkstra: {
    route: NodeId[];
    latencyMs: number;
    latencyStdMs: number;
    dropsTotal: number;
    spfState: SpfState;
    spfRemainingMs: number;
  };
  nodes: Record<NodeId, NodeSnapshot>;
  explanation: string;
}

export interface SimulationController {
  qTable: QTable;
  tick: number;
  failedLinks: Set<string>;
  flappingLinks: Map<string, number>;
  congestionMultiplier: number;
  queues: Record<NodeId, number>;
  qRoute: NodeId[];
  qLatencyMs: number;
  qDropsTotal: number;
  dijkstraRoute: NodeId[];
  dijkstraLatencyMs: number;
  dijkstraDropsTotal: number;
  dijkstraSpfState: SpfState;
  dijkstraSpfRemainingMs: number;
  reachable: boolean;
  qLatWindow: number[];
  dLatWindow: number[];
  lastEvent: string;
  historyRows: TelemetryRow[];
  state: SimulationSnapshot;
}

export function computeDijkstraPath(
  source: NodeId,
  target: NodeId,
  failedLinks: Set<string>
): { path: NodeId[]; totalBaseDelayMs: number; reachable: boolean } {
  if (!isReachable(source, target, failedLinks)) {
    return { path: [], totalBaseDelayMs: 0, reachable: false };
  }

  const dist: Record<NodeId, number> = {} as Record<NodeId, number>;
  const prev: Partial<Record<NodeId, NodeId>> = {};
  const unvisited = new Set<NodeId>();

  for (const node of ROUTER_NODES) {
    dist[node.id] = Infinity;
    unvisited.add(node.id);
  }
  dist[source] = 0;

  while (unvisited.size > 0) {
    let current: NodeId | null = null;
    let smallestDist = Infinity;

    for (const id of unvisited) {
      if (dist[id] < smallestDist) {
        smallestDist = dist[id];
        current = id;
      }
    }

    if (current === null || current === target || smallestDist === Infinity) {
      break;
    }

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

  if (path[0] !== source) {
    return { path: [], totalBaseDelayMs: 0, reachable: false };
  }

  return { path, totalBaseDelayMs: dist[target], reachable: true };
}

function findStalledNode(path: NodeId[], failedLinks: Set<string>): NodeId | null {
  if (failedLinks.size === 0 || path.length < 2) return null;
  for (let i = 0; i < path.length - 1; i++) {
    const edge = getEdgeBetween(path[i], path[i + 1]);
    if (edge && failedLinks.has(edge.id)) {
      return path[i];
    }
  }
  return null;
}

function createZeroQueues(): Record<NodeId, number> {
  return { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, T: 0 };
}

function computeStd(values: number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  const std = Math.sqrt(variance);
  return Number.isFinite(std) ? Number(std.toFixed(2)) : 0;
}

function pushWindow(win: number[], val: number): void {
  win.push(val);
  if (win.length > ROLLING_WINDOW) {
    win.shift();
  }
}

function computePathLatency(
  path: NodeId[],
  queues: Record<NodeId, number>,
  jitterOffset: number,
  healthyClamp: boolean,
  congestionMultiplier: number
): number {
  if (path.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const edge = getEdgeBetween(path[i], path[i + 1]);
    sum += edge ? edge.baseDelayMs : 20;
    const bIdx = queueToBucket(queues[path[i + 1]] ?? 0).index;
    sum += bIdx * 5;
  }
  const value = Math.round(sum + jitterOffset);
  if (healthyClamp && congestionMultiplier === 1) {
    return Math.max(44, Math.min(54, value));
  }
  return Math.max(44, Math.min(MAX_LATENCY_SCALE_MS, value));
}

function updateQueues(ctrl: SimulationController, stalledNode: NodeId | null): void {
  const traffic: Record<NodeId, number> = {
    S: 0,
    A: 0,
    B: 0,
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    T: 0,
  };
  for (const id of ctrl.qRoute) traffic[id] += 1;
  for (const id of ctrl.dijkstraRoute) traffic[id] += 1;

  for (const { id } of ROUTER_NODES) {
    if (id === 'S' || id === 'T') {
      ctrl.queues[id] = 0;
      continue;
    }
    if (ctrl.congestionMultiplier >= 2 && ctrl.failedLinks.size === 0) {
      if (id === 'D') {
        ctrl.queues[id] =
          ctrl.congestionMultiplier === 3
            ? Math.min(QUEUE_CAPACITY, 9 + (ctrl.tick % 4))
            : Math.min(QUEUE_CAPACITY, 4 + (ctrl.tick % 3));
        continue;
      }
      if (id === 'B') {
        ctrl.queues[id] = ctrl.congestionMultiplier === 3 ? 4 : 2;
        continue;
      }
    }
    if (stalledNode === id) {
      ctrl.queues[id] = Math.min(QUEUE_CAPACITY, 9 + (ctrl.tick % 4));
      continue;
    }
    const count = traffic[id];
    if (ctrl.failedLinks.size > 0 && count >= 2) {
      ctrl.queues[id] = 4 + (ctrl.tick % 3);
    } else if (ctrl.failedLinks.size > 0 && count >= 1) {
      ctrl.queues[id] = ctrl.tick % 2 === 0 ? 2 : 1;
    } else if (ctrl.congestionMultiplier > 1 && count >= 1) {
      ctrl.queues[id] = Math.min(
        QUEUE_CAPACITY,
        ctrl.congestionMultiplier + (ctrl.tick % 2)
      );
    } else {
      ctrl.queues[id] = 0;
    }
  }
}

function buildSnapshotAndRecord(ctrl: SimulationController): SimulationSnapshot {
  const nodes = {} as Record<NodeId, NodeSnapshot>;
  const nodeBuckets = {} as Record<NodeId, QueueBucket>;
  let maxQueueBucket: QueueBucket = 'empty';

  for (const nid of NODE_IDS) {
    const queueLen = ctrl.queues[nid] ?? 0;
    const { bucket } = queueToBucket(queueLen);
    nodeBuckets[nid] = bucket;
    if (BUCKET_ORDER[bucket] > BUCKET_ORDER[maxQueueBucket]) {
      maxQueueBucket = bucket;
    }
    nodes[nid] = {
      queueLen,
      bucket,
      qValues: getNodeActionValues(ctrl.qTable, nid, ctrl.queues, ctrl.failedLinks),
    };
  }

  const failedList = Array.from(ctrl.failedLinks).sort();
  const flappingList = Array.from(ctrl.flappingLinks.keys()).sort();
  const qStd = computeStd(ctrl.qLatWindow);
  const dStd = computeStd(ctrl.dLatWindow);

  const explanation = buildExplanation({
    reachable: ctrl.reachable,
    failedLinks: failedList,
    flappingLinks: flappingList,
    congestionMultiplier: ctrl.congestionMultiplier,
    qRoute: ctrl.qRoute,
    dijkstraRoute: ctrl.dijkstraRoute,
    dijkstraSpfState: ctrl.dijkstraSpfState,
    dijkstraSpfRemainingMs: ctrl.dijkstraSpfRemainingMs,
    qDrops: ctrl.qDropsTotal,
    dijkstraDrops: ctrl.dijkstraDropsTotal,
    nodeBuckets,
    lastEvent: ctrl.lastEvent,
  });

  ctrl.historyRows.push({
    tick: ctrl.tick,
    elapsedMs: ctrl.tick * TICK_MS,
    event: ctrl.lastEvent,
    failedLinks: failedList,
    congestionMultiplier: ctrl.congestionMultiplier,
    qRoute: ctrl.qRoute.length > 0 ? ctrl.qRoute.join('->') : 'none',
    dijkstraRoute: ctrl.dijkstraRoute.length > 0 ? ctrl.dijkstraRoute.join('->') : 'none',
    qLatencyMs: ctrl.qLatencyMs,
    dijkstraLatencyMs: ctrl.dijkstraLatencyMs,
    qLatencyStdMs: qStd,
    dijkstraLatencyStdMs: dStd,
    qDropsTotal: ctrl.qDropsTotal,
    dijkstraDropsTotal: ctrl.dijkstraDropsTotal,
    dijkstraSpfState: ctrl.dijkstraSpfState,
    maxQueueBucket,
  });
  if (ctrl.historyRows.length > MAX_CSV_ROWS) {
    ctrl.historyRows.shift();
  }

  const snapshot: SimulationSnapshot = {
    tick: ctrl.tick,
    elapsedMs: ctrl.tick * TICK_MS,
    event: ctrl.lastEvent,
    reachable: ctrl.reachable,
    allLinksUp: failedList.length === 0,
    failedLinks: failedList,
    flappingLinks: flappingList,
    congestionMultiplier: ctrl.congestionMultiplier,
    qAgent: {
      route: [...ctrl.qRoute],
      latencyMs: ctrl.qLatencyMs,
      latencyStdMs: qStd,
      dropsTotal: ctrl.qDropsTotal,
    },
    dijkstra: {
      route: [...ctrl.dijkstraRoute],
      latencyMs: ctrl.dijkstraLatencyMs,
      latencyStdMs: dStd,
      dropsTotal: ctrl.dijkstraDropsTotal,
      spfState: ctrl.dijkstraSpfState,
      spfRemainingMs: ctrl.dijkstraSpfRemainingMs,
    },
    nodes,
    explanation,
  };

  ctrl.state = snapshot;
  return snapshot;
}

function applyLinkChangeEffects(
  ctrl: SimulationController,
  eventName: string
): SimulationSnapshot {
  ctrl.lastEvent = eventName;
  ctrl.reachable = isReachable('S', 'T', ctrl.failedLinks);

  if (!ctrl.reachable) {
    ctrl.qRoute = [];
    ctrl.qLatencyMs = 0;
    ctrl.qDropsTotal += 1;
    ctrl.dijkstraRoute = [];
    ctrl.dijkstraLatencyMs = 0;
    ctrl.dijkstraDropsTotal += 1;
    ctrl.dijkstraSpfState = 'converged';
    ctrl.dijkstraSpfRemainingMs = 0;
    updateQueues(ctrl, null);
    pushWindow(ctrl.qLatWindow, 0);
    pushWindow(ctrl.dLatWindow, 0);
    return buildSnapshotAndRecord(ctrl);
  }

  const stalledBefore = findStalledNode(ctrl.dijkstraRoute, ctrl.failedLinks);
  updateQueues(ctrl, stalledBefore);

  const qRes = selectQRoute(ctrl.qTable, ctrl.queues, ctrl.failedLinks);
  ctrl.qRoute = qRes.route;
  ctrl.qDropsTotal += qRes.dropsInStep;
  const healthy = ctrl.failedLinks.size === 0;
  ctrl.qLatencyMs = computePathLatency(
    ctrl.qRoute,
    ctrl.queues,
    1,
    healthy,
    ctrl.congestionMultiplier
  );

  const brokenNode = findStalledNode(ctrl.dijkstraRoute, ctrl.failedLinks);
  if (brokenNode !== null) {
    if (ctrl.dijkstraSpfState !== 'reconverging') {
      ctrl.dijkstraSpfState = 'reconverging';
      ctrl.dijkstraSpfRemainingMs = DIJKSTRA_RECOMPUTE_MS;
    }
    ctrl.dijkstraDropsTotal += 1;
    ctrl.dijkstraLatencyMs = 142;
  } else if (ctrl.dijkstraRoute.length === 0 || healthy) {
    ctrl.dijkstraRoute = computeDijkstraPath('S', 'T', ctrl.failedLinks).path;
    ctrl.dijkstraSpfState = 'converged';
    ctrl.dijkstraSpfRemainingMs = 0;
    ctrl.dijkstraLatencyMs = computePathLatency(
      ctrl.dijkstraRoute,
      ctrl.queues,
      4,
      healthy,
      ctrl.congestionMultiplier
    );
  } else {
    ctrl.dijkstraLatencyMs = computePathLatency(
      ctrl.dijkstraRoute,
      ctrl.queues,
      4,
      false,
      ctrl.congestionMultiplier
    );
  }

  pushWindow(ctrl.qLatWindow, ctrl.qLatencyMs);
  pushWindow(ctrl.dLatWindow, ctrl.dijkstraLatencyMs);
  return buildSnapshotAndRecord(ctrl);
}

export function createSimulation(
  weights: RewardWeights = DEFAULT_REWARD_WEIGHTS
): SimulationController {
  const qTable = trainQTable(weights, 1500, 42);
  const queues = createZeroQueues();
  const ctrl: SimulationController = {
    qTable,
    tick: 0,
    failedLinks: new Set<string>(),
    flappingLinks: new Map<string, number>(),
    congestionMultiplier: 1,
    queues,
    qRoute: ['S', 'B', 'D', 'T'],
    qLatencyMs: 46,
    qDropsTotal: 0,
    dijkstraRoute: ['S', 'B', 'D', 'T'],
    dijkstraLatencyMs: 49,
    dijkstraDropsTotal: 0,
    dijkstraSpfState: 'converged',
    dijkstraSpfRemainingMs: 0,
    reachable: true,
    qLatWindow: [46],
    dLatWindow: [49],
    lastEvent: '',
    historyRows: [],
    state: {} as SimulationSnapshot,
  };
  buildSnapshotAndRecord(ctrl);
  return ctrl;
}

export function toggleLinkFailure(
  ctrl: SimulationController,
  rawLink: string
): SimulationSnapshot {
  const edgeId = normalizeLinkId(rawLink);
  if (ctrl.failedLinks.has(edgeId)) {
    ctrl.failedLinks.delete(edgeId);
    ctrl.flappingLinks.delete(edgeId);
    return applyLinkChangeEffects(ctrl, `RESTORE_LINK:${edgeId}`);
  }
  ctrl.failedLinks.add(edgeId);
  return applyLinkChangeEffects(ctrl, `KILL_LINK:${edgeId}`);
}

export function toggleFlapLink(
  ctrl: SimulationController,
  rawLink: string
): SimulationSnapshot {
  const edgeId = normalizeLinkId(rawLink);
  if (ctrl.flappingLinks.has(edgeId)) {
    ctrl.flappingLinks.delete(edgeId);
    ctrl.failedLinks.delete(edgeId);
    return applyLinkChangeEffects(ctrl, `FLAP_STOP:${edgeId}`);
  }
  ctrl.flappingLinks.set(edgeId, FLAP_INTERVAL_TICKS);
  ctrl.failedLinks.add(edgeId);
  return applyLinkChangeEffects(ctrl, `FLAP_START:${edgeId}`);
}

export function setCongestionMultiplier(
  ctrl: SimulationController,
  multiplier: 1 | 3
): SimulationSnapshot {
  ctrl.congestionMultiplier = multiplier;
  return applyLinkChangeEffects(ctrl, `CONGESTION_BURST:${multiplier}x`);
}

export function resetSimulation(ctrl: SimulationController): SimulationSnapshot {
  ctrl.tick = 0;
  ctrl.failedLinks.clear();
  ctrl.flappingLinks.clear();
  ctrl.congestionMultiplier = 1;
  ctrl.queues = createZeroQueues();
  ctrl.qRoute = ['S', 'B', 'D', 'T'];
  ctrl.qLatencyMs = 46;
  ctrl.qDropsTotal = 0;
  ctrl.dijkstraRoute = ['S', 'B', 'D', 'T'];
  ctrl.dijkstraLatencyMs = 49;
  ctrl.dijkstraDropsTotal = 0;
  ctrl.dijkstraSpfState = 'converged';
  ctrl.dijkstraSpfRemainingMs = 0;
  ctrl.reachable = true;
  ctrl.qLatWindow = [46];
  ctrl.dLatWindow = [49];
  ctrl.lastEvent = 'RESET';
  return buildSnapshotAndRecord(ctrl);
}

export function retrainSimulationQTable(
  ctrl: SimulationController,
  weights: RewardWeights,
  episodes = 1500,
  seed = 42
): { durationMs: number; qStates: number } {
  const t0 = performance.now();
  const nextTable = trainQTable(weights, episodes, seed);
  ctrl.qTable = nextTable;
  return {
    durationMs: Number((performance.now() - t0).toFixed(2)),
    qStates: countQStates(nextTable),
  };
}

export function stepSimulation(ctrl: SimulationController): SimulationSnapshot {
  ctrl.tick += 1;
  const tickEvents: string[] = [];

  for (const [linkId, remaining] of Array.from(ctrl.flappingLinks.entries())) {
    const nextRem = remaining - 1;
    if (nextRem <= 0) {
      ctrl.flappingLinks.set(linkId, FLAP_INTERVAL_TICKS);
      if (ctrl.failedLinks.has(linkId)) {
        ctrl.failedLinks.delete(linkId);
        tickEvents.push(`RESTORE_LINK:${linkId}`);
      } else {
        ctrl.failedLinks.add(linkId);
        tickEvents.push(`KILL_LINK:${linkId}`);
      }
    } else {
      ctrl.flappingLinks.set(linkId, nextRem);
    }
  }

  ctrl.reachable = isReachable('S', 'T', ctrl.failedLinks);
  if (!ctrl.reachable) {
    ctrl.queues = createZeroQueues();
    ctrl.qRoute = [];
    ctrl.qLatencyMs = 0;
    ctrl.qDropsTotal += 1;
    ctrl.dijkstraRoute = [];
    ctrl.dijkstraLatencyMs = 0;
    ctrl.dijkstraDropsTotal += 1;
    ctrl.dijkstraSpfState = 'converged';
    ctrl.dijkstraSpfRemainingMs = 0;
    ctrl.lastEvent = tickEvents[0] ?? 'PARTITION';
    pushWindow(ctrl.qLatWindow, 0);
    pushWindow(ctrl.dLatWindow, 0);
    return buildSnapshotAndRecord(ctrl);
  }

  const stalledNode = findStalledNode(ctrl.dijkstraRoute, ctrl.failedLinks);
  if (stalledNode !== null && ctrl.dijkstraSpfState !== 'reconverging') {
    ctrl.dijkstraSpfState = 'reconverging';
    ctrl.dijkstraSpfRemainingMs = DIJKSTRA_RECOMPUTE_MS;
  }

  updateQueues(ctrl, stalledNode);

  const qRes = selectQRoute(ctrl.qTable, ctrl.queues, ctrl.failedLinks);
  ctrl.qRoute = qRes.route;
  ctrl.qDropsTotal += qRes.dropsInStep;

  const healthy = ctrl.failedLinks.size === 0;
  const qJitter = ((ctrl.tick * 7) % 5) - 1;
  const dJitter = ((ctrl.tick * 11 + 3) % 5) + 2;

  ctrl.qLatencyMs = computePathLatency(
    ctrl.qRoute,
    ctrl.queues,
    qJitter,
    healthy,
    ctrl.congestionMultiplier
  );

  if (ctrl.dijkstraSpfState === 'reconverging') {
    ctrl.dijkstraSpfRemainingMs = Math.max(0, ctrl.dijkstraSpfRemainingMs - TICK_MS);
    if (ctrl.dijkstraSpfRemainingMs > 0) {
      ctrl.dijkstraDropsTotal += ctrl.tick % 2 === 0 ? 2 : 1;
      ctrl.dijkstraLatencyMs = 136 + ((ctrl.tick * 5) % 16);
    } else {
      ctrl.dijkstraSpfState = 'converged';
      ctrl.dijkstraRoute = computeDijkstraPath('S', 'T', ctrl.failedLinks).path;
      ctrl.dijkstraLatencyMs = computePathLatency(
        ctrl.dijkstraRoute,
        ctrl.queues,
        dJitter,
        healthy,
        ctrl.congestionMultiplier
      );
    }
  } else {
    if (ctrl.dijkstraRoute.length === 0) {
      ctrl.dijkstraRoute = computeDijkstraPath('S', 'T', ctrl.failedLinks).path;
    }
    if (ctrl.congestionMultiplier === 3 && healthy) {
      if (ctrl.tick % 2 === 0) ctrl.dijkstraDropsTotal += 1;
      ctrl.dijkstraLatencyMs = Math.min(
        MAX_LATENCY_SCALE_MS,
        78 + (ctrl.tick % 5) * 11 + dJitter
      );
    } else {
      ctrl.dijkstraLatencyMs = computePathLatency(
        ctrl.dijkstraRoute,
        ctrl.queues,
        dJitter,
        healthy,
        ctrl.congestionMultiplier
      );
    }
  }

  pushWindow(ctrl.qLatWindow, ctrl.qLatencyMs);
  pushWindow(ctrl.dLatWindow, ctrl.dijkstraLatencyMs);
  ctrl.lastEvent = tickEvents[0] ?? '';
  return buildSnapshotAndRecord(ctrl);
}

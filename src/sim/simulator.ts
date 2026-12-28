import {
  ALGORITHM_META,
  BellmanFordState,
  RoutingAlgorithmId,
  computeBackpressureRoute,
  computeEcmpPaths,
  computeOraclePath,
  createBellmanFordState,
  stepBellmanFord,
} from './algorithms';
import { TelemetryRow } from './benchmarkExport';
import { buildExplanation } from './explainer';
import {
  ConservationStats,
  NetworkInstance,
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
  HopTraceEntry,
  MAX_LATENCY_SCALE_MS,
  PolicyDiffSummary,
  QTable,
  RewardWeights,
  TrainingTelemetry,
  cloneQTable,
  computePolicyDiff,
  countQStates,
  getNodeActionValues,
  getNodeStateSource,
  onlineUpdateQTable,
  selectQRoute,
  trainAgentTable,
} from './qAgent';
import { DEFAULT_DQN_WEIGHTS, DqnWeights, selectDqnRoute } from './dqnAgent';
import {
  TOPOLOGY_PRESETS,
  TopologyGraph,
  TopologyPresetId,
  computeGraphDijkstra,
  isGraphReachable,
  normalizeGraphLinkId,
} from './topologyPresets';
import {
  NETWORK_EDGES,
  NODE_IDS,
  NodeId,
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
const DEFAULT_FLAP_INTERVAL_TICKS = 6; // 6 * 250ms = 1.5s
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
  stateSource?: 'learned' | 'fallback' | 'prior';
  visits?: number;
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
  seed: number;
  episodes: number;
  spfMs: number;
  flapIntervalTicks: number;
  topologyId: TopologyPresetId;
  topology: TopologyGraph;
  brownoutLossRate: number;
  dqnWeights: DqnWeights;
  slotAId: RoutingAlgorithmId;
  slotBId: RoutingAlgorithmId;
  oracleLatencyMs: number;
  rewardWeights: RewardWeights;
  hyperparams: AgentHyperparams;
  ablations: AgentAblations;
  trainingTelemetry: TrainingTelemetry;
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
  qNodes: Record<NodeId, NodeSnapshot>;
  dijkstraNodes: Record<NodeId, NodeSnapshot>;
  qConservation: ConservationStats;
  dijkstraConservation: ConservationStats;
  qHopTrace: HopTraceEntry[];
  explanation: string;
}

interface SlotRuntime {
  id: RoutingAlgorithmId;
  network: NetworkInstance;
  route: NodeId[];
  latencyMs: number;
  spfState: SpfState;
  spfRemainingMs: number;
  latWindow: number[];
  hopTrace: HopTraceEntry[];
  onlineTable: QTable;
  bfState: BellmanFordState;
}

export interface SimulationController {
  qTable: QTable;
  sarsaTable: QTable;
  trainingTelemetry: TrainingTelemetry;
  tick: number;
  spfMs: number;
  flapIntervalTicks: number;
  topologyId: TopologyPresetId;
  topology: TopologyGraph;
  brownoutLossRate: number;
  dqnWeights: DqnWeights;
  failedLinks: Set<string>;
  flappingLinks: Map<string, number>;
  congestionMultiplier: number;
  slotA: SlotRuntime;
  slotB: SlotRuntime;
  oracleLatencyMs: number;
  reachable: boolean;
  lastEvent: string;
  historyRows: TelemetryRow[];
  historyTruncated: boolean;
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
    if (current === null || current === target || smallestDist === Infinity) break;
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
  if (path[0] !== source) return { path: [], totalBaseDelayMs: 0, reachable: false };
  return { path, totalBaseDelayMs: dist[target], reachable: true };
}

function findStalledNode(path: NodeId[], failedLinks: Set<string>): NodeId | null {
  if (failedLinks.size === 0 || path.length < 2) return null;
  for (let i = 0; i < path.length - 1; i++) {
    const edge = getEdgeBetween(path[i], path[i + 1]);
    if (edge && failedLinks.has(edge.id)) return path[i];
  }
  return null;
}

function computeStd(values: number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  const std = Math.sqrt(variance);
  return Number.isFinite(std) ? Number(std.toFixed(2)) : 0;
}

function pushWindow(win: number[], val: number): void {
  win.push(val);
  if (win.length > ROLLING_WINDOW) win.shift();
}

function createConvergedBf(): BellmanFordState {
  let bf = createBellmanFordState();
  for (let i = 0; i < 6; i++) {
    bf = stepBellmanFord(bf, new Set());
  }
  return bf;
}

function createSlot(
  id: RoutingAlgorithmId,
  qTable: QTable,
  sarsaTable: QTable,
  basePath: NodeId[],
  baseLatency: number
): SlotRuntime {
  const initialOnline = id === 'sarsa' ? cloneQTable(sarsaTable) : cloneQTable(qTable);
  return {
    id,
    network: createNetworkInstance(baseLatency),
    route: [...basePath],
    latencyMs: baseLatency,
    spfState: 'converged',
    spfRemainingMs: 0,
    latWindow: [baseLatency],
    hopTrace:
      id === 'q_frozen' || id === 'q_online' || id === 'sarsa'
        ? selectQRoute(initialOnline, getQueueLengths(createNetworkInstance(baseLatency)), new Set())
            .hopTrace
        : [],
    onlineTable: initialOnline,
    bfState: createConvergedBf(),
  };
}

function buildNodeSnapshots(
  qTable: QTable,
  queues: Record<NodeId, number>,
  failedLinks: Set<string>
): { nodes: Record<NodeId, NodeSnapshot>; buckets: Record<NodeId, QueueBucket>; maxBucket: QueueBucket } {
  const nodes = {} as Record<NodeId, NodeSnapshot>;
  const buckets = {} as Record<NodeId, QueueBucket>;
  let maxBucket: QueueBucket = 'empty';

  for (const nid of NODE_IDS) {
    const queueLen = queues[nid] ?? 0;
    const { bucket } = queueToBucket(queueLen);
    buckets[nid] = bucket;
    if (BUCKET_ORDER[bucket] > BUCKET_ORDER[maxBucket]) maxBucket = bucket;
    const { source, visits } = getNodeStateSource(qTable, nid, queues, failedLinks);
    nodes[nid] = {
      queueLen,
      bucket,
      qValues: getNodeActionValues(qTable, nid, queues, failedLinks),
      stateSource: source,
      visits,
    };
  }
  return { nodes, buckets, maxBucket };
}

function activeTableForSlot(slot: SlotRuntime, ctrl: SimulationController): QTable {
  if (slot.id === 'q_online') return slot.onlineTable;
  if (slot.id === 'sarsa') return ctrl.sarsaTable;
  return ctrl.qTable;
}

function buildSnapshotAndRecord(ctrl: SimulationController): SimulationSnapshot {
  const aQueues = getQueueLengths(ctrl.slotA.network);
  const bQueues = getQueueLengths(ctrl.slotB.network);

  const aSnap = buildNodeSnapshots(activeTableForSlot(ctrl.slotA, ctrl), aQueues, ctrl.failedLinks);
  const bSnap = buildNodeSnapshots(activeTableForSlot(ctrl.slotB, ctrl), bQueues, ctrl.failedLinks);

  const maxBucket =
    BUCKET_ORDER[bSnap.maxBucket] > BUCKET_ORDER[aSnap.maxBucket]
      ? bSnap.maxBucket
      : aSnap.maxBucket;

  const failedList = Array.from(ctrl.failedLinks).sort();
  const flappingList = Array.from(ctrl.flappingLinks.keys()).sort();
  const aStd = computeStd(ctrl.slotA.latWindow);
  const bStd = computeStd(ctrl.slotB.latWindow);
  const aConservation = getPrimaryConservation(ctrl.slotA.network);
  const bConservation = getPrimaryConservation(ctrl.slotB.network);

  const explanation = buildExplanation({
    reachable: ctrl.reachable,
    failedLinks: failedList,
    flappingLinks: flappingList,
    congestionMultiplier: ctrl.congestionMultiplier,
    qRoute: ctrl.slotA.route,
    dijkstraRoute: ctrl.slotB.route,
    dijkstraSpfState: ctrl.slotB.spfState,
    dijkstraSpfRemainingMs: ctrl.slotB.spfRemainingMs,
    qDrops: aConservation.dropped,
    dijkstraDrops: bConservation.dropped,
    nodeBuckets: aSnap.buckets,
    lastEvent: ctrl.lastEvent,
    dropPenaltyWeight: ctrl.qTable.weights.drop,
  });

  ctrl.historyRows.push({
    tick: ctrl.tick,
    elapsedMs: ctrl.tick * TICK_MS,
    event: ctrl.lastEvent,
    failedLinks: failedList,
    congestionMultiplier: ctrl.congestionMultiplier,
    qRoute: ctrl.slotA.route.length > 0 ? ctrl.slotA.route.join('->') : 'none',
    dijkstraRoute: ctrl.slotB.route.length > 0 ? ctrl.slotB.route.join('->') : 'none',
    qLatencyMs: ctrl.slotA.latencyMs,
    dijkstraLatencyMs: ctrl.slotB.latencyMs,
    qLatencyStdMs: aStd,
    dijkstraLatencyStdMs: bStd,
    qDropsTotal: aConservation.dropped,
    dijkstraDropsTotal: bConservation.dropped,
    dijkstraSpfState: ctrl.slotB.spfState,
    maxQueueBucket: maxBucket,
  });
  if (ctrl.historyRows.length > MAX_CSV_ROWS) {
    ctrl.historyRows.shift();
    ctrl.historyTruncated = true;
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
    seed: ctrl.qTable.seed,
    episodes: ctrl.qTable.episodes,
    spfMs: ctrl.spfMs,
    flapIntervalTicks: ctrl.flapIntervalTicks,
    topologyId: ctrl.topologyId,
    topology: ctrl.topology,
    brownoutLossRate: ctrl.brownoutLossRate,
    dqnWeights: ctrl.dqnWeights,
    slotAId: ctrl.slotA.id,
    slotBId: ctrl.slotB.id,
    oracleLatencyMs: ctrl.oracleLatencyMs,
    rewardWeights: { ...ctrl.qTable.weights },
    hyperparams: { ...ctrl.qTable.hyperparams },
    ablations: { ...ctrl.qTable.ablations },
    trainingTelemetry: ctrl.trainingTelemetry,
    qAgent: {
      route: [...ctrl.slotA.route],
      latencyMs: ctrl.slotA.latencyMs,
      latencyStdMs: aStd,
      dropsTotal: aConservation.dropped,
    },
    dijkstra: {
      route: [...ctrl.slotB.route],
      latencyMs: ctrl.slotB.latencyMs,
      latencyStdMs: bStd,
      dropsTotal: bConservation.dropped,
      spfState: ctrl.slotB.spfState,
      spfRemainingMs: ctrl.slotB.spfRemainingMs,
    },
    nodes: aSnap.nodes,
    qNodes: aSnap.nodes,
    dijkstraNodes: bSnap.nodes,
    qConservation: aConservation,
    dijkstraConservation: bConservation,
    qHopTrace: ctrl.slotA.hopTrace.map((hop) => ({
      ...hop,
      candidateQValues: { ...hop.candidateQValues },
      rewardBreakdown: { ...hop.rewardBreakdown },
    })),
    explanation,
  };

  ctrl.state = snapshot;
  return snapshot;
}

function advanceSlot(
  slot: SlotRuntime,
  ctrl: SimulationController,
  traffic: ReturnType<typeof createTrafficTick>,
  decrementSpfTimer: boolean
): void {
  if (!ctrl.reachable) {
    slot.route = [];
    slot.hopTrace = [];
    slot.spfState = 'converged';
    slot.spfRemainingMs = 0;
    stepIsolatedNetwork(slot.network, [], ctrl.failedLinks, traffic, ctrl.tick, 0);
    slot.latencyMs = 0;
    pushWindow(slot.latWindow, 0);
    return;
  }

  const queuesBefore = getQueueLengths(slot.network);
  let nextRoute: NodeId[] = slot.route;
  let hopTrace: HopTraceEntry[] = [];

  if (slot.id === 'dqn_policy') {
    const dqnRes = selectDqnRoute(
      ctrl.topology,
      ctrl.dqnWeights,
      queuesBefore as Record<string, number>,
      ctrl.failedLinks,
      ctrl.brownoutLossRate
    );
    nextRoute = dqnRes.route as NodeId[];
    slot.spfState = 'converged';
    slot.spfRemainingMs = 0;
  } else if (slot.id === 'q_frozen' || slot.id === 'q_online' || slot.id === 'sarsa') {
    if (ctrl.topologyId !== 'diamond_8') {
      const dqnFallback = selectDqnRoute(
        ctrl.topology,
        ctrl.dqnWeights,
        queuesBefore as Record<string, number>,
        ctrl.failedLinks,
        ctrl.brownoutLossRate
      );
      nextRoute = dqnFallback.route as NodeId[];
      slot.spfState = 'converged';
      slot.spfRemainingMs = 0;
    } else {
      const tbl = activeTableForSlot(slot, ctrl);
      const res = selectQRoute(tbl, queuesBefore, ctrl.failedLinks);
      nextRoute = res.route;
      hopTrace = res.hopTrace;
      slot.spfState = 'converged';
      slot.spfRemainingMs = 0;
    }
  } else if (slot.id === 'dijkstra_ospf' || slot.id === 'dijkstra_frr') {
    const holdDown = slot.id === 'dijkstra_frr' ? TICK_MS : ctrl.spfMs;
    const brokenNode = findStalledNode(slot.route, ctrl.failedLinks);
    if (brokenNode !== null && slot.spfState !== 'reconverging') {
      slot.spfState = 'reconverging';
      slot.spfRemainingMs = holdDown;
    } else if (decrementSpfTimer && slot.spfState === 'reconverging') {
      slot.spfRemainingMs = Math.max(0, slot.spfRemainingMs - TICK_MS);
      if (slot.spfRemainingMs === 0) {
        slot.spfState = 'converged';
        nextRoute = computeDijkstraPath('S', 'T', ctrl.failedLinks).path;
      }
    } else if (
      slot.spfState !== 'reconverging' &&
      (slot.route.length === 0 || ctrl.failedLinks.size === 0)
    ) {
      nextRoute = computeDijkstraPath('S', 'T', ctrl.failedLinks).path;
    }
  } else if (slot.id === 'ospf_dynamic') {
    nextRoute = computeOraclePath('S', 'T', ctrl.failedLinks, queuesBefore).path;
    slot.spfState = 'converged';
    slot.spfRemainingMs = 0;
  } else if (slot.id === 'ecmp') {
    const paths = computeEcmpPaths('S', 'T', ctrl.failedLinks);
    nextRoute = paths.length > 0 ? paths[ctrl.tick % paths.length] : [];
    slot.spfState = 'converged';
    slot.spfRemainingMs = 0;
  } else if (slot.id === 'bellman_ford') {
    slot.bfState = stepBellmanFord(slot.bfState, ctrl.failedLinks);
    nextRoute = slot.bfState.route;
    slot.spfState = nextRoute.length > 0 ? 'converged' : 'reconverging';
    slot.spfRemainingMs = nextRoute.length > 0 ? 0 : TICK_MS;
  } else if (slot.id === 'backpressure') {
    nextRoute = computeBackpressureRoute(queuesBefore, ctrl.failedLinks);
    slot.spfState = 'converged';
    slot.spfRemainingMs = 0;
  }

  slot.route = nextRoute;
  slot.hopTrace = hopTrace;
  if (ctrl.topologyId !== 'diamond_8') {
    // Generic graph evaluation with deterministic shared brownout loss roll
    const sp = computeGraphDijkstra(
      ctrl.topology,
      ctrl.topology.sourceId,
      ctrl.topology.targetId,
      ctrl.failedLinks
    );
    const routeLat =
      slot.route.length >= 2
        ? computeGraphDijkstra(
            ctrl.topology,
            ctrl.topology.sourceId,
            ctrl.topology.targetId,
            ctrl.failedLinks
          ).latencyMs
        : 0;
    const roll = ((ctrl.tick * 2654435761) >>> 0) / 4294967296;
    const brownoutDrop = ctrl.brownoutLossRate > 0 && roll < ctrl.brownoutLossRate;
    const isBroken = slot.route.length < 2 || brownoutDrop;
    if (isBroken) {
      slot.network.primaryInjected += 1;
      slot.network.totalInjected += 1;
      slot.network.primaryDropped += 1;
      slot.network.totalDropped += 1;
      slot.latencyMs = MAX_LATENCY_SCALE_MS;
    } else {
      slot.network.primaryInjected += 1;
      slot.network.totalInjected += 1;
      slot.network.primaryDelivered += 1;
      slot.network.totalDelivered += 1;
      slot.latencyMs = Math.max(1, routeLat || sp.latencyMs);
    }
    pushWindow(slot.latWindow, slot.latencyMs);
    return;
  }
  const step = stepIsolatedNetwork(
    slot.network,
    slot.route,
    ctrl.failedLinks,
    traffic,
    ctrl.tick,
    MAX_LATENCY_SCALE_MS
  );
  if (ctrl.brownoutLossRate > 0) {
    const roll = ((ctrl.tick * 2654435761) >>> 0) / 4294967296;
    if (roll < ctrl.brownoutLossRate && step.deliveredPrimary > 0) {
      slot.network.primaryDelivered -= 1;
      slot.network.totalDelivered -= 1;
      slot.network.primaryDropped += 1;
      slot.network.totalDropped += 1;
    }
  }
  if (slot.id === 'q_online' && hopTrace.length > 0) {
    onlineUpdateQTable(slot.onlineTable, hopTrace, ctrl.failedLinks);
  }
  slot.latencyMs = step.latencyMs;
  pushWindow(slot.latWindow, slot.latencyMs);
}

function advanceNetworksOneTick(
  ctrl: SimulationController,
  eventName: string,
  decrementSpfTimer: boolean
): SimulationSnapshot {
  ctrl.lastEvent = eventName;
  ctrl.reachable =
    ctrl.topologyId === 'diamond_8'
      ? isReachable('S', 'T', ctrl.failedLinks)
      : isGraphReachable(
          ctrl.topology,
          ctrl.topology.sourceId,
          ctrl.topology.targetId,
          ctrl.failedLinks
        );
  const traffic = createTrafficTick(ctrl.congestionMultiplier);

  const oracle =
    ctrl.topologyId === 'diamond_8'
      ? computeOraclePath('S', 'T', ctrl.failedLinks, getQueueLengths(ctrl.slotA.network))
      : computeGraphDijkstra(
          ctrl.topology,
          ctrl.topology.sourceId,
          ctrl.topology.targetId,
          ctrl.failedLinks
        );
  ctrl.oracleLatencyMs = oracle.reachable ? oracle.latencyMs : 0;

  advanceSlot(ctrl.slotA, ctrl, traffic, decrementSpfTimer);
  advanceSlot(ctrl.slotB, ctrl, traffic, decrementSpfTimer);

  return buildSnapshotAndRecord(ctrl);
}

export function createSimulation(
  weights: RewardWeights = DEFAULT_REWARD_WEIGHTS,
  episodes = DEFAULT_HYPERPARAMS.episodes,
  seed = DEFAULT_HYPERPARAMS.seed
): SimulationController {
  const hp: AgentHyperparams = { ...DEFAULT_HYPERPARAMS, episodes, seed };
  const trainedQ = trainAgentTable(weights, hp, DEFAULT_ABLATIONS, 'q');
  const trainedSarsa = trainAgentTable(weights, hp, DEFAULT_ABLATIONS, 'sarsa');
  const healthy = computeDijkstraPath('S', 'T', new Set());

  const ctrl: SimulationController = {
    qTable: trainedQ.qTable,
    sarsaTable: trainedSarsa.qTable,
    trainingTelemetry: trainedQ.telemetry,
    tick: 0,
    spfMs: DIJKSTRA_RECOMPUTE_MS,
    flapIntervalTicks: DEFAULT_FLAP_INTERVAL_TICKS,
    topologyId: 'diamond_8',
    topology: TOPOLOGY_PRESETS.diamond_8,
    brownoutLossRate: 0,
    dqnWeights: DEFAULT_DQN_WEIGHTS,
    failedLinks: new Set<string>(),
    flappingLinks: new Map<string, number>(),
    congestionMultiplier: 1,
    slotA: createSlot('q_frozen', trainedQ.qTable, trainedSarsa.qTable, healthy.path, healthy.totalBaseDelayMs),
    slotB: createSlot('dijkstra_ospf', trainedQ.qTable, trainedSarsa.qTable, healthy.path, healthy.totalBaseDelayMs),
    oracleLatencyMs: healthy.totalBaseDelayMs,
    reachable: healthy.reachable,
    lastEvent: '',
    historyRows: [],
    historyTruncated: false,
    state: {} as SimulationSnapshot,
  };
  buildSnapshotAndRecord(ctrl);
  return ctrl;
}

export function setAlgorithmSlots(
  ctrl: SimulationController,
  slotAId: RoutingAlgorithmId,
  slotBId: RoutingAlgorithmId
): SimulationSnapshot {
  const healthy = computeDijkstraPath('S', 'T', new Set());
  ctrl.slotA = createSlot(slotAId, ctrl.qTable, ctrl.sarsaTable, healthy.path, healthy.totalBaseDelayMs);
  ctrl.slotB = createSlot(slotBId, ctrl.qTable, ctrl.sarsaTable, healthy.path, healthy.totalBaseDelayMs);
  ctrl.lastEvent = `ALGOS:${ALGORITHM_META[slotAId].shortLabel}_VS_${ALGORITHM_META[slotBId].shortLabel}`;
  return advanceNetworksOneTick(ctrl, ctrl.lastEvent, false);
}

export function setTimingConfig(
  ctrl: SimulationController,
  opts: { spfMs?: number; flapIntervalTicks?: number }
): SimulationSnapshot {
  if (opts.spfMs !== undefined && Number.isFinite(opts.spfMs)) {
    ctrl.spfMs = Math.max(250, Math.min(15000, Math.round(opts.spfMs)));
  }
  if (opts.flapIntervalTicks !== undefined && Number.isFinite(opts.flapIntervalTicks)) {
    ctrl.flapIntervalTicks = Math.max(2, Math.min(40, Math.round(opts.flapIntervalTicks)));
    for (const linkId of ctrl.flappingLinks.keys()) {
      ctrl.flappingLinks.set(linkId, ctrl.flapIntervalTicks);
    }
  }
  return buildSnapshotAndRecord(ctrl);
}

export function swapTrainedTables(
  ctrl: SimulationController,
  nextQ: QTable,
  nextSarsa: QTable,
  telemetry: TrainingTelemetry
): PolicyDiffSummary {
  const diff = computePolicyDiff(ctrl.qTable, nextQ);
  ctrl.qTable = nextQ;
  ctrl.sarsaTable = nextSarsa;
  ctrl.trainingTelemetry = telemetry;
  if (ctrl.slotA.id === 'q_online') ctrl.slotA.onlineTable = cloneQTable(nextQ);
  if (ctrl.slotB.id === 'q_online') ctrl.slotB.onlineTable = cloneQTable(nextQ);
  buildSnapshotAndRecord(ctrl);
  return diff;
}

export function setTopologyPreset(
  ctrl: SimulationController,
  presetId: Exclude<TopologyPresetId, 'custom'>
): SimulationSnapshot {
  ctrl.topologyId = presetId;
  ctrl.topology = TOPOLOGY_PRESETS[presetId];
  ctrl.failedLinks.clear();
  ctrl.flappingLinks.clear();
  return advanceNetworksOneTick(ctrl, `TOPOLOGY:${presetId}`, false);
}

export function setCustomTopology(
  ctrl: SimulationController,
  graph: TopologyGraph
): SimulationSnapshot {
  ctrl.topologyId = 'custom';
  ctrl.topology = { ...graph, id: 'custom' };
  ctrl.failedLinks.clear();
  ctrl.flappingLinks.clear();
  return advanceNetworksOneTick(ctrl, 'TOPOLOGY:custom', false);
}

export function setBrownoutLossRate(
  ctrl: SimulationController,
  rate: number
): SimulationSnapshot {
  ctrl.brownoutLossRate = Math.max(0, Math.min(0.5, Number.isFinite(rate) ? rate : 0));
  return buildSnapshotAndRecord(ctrl);
}

export function setDqnWeights(
  ctrl: SimulationController,
  weights: DqnWeights
): SimulationSnapshot {
  ctrl.dqnWeights = weights;
  return advanceNetworksOneTick(ctrl, 'DQN_WEIGHTS_UPDATED', false);
}

export function toggleLinkFailure(
  ctrl: SimulationController,
  rawLink: string
): SimulationSnapshot {
  const edgeId =
    ctrl.topologyId === 'diamond_8'
      ? normalizeLinkId(rawLink)
      : normalizeGraphLinkId(ctrl.topology, rawLink);
  if (ctrl.failedLinks.has(edgeId)) {
    ctrl.failedLinks.delete(edgeId);
    ctrl.flappingLinks.delete(edgeId);
    return advanceNetworksOneTick(ctrl, `RESTORE_LINK:${edgeId}`, false);
  }
  ctrl.failedLinks.add(edgeId);
  return advanceNetworksOneTick(ctrl, `KILL_LINK:${edgeId}`, false);
}

export function toggleFlapLink(
  ctrl: SimulationController,
  rawLink: string
): SimulationSnapshot {
  const edgeId = normalizeLinkId(rawLink);
  if (ctrl.flappingLinks.has(edgeId)) {
    ctrl.flappingLinks.delete(edgeId);
    ctrl.failedLinks.delete(edgeId);
    return advanceNetworksOneTick(ctrl, `FLAP_STOP:${edgeId}`, false);
  }
  ctrl.flappingLinks.set(edgeId, ctrl.flapIntervalTicks);
  ctrl.failedLinks.add(edgeId);
  return advanceNetworksOneTick(ctrl, `FLAP_START:${edgeId}`, false);
}

export function setCongestionMultiplier(
  ctrl: SimulationController,
  multiplier: 1 | 3
): SimulationSnapshot {
  ctrl.congestionMultiplier = multiplier;
  return advanceNetworksOneTick(ctrl, `CONGESTION_BURST:${multiplier}x`, false);
}

export function resetSimulation(ctrl: SimulationController): SimulationSnapshot {
  const healthy = computeDijkstraPath('S', 'T', new Set());
  ctrl.tick = 0;
  ctrl.failedLinks.clear();
  ctrl.flappingLinks.clear();
  ctrl.congestionMultiplier = 1;
  ctrl.slotA = createSlot(ctrl.slotA.id, ctrl.qTable, ctrl.sarsaTable, healthy.path, healthy.totalBaseDelayMs);
  ctrl.slotB = createSlot(ctrl.slotB.id, ctrl.qTable, ctrl.sarsaTable, healthy.path, healthy.totalBaseDelayMs);
  ctrl.oracleLatencyMs = healthy.totalBaseDelayMs;
  ctrl.reachable = healthy.reachable;
  ctrl.lastEvent = 'RESET';
  ctrl.historyRows = [];
  ctrl.historyTruncated = false;
  return buildSnapshotAndRecord(ctrl);
}

export function retrainSimulationQTable(
  ctrl: SimulationController,
  weights: RewardWeights,
  episodes = DEFAULT_HYPERPARAMS.episodes,
  seed = DEFAULT_HYPERPARAMS.seed,
  hyperparamsOverride?: Partial<AgentHyperparams>,
  ablationsOverride?: Partial<AgentAblations>
): { durationMs: number; qStates: number; telemetry: TrainingTelemetry; policyDiff: PolicyDiffSummary } {
  const hp: AgentHyperparams = {
    ...ctrl.qTable.hyperparams,
    ...hyperparamsOverride,
    episodes,
    seed,
  };
  const ab: AgentAblations = { ...ctrl.qTable.ablations, ...ablationsOverride };
  const trainedQ = trainAgentTable(weights, hp, ab, 'q');
  const trainedSarsa = trainAgentTable(weights, hp, ab, 'sarsa');
  const policyDiff = swapTrainedTables(ctrl, trainedQ.qTable, trainedSarsa.qTable, trainedQ.telemetry);
  return {
    durationMs: trainedQ.telemetry.durationMs,
    qStates: countQStates(trainedQ.qTable),
    telemetry: trainedQ.telemetry,
    policyDiff,
  };
}

export function stepSimulation(ctrl: SimulationController): SimulationSnapshot {
  ctrl.tick += 1;
  const tickEvents: string[] = [];

  for (const [linkId, remaining] of Array.from(ctrl.flappingLinks.entries())) {
    const nextRem = remaining - 1;
    if (nextRem <= 0) {
      ctrl.flappingLinks.set(linkId, ctrl.flapIntervalTicks);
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

  return advanceNetworksOneTick(ctrl, tickEvents[0] ?? '', true);
}

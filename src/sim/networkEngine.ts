import {
  LINK_CAPACITY_PKTS_PER_TICK,
  NODE_IDS,
  NodeId,
  QUEUE_CAPACITY,
  effectiveLinkDelayMs,
  getEdgeBetween,
  queueDelayMs,
} from './topology';

export interface SimPacket {
  id: number;
  isPrimary: boolean;
  enqueuedAtTick: number;
  accumulatedDelayMs: number;
}

export interface TrafficTick {
  primaryPackets: number;
  crossTrafficAtD: number;
  jitterMs: number;
}

export interface ConservationStats {
  injected: number;
  delivered: number;
  dropped: number;
  inQueues: number;
}

export interface NetworkInstance {
  queues: Record<NodeId, SimPacket[]>;
  nextPacketId: number;
  primaryInjected: number;
  primaryDelivered: number;
  primaryDropped: number;
  totalInjected: number;
  totalDelivered: number;
  totalDropped: number;
  lastDeliveredLatencyMs: number;
}

export interface NetworkStepResult {
  deliveredPrimary: number;
  droppedPrimary: number;
  latencyMs: number;
}

function createEmptyQueues(): Record<NodeId, SimPacket[]> {
  return NODE_IDS.reduce(
    (acc, id) => {
      acc[id] = [];
      return acc;
    },
    {} as Record<NodeId, SimPacket[]>
  );
}

export function createNetworkInstance(initialLatencyMs = 46): NetworkInstance {
  return {
    queues: createEmptyQueues(),
    nextPacketId: 1,
    primaryInjected: 0,
    primaryDelivered: 0,
    primaryDropped: 0,
    totalInjected: 0,
    totalDelivered: 0,
    totalDropped: 0,
    lastDeliveredLatencyMs: initialLatencyMs,
  };
}

export function getQueueLengths(net: NetworkInstance): Record<NodeId, number> {
  const out = {} as Record<NodeId, number>;
  for (const id of NODE_IDS) {
    out[id] = net.queues[id].length;
  }
  return out;
}

export function getTotalConservation(net: NetworkInstance): ConservationStats {
  const inQueues = NODE_IDS.reduce((sum, id) => sum + net.queues[id].length, 0);
  return {
    injected: net.totalInjected,
    delivered: net.totalDelivered,
    dropped: net.totalDropped,
    inQueues,
  };
}

export function getPrimaryConservation(net: NetworkInstance): ConservationStats {
  const inQueues = NODE_IDS.reduce(
    (sum, id) => sum + net.queues[id].filter((p) => p.isPrimary).length,
    0
  );
  return {
    injected: net.primaryInjected,
    delivered: net.primaryDelivered,
    dropped: net.primaryDropped,
    inQueues,
  };
}

export function createTrafficTick(congestionMultiplier: number): TrafficTick {
  return {
    primaryPackets: 1,
    crossTrafficAtD: congestionMultiplier >= 3 ? 2 : congestionMultiplier === 2 ? 1 : 0,
    jitterMs: 0,
  };
}

function enqueuePacket(
  net: NetworkInstance,
  node: NodeId,
  packet: SimPacket
): boolean {
  const q = net.queues[node];
  if (q.length >= QUEUE_CAPACITY) {
    net.totalDropped += 1;
    if (packet.isPrimary) net.primaryDropped += 1;
    return false;
  }
  q.push(packet);
  return true;
}

function dropPacket(net: NetworkInstance, packet: SimPacket): void {
  net.totalDropped += 1;
  if (packet.isPrimary) net.primaryDropped += 1;
}

/**
 * Advances one isolated FIFO packet-level network by one discrete tick.
 * Both Q-learning and Dijkstra receive the exact same TrafficTick on separate
 * NetworkInstance state, guaranteeing strict A/B queue isolation and conservation:
 *   injected === delivered + dropped + inQueues
 */
export function stepIsolatedNetwork(
  net: NetworkInstance,
  route: NodeId[],
  failedLinks: Set<string>,
  traffic: TrafficTick,
  tick: number,
  timeoutLatencyMs: number
): NetworkStepResult {
  const deliveredLatencies: number[] = [];
  let droppedPrimaryThisTick = 0;

  // 1. Inject background cross-traffic at router D destined for T
  for (let i = 0; i < traffic.crossTrafficAtD; i++) {
    const pkt: SimPacket = {
      id: net.nextPacketId++,
      isPrimary: false,
      enqueuedAtTick: tick,
      accumulatedDelayMs: 0,
    };
    net.totalInjected += 1;
    if (failedLinks.has('D-T')) {
      dropPacket(net, pkt);
    } else {
      enqueuePacket(net, 'D', pkt);
    }
  }

  // 2. Inject primary S -> T packets and traverse route hops up to the bottleneck FIFO at D
  //    or drop cleanly if a link on the active route is severed / unreachable.
  const routeHasValidTarget = route.length >= 2 && route[0] === 'S' && route[route.length - 1] === 'T';

  for (let i = 0; i < traffic.primaryPackets; i++) {
    const pkt: SimPacket = {
      id: net.nextPacketId++,
      isPrimary: true,
      enqueuedAtTick: tick,
      accumulatedDelayMs: 0,
    };
    net.totalInjected += 1;
    net.primaryInjected += 1;

    if (!routeHasValidTarget) {
      dropPacket(net, pkt);
      droppedPrimaryThisTick += 1;
      continue;
    }

    let dropped = false;
    let buffered = false;
    for (let h = 0; h < route.length - 1; h++) {
      const from = route[h];
      const to = route[h + 1];
      const edge = getEdgeBetween(from, to);
      if (!edge || failedLinks.has(edge.id)) {
        dropPacket(net, pkt);
        droppedPrimaryThisTick += 1;
        dropped = true;
        break;
      }

      const queuePos = net.queues[to].length;
      const nextAfterTo = route[h + 2];
      if (to === 'D' && nextAfterTo === 'T') {
        // Shared bottleneck FIFO queue at D->T: enqueue and let D->T service rate drain packets.
        if (queuePos >= QUEUE_CAPACITY) {
          dropPacket(net, pkt);
          droppedPrimaryThisTick += 1;
          dropped = true;
          break;
        }
        pkt.accumulatedDelayMs += edge.baseDelayMs + queueDelayMs(queuePos);
        enqueuePacket(net, 'D', pkt);
        buffered = true;
        break;
      }

      if (queuePos >= QUEUE_CAPACITY) {
        dropPacket(net, pkt);
        droppedPrimaryThisTick += 1;
        dropped = true;
        break;
      }
      pkt.accumulatedDelayMs += effectiveLinkDelayMs(edge.baseDelayMs, queuePos);
    }

    if (!dropped && !buffered) {
      net.totalDelivered += 1;
      net.primaryDelivered += 1;
      const finalLat = Math.max(1, Math.round(pkt.accumulatedDelayMs + traffic.jitterMs));
      deliveredLatencies.push(finalLat);
      net.lastDeliveredLatencyMs = finalLat;
    }
  }

  // 3. Drain D's FIFO queue toward T at LINK_CAPACITY_PKTS_PER_TICK
  const dQueue = net.queues.D;
  const dToTEdge = getEdgeBetween('D', 'T');
  const dToTUp = dToTEdge ? !failedLinks.has(dToTEdge.id) : false;

  if (!dToTUp) {
    // Severed egress drops queued packets waiting for D->T
    while (dQueue.length > 0) {
      const pkt = dQueue.shift()!;
      dropPacket(net, pkt);
      if (pkt.isPrimary) droppedPrimaryThisTick += 1;
    }
  } else {
    const drainCount = Math.min(LINK_CAPACITY_PKTS_PER_TICK, dQueue.length);
    for (let k = 0; k < drainCount; k++) {
      const pkt = dQueue.shift()!;
      if (pkt.isPrimary) {
        // Add remaining egress hop latency from D to T (real propagation delay)
        const dIdx = route.indexOf('D');
        let egressLat = dToTEdge!.baseDelayMs;
        if (dIdx >= 0 && dIdx < route.length - 1) {
          const nextNode = route[dIdx + 1];
          const nextEdge = getEdgeBetween('D', nextNode);
          if (!nextEdge || failedLinks.has(nextEdge.id)) {
            dropPacket(net, pkt);
            droppedPrimaryThisTick += 1;
            continue;
          }
          egressLat = effectiveLinkDelayMs(nextEdge.baseDelayMs, net.queues[nextNode].length);
          // Any further hop after nextNode
          let hopFailed = false;
          for (let h = dIdx + 1; h < route.length - 1; h++) {
            const e = getEdgeBetween(route[h], route[h + 1]);
            if (!e || failedLinks.has(e.id)) {
              dropPacket(net, pkt);
              droppedPrimaryThisTick += 1;
              hopFailed = true;
              break;
            }
            egressLat += effectiveLinkDelayMs(e.baseDelayMs, net.queues[route[h + 1]].length);
          }
          if (hopFailed) continue;
        }
        pkt.accumulatedDelayMs += egressLat;
        net.totalDelivered += 1;
        net.primaryDelivered += 1;
        const finalLat = Math.max(1, Math.round(pkt.accumulatedDelayMs + traffic.jitterMs));
        deliveredLatencies.push(finalLat);
        net.lastDeliveredLatencyMs = finalLat;
      } else {
        net.totalDelivered += 1;
      }
    }
  }

  let latencyMs: number;
  if (deliveredLatencies.length > 0) {
    const avg =
      deliveredLatencies.reduce((a, b) => a + b, 0) / deliveredLatencies.length;
    latencyMs = Math.round(avg);
  } else if (droppedPrimaryThisTick > 0) {
    latencyMs = timeoutLatencyMs;
  } else {
    latencyMs = net.lastDeliveredLatencyMs;
  }

  return {
    deliveredPrimary: deliveredLatencies.length,
    droppedPrimary: droppedPrimaryThisTick,
    latencyMs,
  };
}

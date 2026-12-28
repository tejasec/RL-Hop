import { useState } from 'react';
import { ALGORITHM_META } from '../sim/algorithms';
import { SimulationSnapshot } from '../sim/simulator';
import {
  ALL_NEIGHBORS,
  NodeId,
  QUEUE_CAPACITY,
  effectiveLinkDelayMs,
  formatEdgeLabel,
  getEdgeBetween,
} from '../sim/topology';

type TraceAlgo = 'q' | 'dijkstra';

interface PacketTraceTabProps {
  snapshot: SimulationSnapshot;
}

function bucketBadgeClass(bucket: string): string {
  if (bucket === 'high') return 'bg-[#EB5757]/20 text-[#EB5757] border-[#EB5757]/40';
  if (bucket === 'med') return 'bg-[#F59E0B]/20 text-[#F59E0B] border-[#F59E0B]/40';
  if (bucket === 'low') return 'bg-[#3FB950]/20 text-[#3FB950] border-[#3FB950]/40';
  return 'bg-[#2B2B29] text-[#9A9A95] border-[#3C3C39]';
}

function rttBucketLabel(baseDelayMs: number, nbQueueLen: number): 'fast' | 'ok' | 'slow' {
  const eff = effectiveLinkDelayMs(baseDelayMs, nbQueueLen);
  if (eff <= 17) return 'fast';
  if (eff <= 21) return 'ok';
  return 'slow';
}

export function PacketTraceTab({ snapshot }: PacketTraceTabProps) {
  const [algo, setAlgo] = useState<TraceAlgo>('q');
  const [frozen, setFrozen] = useState(false);
  const [frozenSnap, setFrozenSnap] = useState<SimulationSnapshot | null>(null);

  const handleToggleFreeze = () => {
    if (frozen) {
      setFrozen(false);
      setFrozenSnap(null);
    } else {
      setFrozenSnap(snapshot);
      setFrozen(true);
    }
  };

  const viewSnap = frozen && frozenSnap ? frozenSnap : snapshot;
  const failedSet = new Set(viewSnap.failedLinks);
  const activeNodes = algo === 'q' ? viewSnap.qNodes : viewSnap.dijkstraNodes;
  const qTrace = viewSnap.qHopTrace ?? [];

  const isSlotARl =
    viewSnap.slotAId === 'q_frozen' ||
    viewSnap.slotAId === 'q_online' ||
    viewSnap.slotAId === 'sarsa';
  const activeRouteForTrace = algo === 'q' ? viewSnap.qAgent.route : viewSnap.dijkstra.route;

  // Build hop list for classical algorithms or Dijkstra from isolated network state
  const dHops: Array<{ from: NodeId; to: NodeId; droppedHere: boolean; dropReason: string }> = [];
  if (algo === 'dijkstra' || !isSlotARl) {
    let droppedEarlier = false;
    for (let i = 0; i < activeRouteForTrace.length - 1; i++) {
      if (droppedEarlier) break;
      const from = activeRouteForTrace[i];
      const to = activeRouteForTrace[i + 1];
      const edge = getEdgeBetween(from, to);
      const linkDown = edge ? failedSet.has(edge.id) : true;
      const nextNodeFull = (activeNodes[to]?.queueLen ?? 0) >= QUEUE_CAPACITY;
      const droppedHere = linkDown || nextNodeFull;
      const dropReason = linkDown
        ? `link ${edge ? formatEdgeLabel(edge.id) : `${from}–${to}`} down`
        : nextNodeFull
          ? `buffer full ${QUEUE_CAPACITY}/${QUEUE_CAPACITY}`
          : '';
      dHops.push({ from, to, droppedHere, dropReason });
      if (droppedHere) droppedEarlier = true;
    }
  }

  const hasTrace = algo === 'q' && isSlotARl ? qTrace.length > 0 : dHops.length > 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-2.5">
        <div
          role="group"
          aria-label="Trace algorithm selector"
          className="inline-flex rounded-[6px] border border-[#3C3C39] bg-[#181817] overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setAlgo('q')}
            className={`font-mono text-[0.71875rem] px-2.5 py-1 cursor-pointer transition-colors ${
              algo === 'q'
                ? 'bg-[#4A9EFF]/20 text-[#4A9EFF] font-semibold'
                : 'text-[#8E8E89] hover:text-[#E8E6E1]'
            }`}
          >
            {ALGORITHM_META[viewSnap.slotAId].shortLabel}
          </button>
          <button
            type="button"
            onClick={() => setAlgo('dijkstra')}
            className={`font-mono text-[0.71875rem] px-2.5 py-1 border-l border-[#2E2E2C] cursor-pointer transition-colors ${
              algo === 'dijkstra'
                ? 'bg-[#EB5757]/20 text-[#EB5757] font-semibold'
                : 'text-[#8E8E89] hover:text-[#E8E6E1]'
            }`}
          >
            {ALGORITHM_META[viewSnap.slotBId].shortLabel}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[0.65625rem] text-[#8E8E89] tabular-nums">
            {frozen ? `Frozen @ tick #${viewSnap.tick}` : `Live · tick #${viewSnap.tick}`}
          </span>
          <button
            type="button"
            onClick={handleToggleFreeze}
            className={`font-mono text-[0.6875rem] px-2.5 py-1 rounded-[5px] border transition-colors cursor-pointer ${
              frozen
                ? 'bg-[#F59E0B]/18 border-[#F59E0B]/60 text-[#F59E0B] font-medium'
                : 'bg-[#181817] border-[#3C3C39] text-[#C8C8C3] hover:bg-[#2A2A28]'
            }`}
          >
            {frozen ? 'Unfreeze' : 'Freeze Snapshot'}
          </button>
        </div>
      </div>

      {/* Partitioned State Handling */}
      {!viewSnap.reachable || !hasTrace ? (
        <div className="rounded-[8px] bg-[#EB5757]/10 border border-[#EB5757]/40 p-3.5 text-[0.75rem] leading-[1.5] text-[#F0F0EC]">
          <div className="font-mono font-semibold text-[#EB5757] mb-1">
            No reachable path to T — packets dropped at ingress/bottleneck
          </div>
          <p className="text-[#C8C8C3] text-[0.71875rem]">
            Severed links ({viewSnap.failedLinks.map(formatEdgeLabel).join(', ') || 'cut'}) partition{' '}
            <span className="font-mono">S</span> from <span className="font-mono">T</span>.
            Restore any link on the cut to resume hop-by-hop forwarding.
          </p>
        </div>
      ) : algo === 'q' && isSlotARl ? (
        <div className="flex flex-col gap-2.5">
          {qTrace.map((hop, idx) => {
            const fromSnap = activeNodes[hop.from];
            const neighborEntries = ALL_NEIGHBORS[hop.from].map(({ neighbor, edge: nbEdge }) => {
              const up = !failedSet.has(nbEdge.id);
              const qVal = hop.candidateQValues[neighbor] ?? fromSnap?.qValues[neighbor];
              const rttB = rttBucketLabel(nbEdge.baseDelayMs, activeNodes[neighbor]?.queueLen ?? 0);
              return { neighbor, up, qVal, rttB };
            });

            const chosenVal = hop.candidateQValues[hop.to];
            const runnerUp = Object.entries(hop.candidateQValues)
              .filter(([n]) => n !== hop.to)
              .sort((a, b) => b[1] - a[1])[0];

            const rb = hop.rewardBreakdown;
            const delivered = hop.to === 'T' && !hop.dropped;
            const decisionLabel =
              hop.chosenBy === 'loop_guard' ? 'loop guard →' : 'argmax Q →';

            return (
              <div
                key={`${hop.from}-${hop.to}-${idx}`}
                className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#2E2E2C] pb-1.5">
                  <span className="font-mono text-[0.75rem] font-semibold text-[#F0F0EC]">
                    Hop {idx + 1}: {hop.from} → {hop.to}
                  </span>
                  <span className="font-mono text-[0.65625rem] text-[#8E8E89]">
                    base {hop.baseDelayMs} ms · queue +{hop.queueDelayMs} ms
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">1. Ingress Buffer</span>
                  <span className="font-mono text-right text-[#C8C8C3]">
                    {hop.from} queue {hop.fromQueueLen}/{QUEUE_CAPACITY}{' '}
                    <span
                      className={`inline-block px-1.5 py-0.2 rounded-[3px] border text-[0.625rem] ${bucketBadgeClass(
                        fromSnap?.bucket ?? 'empty'
                      )}`}
                    >
                      {fromSnap?.bucket ?? 'empty'}
                    </span>
                    {fromSnap?.stateSource && (
                      <span className="ml-1.5 text-[0.625rem] text-[#8E8E89]">
                        [{fromSnap.stateSource}]
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex flex-col gap-1 text-[0.71875rem]">
                  <span className="text-[#8E8E89]">2. Local State / Table Lookup</span>
                  <div className="font-mono text-[0.65625rem] text-[#AEAEA9] bg-[#181817] border border-[#2C2C29] rounded-[5px] px-2 py-1.5">
                    own={fromSnap?.bucket ?? 'empty'} · neighbors=[
                    {neighborEntries
                      .map((n) => `${n.neighbor}:${n.up ? 'up' : 'down'}/${n.rttB}`)
                      .join(', ')}
                    ]
                  </div>
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">3. Next-Hop Decision</span>
                  <span className="font-mono text-right text-[#4A9EFF]">
                    {decisionLabel} {hop.to} ★ (
                    {typeof chosenVal === 'number'
                      ? `${chosenVal >= 0 ? '+' : ''}${chosenVal.toFixed(1)}`
                      : '—'}
                    )
                    {runnerUp && (
                      <span className="text-[#8E8E89]">
                        {' '}
                        vs {runnerUp[0]} (
                        {runnerUp[1] >= 0 ? '+' : ''}
                        {runnerUp[1].toFixed(1)})
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">4. Outcome</span>
                  {hop.dropped ? (
                    <span className="font-mono font-medium text-right text-[#EB5757]">
                      DROPPED at {hop.from} ({hop.dropReason})
                    </span>
                  ) : (
                    <span className="font-mono font-medium text-right text-[#3FB950]">
                      Forwarded → {hop.to} (+{hop.hopLatencyMs} ms)
                    </span>
                  )}
                </div>

                <div className="border-t border-[#2E2E2C] pt-1.5 flex flex-col gap-1 text-[0.6875rem]">
                  <span className="text-[#8E8E89]">5. Logged Reward Breakdown</span>
                  <div className="font-mono text-[0.65625rem] flex flex-wrap gap-x-2.5 gap-y-1 text-[#C8C8C3]">
                    <span className={rb.deliver > 0 ? 'text-[#3FB950]' : 'text-[#8E8E89]'}>
                      +deliver: {rb.deliver >= 0 ? `+${rb.deliver.toFixed(1)}` : rb.deliver.toFixed(1)}
                    </span>
                    <span className="text-[#F59E0B]">−latency: {rb.latency.toFixed(2)}</span>
                    <span className={rb.drop < 0 ? 'text-[#EB5757]' : 'text-[#8E8E89]'}>
                      −drop: {rb.drop.toFixed(1)}
                    </span>
                    <span className="text-[#AEAEA9]">−queue: {rb.queue.toFixed(2)}</span>
                    {!delivered && !hop.dropped && (
                      <span className="text-[#8E8E89]">(+ γ·max Q at {hop.to})</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {dHops.map((hop, idx) => {
            const fromSnap = activeNodes[hop.from];
            const toSnap = activeNodes[hop.to];
            const edge = getEdgeBetween(hop.from, hop.to);
            const baseDelay = edge?.baseDelayMs ?? 20;
            const hopLatencyMs = effectiveLinkDelayMs(baseDelay, toSnap?.queueLen ?? 0);
            const isReconverging = viewSnap.dijkstra.spfState === 'reconverging';

            return (
              <div
                key={`${hop.from}-${hop.to}-${idx}`}
                className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#2E2E2C] pb-1.5">
                  <span className="font-mono text-[0.75rem] font-semibold text-[#F0F0EC]">
                    Hop {idx + 1}: {hop.from} → {hop.to}
                  </span>
                  <span className="font-mono text-[0.65625rem] text-[#8E8E89]">
                    base {baseDelay} ms
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">1. Ingress Buffer</span>
                  <span className="font-mono text-right text-[#C8C8C3]">
                    {hop.from} queue {fromSnap?.queueLen ?? 0}/{QUEUE_CAPACITY}{' '}
                    <span
                      className={`inline-block px-1.5 py-0.2 rounded-[3px] border text-[0.625rem] ${bucketBadgeClass(
                        fromSnap?.bucket ?? 'empty'
                      )}`}
                    >
                      {fromSnap?.bucket ?? 'empty'}
                    </span>
                  </span>
                </div>

                <div className="flex flex-col gap-1 text-[0.71875rem]">
                  <span className="text-[#8E8E89]">2. State / Table Lookup</span>
                  {isReconverging ? (
                    <div className="font-mono text-[0.65625rem] text-[#EB5757] bg-[#EB5757]/10 border border-[#EB5757]/40 rounded-[5px] px-2 py-1.5">
                      STALE FIB — SPF RECONVERGING (
                      {(viewSnap.dijkstra.spfRemainingMs / 1000).toFixed(1)}s remaining)
                    </div>
                  ) : (
                    <div className="font-mono text-[0.65625rem] text-[#AEAEA9] bg-[#181817] border border-[#2C2C29] rounded-[5px] px-2 py-1.5">
                      Global FIB Lookup (shortest static tree to T)
                    </div>
                  )}
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">3. Next-Hop Decision</span>
                  <span className="font-mono text-right text-[#EB5757]">
                    Static shortest hop → {hop.to}
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">4. Outcome</span>
                  {hop.droppedHere ? (
                    <span className="font-mono font-medium text-right text-[#EB5757]">
                      DROPPED at {hop.from} ({hop.dropReason})
                    </span>
                  ) : (
                    <span className="font-mono font-medium text-right text-[#3FB950]">
                      Forwarded → {hop.to} (+{hopLatencyMs} ms)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { DEFAULT_REWARD_WEIGHTS, MAX_LATENCY_SCALE_MS, RewardWeights } from '../sim/qAgent';
import { SimulationSnapshot } from '../sim/simulator';
import {
  ALL_NEIGHBORS,
  NodeId,
  QUEUE_CAPACITY,
  formatEdgeLabel,
  getEdgeBetween,
  queueToBucket,
} from '../sim/topology';

type TraceAlgo = 'q' | 'dijkstra';

interface PacketTraceTabProps {
  snapshot: SimulationSnapshot;
  activeWeights: RewardWeights;
}

function bucketBadgeClass(bucket: string): string {
  if (bucket === 'high') return 'bg-[#EB5757]/20 text-[#EB5757] border-[#EB5757]/40';
  if (bucket === 'med') return 'bg-[#F59E0B]/20 text-[#F59E0B] border-[#F59E0B]/40';
  if (bucket === 'low') return 'bg-[#3FB950]/20 text-[#3FB950] border-[#3FB950]/40';
  return 'bg-[#2B2B29] text-[#9A9A95] border-[#3C3C39]';
}

function rttBucketLabel(baseDelayMs: number, nbQueueLen: number): 'fast' | 'ok' | 'slow' {
  const bIdx = queueToBucket(nbQueueLen).index;
  const eff = baseDelayMs + bIdx * 4;
  if (eff <= 17) return 'fast';
  if (eff <= 21) return 'ok';
  return 'slow';
}

export function PacketTraceTab({
  snapshot,
  activeWeights = DEFAULT_REWARD_WEIGHTS,
}: PacketTraceTabProps) {
  const [algo, setAlgo] = useState<TraceAlgo>('q');
  const [frozen, setFrozen] = useState(false);
  const [frozenSnap, setFrozenSnap] = useState<SimulationSnapshot | null>(null);

  useEffect(() => {
    if (!frozen) {
      setFrozenSnap(null);
    }
  }, [frozen]);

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
  const route = algo === 'q' ? viewSnap.qAgent.route : viewSnap.dijkstra.route;
  const failedSet = new Set(viewSnap.failedLinks);

  // Stop rendering hops after a broken link drop in Dijkstra reconverging state
  const hops: Array<{ from: NodeId; to: NodeId; droppedHere: boolean; dropReason: string }> = [];
  let droppedEarlier = false;
  for (let i = 0; i < route.length - 1; i++) {
    if (droppedEarlier) break;
    const from = route[i];
    const to = route[i + 1];
    const edge = getEdgeBetween(from, to);
    const linkDown = edge ? failedSet.has(edge.id) : true;
    const nextNodeFull = (viewSnap.nodes[to]?.queueLen ?? 0) >= QUEUE_CAPACITY;
    const droppedHere = linkDown || nextNodeFull;
    const dropReason = linkDown
      ? `link ${edge ? formatEdgeLabel(edge.id) : `${from}–${to}`} down`
      : nextNodeFull
        ? `buffer full ${QUEUE_CAPACITY}/${QUEUE_CAPACITY}`
        : '';
    hops.push({ from, to, droppedHere, dropReason });
    if (droppedHere) droppedEarlier = true;
  }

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
            Q-Learning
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
            Dijkstra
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
      {!viewSnap.reachable || route.length < 2 ? (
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
      ) : (
        /* Vertical Hop-by-Hop Timeline */
        <div className="flex flex-col gap-2.5">
          {hops.map((hop, idx) => {
            const fromSnap = viewSnap.nodes[hop.from];
            const toSnap = viewSnap.nodes[hop.to];
            const edge = getEdgeBetween(hop.from, hop.to);
            const baseDelay = edge?.baseDelayMs ?? 20;
            const toBucketIdx = queueToBucket(toSnap?.queueLen ?? 0).index;
            const hopLatencyMs = baseDelay + toBucketIdx * 5;

            const neighborEntries = ALL_NEIGHBORS[hop.from].map(({ neighbor, edge: nbEdge }) => {
              const up = !failedSet.has(nbEdge.id);
              const qVal = fromSnap?.qValues[neighbor] ?? -activeWeights.drop;
              const rttB = rttBucketLabel(nbEdge.baseDelayMs, viewSnap.nodes[neighbor]?.queueLen ?? 0);
              return { neighbor, up, qVal, rttB };
            });

            const sortedQ = [...neighborEntries].sort((a, b) => b.qVal - a.qVal);
            const chosenEntry = neighborEntries.find((n) => n.neighbor === hop.to);
            const runnerUp = sortedQ.find((n) => n.neighbor !== hop.to);

            // Reward breakdown for Q-learning tab
            const delivered = hop.to === 'T' && !hop.droppedHere;
            const rDeliver = delivered ? activeWeights.deliver : 0;
            const rLatency =
              -activeWeights.latency *
              Math.min(1.5, Math.max(0, hopLatencyMs / MAX_LATENCY_SCALE_MS));
            const rDrop = hop.droppedHere ? -activeWeights.drop : 0;
            const rQueue =
              -activeWeights.queue *
              Math.min(1, Math.max(0, (toSnap?.queueLen ?? 0) / QUEUE_CAPACITY));

            const isReconverging =
              algo === 'dijkstra' && viewSnap.dijkstra.spfState === 'reconverging';

            return (
              <div
                key={`${hop.from}-${hop.to}-${idx}`}
                className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2"
              >
                {/* Hop Header */}
                <div className="flex items-center justify-between gap-2 border-b border-[#2E2E2C] pb-1.5">
                  <span className="font-mono text-[0.75rem] font-semibold text-[#F0F0EC]">
                    Hop {idx + 1}: {hop.from} → {hop.to}
                  </span>
                  <span className="font-mono text-[0.65625rem] text-[#8E8E89]">
                    base {baseDelay} ms
                  </span>
                </div>

                {/* Stage 1: Ingress Buffer Check */}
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

                {/* Stage 2: Local State / Table Lookup */}
                <div className="flex flex-col gap-1 text-[0.71875rem]">
                  <span className="text-[#8E8E89]">2. State / Table Lookup</span>
                  {algo === 'q' ? (
                    <div className="font-mono text-[0.65625rem] text-[#AEAEA9] bg-[#181817] border border-[#2C2C29] rounded-[5px] px-2 py-1.5">
                      own={fromSnap?.bucket ?? 'empty'} · neighbors=[
                      {neighborEntries
                        .map(
                          (n) =>
                            `${n.neighbor}:${n.up ? 'up' : 'down'}/${n.rttB}`
                        )
                        .join(', ')}
                      ]
                    </div>
                  ) : isReconverging ? (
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

                {/* Stage 3: Next-Hop Decision */}
                <div className="flex items-start justify-between gap-2 text-[0.71875rem]">
                  <span className="text-[#8E8E89] shrink-0">3. Next-Hop Decision</span>
                  {algo === 'q' ? (
                    <span className="font-mono text-right text-[#4A9EFF]">
                      argmax Q → {hop.to} ★ (
                      {chosenEntry
                        ? `${chosenEntry.qVal >= 0 ? '+' : ''}${chosenEntry.qVal.toFixed(1)}`
                        : '—'}
                      )
                      {runnerUp && (
                        <span className="text-[#8E8E89]">
                          {' '}
                          vs {runnerUp.neighbor} (
                          {runnerUp.qVal >= 0 ? '+' : ''}
                          {runnerUp.qVal.toFixed(1)})
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="font-mono text-right text-[#EB5757]">
                      Static shortest hop → {hop.to}
                    </span>
                  )}
                </div>

                {/* Stage 4: Forward / Drop Outcome */}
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

                {/* Stage 5: Reward Signal (Q-Learning only) */}
                {algo === 'q' && (
                  <div className="border-t border-[#2E2E2C] pt-1.5 flex flex-col gap-1 text-[0.6875rem]">
                    <span className="text-[#8E8E89]">5. Reward Signal Breakdown</span>
                    <div className="font-mono text-[0.65625rem] flex flex-wrap gap-x-2.5 gap-y-1 text-[#C8C8C3]">
                      <span className={rDeliver > 0 ? 'text-[#3FB950]' : 'text-[#8E8E89]'}>
                        +deliver: {rDeliver >= 0 ? `+${rDeliver.toFixed(1)}` : rDeliver.toFixed(1)}
                      </span>
                      <span className="text-[#F59E0B]">
                        −latency: {rLatency.toFixed(2)}
                      </span>
                      <span className={rDrop < 0 ? 'text-[#EB5757]' : 'text-[#8E8E89]'}>
                        −drop: {rDrop.toFixed(1)}
                      </span>
                      <span className="text-[#AEAEA9]">
                        −queue: {rQueue.toFixed(2)}
                      </span>
                      {!delivered && !hop.droppedHere && (
                        <span className="text-[#8E8E89]">(+ γ·max Q at {hop.to})</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

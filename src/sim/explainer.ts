import { NodeId, QueueBucket, SpfState, formatEdgeLabel, formatPath } from './topology';

export const DEFAULT_EXPLANATION =
  'topology nominal — all 13 links up at 1x load. both q-learning and dijkstra currently share S → B → D → T using pretrained local q-values (0 drops). click any link to fail it, toggle 3x burst for congestion routing, or click a router node to inspect its q-table.';

export interface ExplanationContext {
  reachable: boolean;
  failedLinks: string[];
  flappingLinks: string[];
  congestionMultiplier: number;
  qRoute: NodeId[];
  dijkstraRoute: NodeId[];
  dijkstraSpfState: SpfState;
  dijkstraSpfRemainingMs: number;
  qDrops: number;
  dijkstraDrops: number;
  nodeBuckets: Record<NodeId, QueueBucket>;
  lastEvent: string;
  dropPenaltyWeight?: number;
}

/**
 * Deterministic 3-part natural-language state analyzer:
 *   1. What changed
 *   2. Mechanism
 *   3. Learner takeaway
 */
export function buildExplanation(ctx: ExplanationContext): string {
  const qRouteStr = formatPath(ctx.qRoute);
  const dRouteStr = formatPath(ctx.dijkstraRoute);

  if (!ctx.reachable || ctx.lastEvent === 'PARTITION') {
    const failedStr =
      ctx.failedLinks.map(formatEdgeLabel).join(', ') || 'multiple links';
    return (
      `topology partitioned (${failedStr} down) — no path to T. ` +
      `both q-learning and dijkstra dropped packets (${ctx.qDrops} q / ${ctx.dijkstraDrops} dijkstra lost) ` +
      `because every cut between S and T is severed. ` +
      'restore a failed link or press Reset to re-establish reachability.'
    );
  }

  if (
    ctx.lastEvent.startsWith('FLAP_START:') ||
    ctx.flappingLinks.length > 0
  ) {
    const flapLabels = ctx.flappingLinks.map(formatEdgeLabel).join(', ');
    const isDown = ctx.flappingLinks.some((id) => ctx.failedLinks.includes(id));
    const stateWord = isDown ? 'down' : 'up';
    return (
      `link ${flapLabels} flapping every 1.5s (currently ${stateWord}). ` +
      `q-learning router B reacts in 1 hop to ${qRouteStr} whenever the link drops, while dijkstra ` +
      `keeps re-entering its 4.0s SPF reconvergence window (${ctx.dijkstraDrops} lost on ${dRouteStr}). ` +
      "watch dijkstra's latency std-dev spike during oscillation, or click a router node to inspect local q-values."
    );
  }

  if (ctx.lastEvent.startsWith('FLAP_STOP:') && ctx.failedLinks.length === 0) {
    return (
      `flapping stopped on ${formatEdgeLabel(ctx.lastEvent.split(':')[1] ?? 'D-T')} — link stabilized. ` +
      `q-learning and dijkstra returned to ${qRouteStr} after ${ctx.dijkstraDrops} cumulative dijkstra drops. ` +
      'export benchmark.csv to compare the oscillation recovery curve, or trigger Burst 3x to test congestion routing.'
    );
  }

  if (ctx.failedLinks.length === 0 && ctx.congestionMultiplier <= 1) {
    return DEFAULT_EXPLANATION;
  }

  if (ctx.failedLinks.length === 0 && ctx.congestionMultiplier > 1) {
    const hotNodes = (Object.entries(ctx.nodeBuckets) as Array<[NodeId, QueueBucket]>)
      .filter(([, b]) => b === 'med' || b === 'high')
      .map(([id]) => id);
    const hotText = hotNodes.length > 0 ? hotNodes.join(', ') : 'D';
    return (
      `congestion burst ${ctx.congestionMultiplier}x active on centerline — all links up. ` +
      `queue pressure spiked at ${hotText}, so q-learning saw elevated queue penalties and shifted to ${qRouteStr} ` +
      `while dijkstra stayed static on ${dRouteStr} (${ctx.dijkstraDrops} drops). ` +
      'compare rolling latency std-dev between both cards, or click router D to inspect its queue bucket.'
    );
  }

  const failedLabels = ctx.failedLinks.map(formatEdgeLabel).join(', ');
  const primaryFailed = ctx.failedLinks[ctx.failedLinks.length - 1];
  const primaryLabel = formatEdgeLabel(primaryFailed);
  const fromNode = primaryFailed.split('-')[0];

  if (ctx.dijkstraSpfState === 'reconverging') {
    const secs = (ctx.dijkstraSpfRemainingMs / 1000).toFixed(1);
    const dropWeightLabel = Number(ctx.dropPenaltyWeight ?? 50);
    return (
      `link ${failedLabels} severed. ` +
      `q-learning router ${fromNode} saw -${dropWeightLabel} drop penalty in local q-values and rerouted within 1 hop to ${qRouteStr} (${ctx.qDrops} drops); ` +
      `dijkstra is locked in a ${secs}s SPF reconvergence window along stale ${dRouteStr} (${ctx.dijkstraDrops} lost). ` +
      'compare rolling latency std-dev as dijkstra reconverges, or click a router node to inspect local q-values.'
    );
  }

  if (qRouteStr === 'S → B → D → T' && dRouteStr === 'S → B → D → T') {
    return (
      `outer link ${primaryLabel} severed off the centerline path. ` +
      'both q-learning and dijkstra continue forwarding along S → B → D → T with 0 drops while outer backup capacity is reduced. ' +
      `click ${primaryLabel} again to restore it, or click a centerline link like D–T to trigger failover.`
    );
  }

  return (
    `link ${failedLabels} severed and dijkstra SPF converged to ${dRouteStr}. ` +
    `q-learning held ${qRouteStr} with ${ctx.qDrops} drops compared to ${ctx.dijkstraDrops} lost during dijkstra's 4.0s SPF outage. ` +
    `click ${primaryLabel} to restore it, or click another link to test cascading failover.`
  );
}

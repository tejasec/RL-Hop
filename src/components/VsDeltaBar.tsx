import { ALGORITHM_IDS, ALGORITHM_META, RoutingAlgorithmId } from '../sim/algorithms';
import { MAX_LATENCY_SCALE_MS } from '../sim/simulator';
import { NodeId, SpfState } from '../sim/topology';
import { InfoTooltip } from './InfoTooltip';

interface VsDeltaBarProps {
  reachable: boolean;
  allLinksUp: boolean;
  congestionMultiplier: number;
  qRoute: NodeId[];
  dijkstraRoute: NodeId[];
  qLatencyMs: number;
  dijkstraLatencyMs: number;
  qDrops: number;
  dijkstraDrops: number;
  spfState: SpfState;
  qHistory: number[];
  dHistory: number[];
  slotAId?: RoutingAlgorithmId;
  slotBId?: RoutingAlgorithmId;
  oracleLatencyMs?: number;
  onChangeSlots?: (slotA: RoutingAlgorithmId, slotB: RoutingAlgorithmId) => void;
}

const CHART_W = 240;
const CHART_H = 28;
const MAX_TICKS = 25;
const MIN_SPARK_MS = 30;

function buildPoints(samples: number[]): string {
  const slice = samples.slice(-MAX_TICKS);
  const count = slice.length;
  return slice
    .map((val, idx) => {
      const x =
        count <= 1
          ? CHART_W
          : ((MAX_TICKS - count + idx) / (MAX_TICKS - 1)) * CHART_W;
      const norm = Math.max(
        0,
        Math.min(1, (val - MIN_SPARK_MS) / (MAX_LATENCY_SCALE_MS - MIN_SPARK_MS))
      );
      const y = CHART_H - 3 - norm * (CHART_H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function VsDeltaBar({
  reachable,
  allLinksUp,
  congestionMultiplier,
  qRoute,
  dijkstraRoute,
  qLatencyMs,
  dijkstraLatencyMs,
  qDrops,
  dijkstraDrops,
  spfState,
  qHistory,
  dHistory,
  slotAId = 'q_frozen',
  slotBId = 'dijkstra_ospf',
  oracleLatencyMs,
  onChangeSlots,
}: VsDeltaBarProps) {
  const labelA = ALGORITHM_META[slotAId].shortLabel;
  const labelB = ALGORITHM_META[slotBId].shortLabel;
  const isHealthyTied =
    reachable &&
    allLinksUp &&
    congestionMultiplier === 1 &&
    qRoute.join(',') === dijkstraRoute.join(',');

  const delta = qLatencyMs - dijkstraLatencyMs;
  const dropsPrevented = Math.max(0, dijkstraDrops - qDrops);

  let statusLabel = 'Tied · Healthy';
  let statusClass = 'bg-[#3FB950]/12 border-[#3FB950]/40 text-[#3FB950]';

  if (!reachable) {
    statusLabel = 'Partitioned';
    statusClass = 'bg-[#EB5757]/15 border-[#EB5757]/50 text-[#EB5757]';
  } else if (spfState === 'reconverging') {
    statusLabel = `${labelB} Reconverging`;
    statusClass = 'bg-[#EB5757]/15 border-[#EB5757]/50 text-[#EB5757]';
  } else if (!isHealthyTied && (delta < 0 || dropsPrevented > 0)) {
    statusLabel = `${labelA} Leading`;
    statusClass = 'bg-[#4A9EFF]/15 border-[#4A9EFF]/50 text-[#4A9EFF]';
  } else if (!isHealthyTied) {
    statusLabel = 'Diverged';
    statusClass = 'bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#F59E0B]';
  }

  const deltaLabel = !reachable
    ? 'unreachable'
    : isHealthyTied
      ? '0 ms (tied)'
      : delta < 0
        ? `${delta} ms faster`
        : delta > 0
          ? `+${delta} ms`
          : '0 ms (tied)';

  const deltaColor = !reachable
    ? 'text-[#EB5757]'
    : isHealthyTied
      ? 'text-[#9A9A95]'
      : delta < 0
        ? 'text-[#3FB950]'
        : delta > 0
          ? 'text-[#EB5757]'
          : 'text-[#9A9A95]';

  const qPoints = buildPoints(qHistory);
  const dPoints = buildPoints(dHistory);

  return (
    <section
      aria-label="Head-to-head comparison bar"
      className="shrink-0 flex flex-wrap md:flex-nowrap items-center justify-between gap-3 bg-[#181817] border border-[#2E2E2C] rounded-[10px] px-4 py-2 specular-surface"
    >
      {/* Left: Algorithm Slot Selectors + Status Pill */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {onChangeSlots ? (
          <div className="flex items-center gap-1.5 font-mono text-[0.6875rem]">
            <select
              aria-label="Algorithm slot A"
              value={slotAId}
              onChange={(e) => onChangeSlots(e.target.value as RoutingAlgorithmId, slotBId)}
              className="rounded-[5px] bg-[#20201E] border border-[#4A9EFF]/40 text-[#4A9EFF] px-1.5 py-1 cursor-pointer"
            >
              {ALGORITHM_IDS.map((id) => (
                <option key={id} value={id}>
                  {ALGORITHM_META[id].shortLabel}
                </option>
              ))}
            </select>
            <span className="text-[#8E8E89]">vs</span>
            <select
              aria-label="Algorithm slot B"
              value={slotBId}
              onChange={(e) => onChangeSlots(slotAId, e.target.value as RoutingAlgorithmId)}
              className="rounded-[5px] bg-[#20201E] border border-[#EB5757]/40 text-[#EB5757] px-1.5 py-1 cursor-pointer"
            >
              {ALGORITHM_IDS.map((id) => (
                <option key={id} value={id}>
                  {ALGORITHM_META[id].shortLabel}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <InfoTooltip text="Live head-to-head performance summary comparing both active algorithms.">
            <span className="text-[0.78125rem] font-semibold text-[#F0F0EC] whitespace-nowrap cursor-help">
              {labelA} vs {labelB}
            </span>
          </InfoTooltip>
        )}
        {oracleLatencyMs !== undefined && oracleLatencyMs > 0 && (
          <span className="font-mono text-[0.625rem] text-[#8E8E89] whitespace-nowrap tabular-nums">
            oracle {oracleLatencyMs}ms
          </span>
        )}
        <InfoTooltip text="Current comparison verdict based on reachability, SPF state, latency, and drops.">
          <span
            className={`font-mono text-[0.6875rem] font-medium px-2 py-0.5 rounded-[4px] border whitespace-nowrap cursor-help ${statusClass}`}
          >
            {statusLabel}
          </span>
        </InfoTooltip>
      </div>

      {/* Center: Synchronized Overlaid Dual-Line Sparkline */}
      <InfoTooltip
        text="Overlaid 25-tick latency curves (blue = Q-learning, red = Dijkstra) on a shared 30–155 ms scale."
        className="flex-1 min-w-[140px] max-w-[360px] flex items-center gap-2"
      >
        <span className="font-mono text-[0.625rem] text-[#8E8E89] whitespace-nowrap hidden sm:inline">
          25t sync
        </span>
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          preserveAspectRatio="none"
          className="w-full h-[28px] overflow-visible"
          role="img"
          aria-label="Synchronized latency comparison sparkline"
        >
          <line
            x1={0}
            y1={CHART_H - 1}
            x2={CHART_W}
            y2={CHART_H - 1}
            stroke="#282825"
            strokeWidth={1}
          />
          <line
            x1={0}
            y1={CHART_H / 2}
            x2={CHART_W}
            y2={CHART_H / 2}
            stroke="#242422"
            strokeDasharray="2 3"
            strokeWidth={1}
          />
          {dHistory.length > 1 && (
            <polyline
              fill="none"
              stroke="#EB5757"
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={0.9}
              points={dPoints}
            />
          )}
          {qHistory.length > 1 && (
            <polyline
              fill="none"
              stroke="#4A9EFF"
              strokeWidth={1.8}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={qPoints}
            />
          )}
        </svg>
      </InfoTooltip>

      {/* Right: Latency Delta + Drops Prevented */}
      <div className="flex items-center gap-4 text-[0.75rem] whitespace-nowrap">
        <InfoTooltip text="Smoothed 1000ms latency difference between Q-learning and Dijkstra (negative means Q-learning is faster).">
          <div className="flex items-baseline gap-1.5 cursor-help">
            <span className="text-[#8E8E89]">Latency Delta</span>
            <span className={`font-mono font-semibold tabular-nums ${deltaColor}`}>
              {deltaLabel}
            </span>
          </div>
        </InfoTooltip>
        <InfoTooltip text="Packets saved by Q-learning's 1-hop failover compared to Dijkstra's drops.">
          <div className="flex items-baseline gap-1.5 cursor-help">
            <span className="text-[#8E8E89]">Drops Prevented</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                dropsPrevented > 0 ? 'text-[#3FB950]' : 'text-[#D4D4D0]'
              }`}
            >
              {dropsPrevented}
            </span>
          </div>
        </InfoTooltip>
      </div>
    </section>
  );
}

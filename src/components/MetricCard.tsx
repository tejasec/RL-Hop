import { useEffect, useId, useRef, useState } from 'react';
import { MAX_LATENCY_SCALE_MS } from '../sim/simulator';
import { SpfState } from '../sim/topology';
import { InfoTooltip } from './InfoTooltip';

interface MetricCardProps {
  title: string;
  roleVariant: 'q' | 'dijkstra';
  badgeLabel?: string;
  secondaryLabel: string;
  latencyMs: number;
  latencyStdMs: number;
  latencyHistory: number[];
  drops: number;
  spfState?: SpfState;
  spfRemainingMs?: number;
  accentColor: '#4A9EFF' | '#EB5757';
}

const SPARK_W = 220;
const SPARK_H = 28;
const MAX_TICKS = 25;
const MIN_SPARK_MS = 30;

export function MetricCard({
  title,
  roleVariant,
  badgeLabel,
  secondaryLabel,
  latencyMs,
  latencyStdMs,
  latencyHistory,
  drops,
  spfState = 'converged',
  spfRemainingMs = 0,
  accentColor,
}: MetricCardProps) {
  const gradId = useId();
  const fillPct = Math.max(4, Math.min(100, (latencyMs / MAX_LATENCY_SCALE_MS) * 100));

  const [routeFlashing, setRouteFlashing] = useState(false);
  const [dropsFlashing, setDropsFlashing] = useState(false);

  const prevRouteRef = useRef(secondaryLabel);
  const prevDropsRef = useRef(drops);

  useEffect(() => {
    const prev = prevRouteRef.current;
    prevRouteRef.current = secondaryLabel;
    if (
      prev !== secondaryLabel &&
      !secondaryLabel.startsWith('recomputing') &&
      !prev.startsWith('recomputing')
    ) {
      setRouteFlashing(true);
      const timer = window.setTimeout(() => setRouteFlashing(false), 400);
      return () => window.clearTimeout(timer);
    }
  }, [secondaryLabel]);

  useEffect(() => {
    const prev = prevDropsRef.current;
    prevDropsRef.current = drops;
    if (drops > prev) {
      setDropsFlashing(true);
      const timer = window.setTimeout(() => setDropsFlashing(false), 350);
      return () => window.clearTimeout(timer);
    }
  }, [drops]);

  const samples = latencyHistory.slice(-MAX_TICKS);
  const count = samples.length;
  const coords = samples.map((val, idx) => {
    const x =
      count <= 1
        ? SPARK_W
        : ((MAX_TICKS - count + idx) / (MAX_TICKS - 1)) * SPARK_W;
    const norm = Math.max(
      0,
      Math.min(1, (val - MIN_SPARK_MS) / (MAX_LATENCY_SCALE_MS - MIN_SPARK_MS))
    );
    const y = SPARK_H - 3 - norm * (SPARK_H - 6);
    return { x, y };
  });

  const linePoints = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const firstX = coords[0]?.x ?? 0;
  const lastPt = coords[coords.length - 1] ?? { x: SPARK_W, y: SPARK_H - 4 };
  const areaPoints =
    coords.length > 0
      ? `${firstX.toFixed(1)},${SPARK_H} ${linePoints} ${lastPt.x.toFixed(1)},${SPARK_H}`
      : '';

  const isReconverging = roleVariant === 'dijkstra' && spfState === 'reconverging';

  return (
    <section
      aria-label={`${title} metrics`}
      className={`flex flex-col justify-between min-h-[120px] bg-[#181817] border border-[#2E2E2C] border-t-2 ${
        roleVariant === 'q' ? 'border-t-[#4A9EFF]' : 'border-t-[#EB5757]'
      } rounded-[10px] px-4 py-[12px] specular-surface`}
    >
      {/* Row 1: Title + Role Badge + Monospace Route Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[0.84375rem] font-semibold text-[#F0F0EC] whitespace-nowrap">
            {title}
          </h2>
          {roleVariant === 'q' ? (
            <InfoTooltip text="Primary algorithm slot running on its own isolated FIFO network.">
              <span className="font-mono text-[0.625rem] font-semibold tracking-wider px-1.5 py-0.5 rounded-[4px] border bg-[#4A9EFF]/12 border-[#4A9EFF]/40 text-[#4A9EFF] whitespace-nowrap cursor-help">
                {badgeLabel ?? 'ADAPTIVE RL'}
              </span>
            </InfoTooltip>
          ) : isReconverging ? (
            <InfoTooltip text="Algorithm is waiting out its reconvergence timer before switching paths.">
              <span className="font-mono text-[0.625rem] font-semibold tracking-wider px-1.5 py-0.5 rounded-[4px] border bg-[#EB5757]/25 border-[#EB5757]/65 text-[#EB5757] animate-pulse whitespace-nowrap cursor-help">
                SPF RECONVERGING ({(spfRemainingMs / 1000).toFixed(1)}s)
              </span>
            </InfoTooltip>
          ) : (
            <InfoTooltip text="Comparison algorithm slot running on its own isolated FIFO network.">
              <span className="font-mono text-[0.625rem] font-semibold tracking-wider px-1.5 py-0.5 rounded-[4px] border bg-[#EB5757]/12 border-[#EB5757]/40 text-[#EB5757] whitespace-nowrap cursor-help">
                {badgeLabel ?? 'STATIC BASELINE'}
              </span>
            </InfoTooltip>
          )}
        </div>

        <InfoTooltip text={`Active forwarding path or SPF status for ${title}.`}>
          <span
            className={`font-mono text-[0.6875rem] font-normal px-2 py-0.5 rounded-[4px] border truncate max-w-full text-right transition-colors duration-[400ms] ease-out cursor-help ${
              routeFlashing
                ? 'bg-[#4A9EFF]/25 border-[#4A9EFF]/60 text-[#F0F0EC]'
                : 'bg-[#20201E]/80 border-[#2E2E2C] text-[#9A9A95]'
            }`}
          >
            {secondaryLabel}
          </span>
        </InfoTooltip>
      </div>

      {/* Row 2: Monospace Latency Integer + Rolling Std-Dev + Drops */}
      <div className="flex items-baseline justify-between gap-2 mt-[8px]">
        <InfoTooltip text="Smoothed 1000ms end-to-end path latency from S to T (link delays plus queue penalties).">
          <div className="flex items-baseline gap-[6px] cursor-help">
            <span className="font-mono text-[1.75rem] font-normal tabular-nums leading-[1.1] text-[#F0F0EC]">
              {latencyMs}
            </span>
            <span className="text-[0.75rem] font-normal text-[#8E8E89] whitespace-nowrap">
              ms latency
            </span>
          </div>
        </InfoTooltip>
        <div className="flex items-baseline gap-3 text-[0.71875rem] font-normal tabular-nums whitespace-nowrap">
          <InfoTooltip text="Rolling 25-tick standard deviation (σ) of latency; lower means steadier packet pacing.">
            <span className="font-mono text-[#8E8E89] cursor-help">
              σ {latencyStdMs.toFixed(1)}ms
            </span>
          </InfoTooltip>
          <InfoTooltip text="Cumulative packets dropped due to broken links, TTL expiry, or buffer overflow.">
            <span className="cursor-help">
              <span className="text-[#8E8E89]">drops </span>
              <span
                className={`font-mono font-medium transition-colors duration-200 ${
                  dropsFlashing ? 'text-[#EB5757]' : 'text-[#D4D4D0]'
                }`}
              >
                {drops}
              </span>
            </span>
          </InfoTooltip>
        </div>
      </div>

      {/* Row 3: 28px SVG Sparkline (25 ticks, synchronized Y-axis) + 4px Progress Bar */}
      <div className="mt-[8px] flex flex-col gap-[6px]">
        <InfoTooltip
          text={`Last 25 ticks of ${title} latency scaled 30–155 ms for direct visual comparison.`}
          className="w-full flex"
        >
          <svg
            viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
            preserveAspectRatio="none"
            className="w-full h-[28px] overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0.22" />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
              </linearGradient>
            </defs>
            <line
              x1={0}
              y1={SPARK_H - 1}
              x2={SPARK_W}
              y2={SPARK_H - 1}
              stroke="#262624"
              strokeWidth={1}
            />
            {coords.length > 1 && (
              <>
                <polygon points={areaPoints} fill={`url(#${gradId})`} />
                <polyline
                  fill="none"
                  stroke={accentColor}
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={linePoints}
                />
              </>
            )}
            {coords.length > 0 && (
              <circle cx={lastPt.x} cy={lastPt.y} r={2} fill={accentColor} />
            )}
          </svg>
        </InfoTooltip>

        <div className="w-full h-[4px] bg-[#2B2B29] rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-[width] duration-200 ease-out"
            style={{
              width: `${fillPct.toFixed(1)}%`,
              backgroundColor: accentColor,
            }}
          />
        </div>
      </div>
    </section>
  );
}

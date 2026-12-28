import { LearningCurvePoint, PolicyDiffSummary, TrainingTelemetry } from '../sim/qAgent';
import { formatPath } from '../sim/topology';

interface LearningCurvesPanelProps {
  telemetry: TrainingTelemetry;
  policyDiff: PolicyDiffSummary | null;
}

const W = 236;
const H = 56;

function buildPolyline(
  points: LearningCurvePoint[],
  accessor: (p: LearningCurvePoint) => number
): { path: string; min: number; max: number } {
  if (points.length === 0) return { path: '', min: 0, max: 0 };
  const vals = points.map(accessor);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(0.001, max - min);
  const path = vals
    .map((v, i) => {
      const x = points.length <= 1 ? W / 2 : (i / (points.length - 1)) * W;
      const y = H - 6 - ((v - min) / span) * (H - 12);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return { path, min, max };
}

function MiniCurve({
  title,
  color,
  unit,
  points,
  accessor,
}: {
  title: string;
  color: string;
  unit: string;
  points: LearningCurvePoint[];
  accessor: (p: LearningCurvePoint) => number;
}) {
  const { path, min, max } = buildPolyline(points, accessor);
  const latest = points.length > 0 ? accessor(points[points.length - 1]) : 0;

  return (
    <div className="rounded-[6px] bg-[#181817] border border-[#2C2C29] p-2 flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-[0.65625rem]">
        <span className="text-[#9A9A95]">{title}</span>
        <span className="font-mono font-medium tabular-nums" style={{ color }}>
          {latest.toFixed(unit === '%' ? 0 : 2)}
          {unit}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[52px] overflow-visible" aria-label={title}>
        <line x1={0} y1={H - 1} x2={W} y2={H - 1} stroke="#262624" strokeWidth={1} />
        {path && (
          <polyline
            fill="none"
            stroke={color}
            strokeWidth={1.6}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={path}
          />
        )}
      </svg>
      <div className="flex justify-between font-mono text-[0.59375rem] text-[#787872] tabular-nums">
        <span>min {min.toFixed(1)}</span>
        <span>max {max.toFixed(1)}</span>
      </div>
    </div>
  );
}

export function LearningCurvesPanel({ telemetry, policyDiff }: LearningCurvesPanelProps) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
          4. Training Diagnostics &amp; Coverage
        </h3>
        <span className="font-mono text-[0.65625rem] text-[#8E8E89] tabular-nums">
          visited {telemetry.visitedStates}/{telemetry.totalStates} ({telemetry.coveragePct}%) ·{' '}
          {telemetry.durationMs.toFixed(1)} ms
        </span>
      </div>

      {telemetry.points.length === 0 ? (
        <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 font-mono text-[0.6875rem] text-[#8E8E89]">
          No training episodes run yet (0 eps — policy reflects prior/uninitialized Q-values).
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <MiniCurve
            title="Avg Episode Return"
            color="#4A9EFF"
            unit=""
            points={telemetry.points}
            accessor={(p) => p.avgReturn}
          />
          <MiniCurve
            title="Delivery Rate"
            color="#3FB950"
            unit="%"
            points={telemetry.points}
            accessor={(p) => p.deliveryRate}
          />
          <MiniCurve
            title="Avg TD Error |δ|"
            color="#F59E0B"
            unit=""
            points={telemetry.points}
            accessor={(p) => p.avgTdError}
          />
          <MiniCurve
            title="Exploration ε"
            color="#C8C8C3"
            unit=""
            points={telemetry.points}
            accessor={(p) => p.epsilon}
          />
        </div>
      )}

      {policyDiff && (
        <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-2.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[0.6875rem]">
            <span className="font-semibold text-[#C8C8C3]">Before vs. After Policy Diff</span>
            <span className="font-mono text-[#8E8E89]">
              {policyDiff.changedCount}/{policyDiff.scenarios.length} routes changed
            </span>
          </div>
          <div className="flex flex-col gap-1 font-mono text-[0.625rem]">
            {policyDiff.scenarios.map((s) => (
              <div
                key={s.label}
                className={`flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded-[4px] ${
                  s.changed
                    ? 'bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#F0F0EC]'
                    : 'bg-[#181817] text-[#8E8E89]'
                }`}
              >
                <span className="font-medium">{s.label}</span>
                <span>
                  {formatPath(s.beforeRoute)} → {formatPath(s.afterRoute)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

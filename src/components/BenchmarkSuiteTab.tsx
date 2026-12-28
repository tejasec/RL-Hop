import { useState } from 'react';
import { ALGORITHM_META } from '../sim/algorithms';
import {
  BenchmarkSuiteReport,
  downloadBenchmarkJson,
} from '../sim/benchmarks';
import { SimulationSnapshot } from '../sim/simulator';
import { runBenchmarkInWorker } from '../sim/workerClient';

interface BenchmarkSuiteTabProps {
  snapshot: SimulationSnapshot;
}

export function BenchmarkSuiteTab({ snapshot }: BenchmarkSuiteTabProps) {
  const [seeds, setSeeds] = useState<number>(5);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<BenchmarkSuiteReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRun = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const { report: next } = await runBenchmarkInWorker({
        algoA: snapshot.slotAId,
        algoB: snapshot.slotBId,
        weights: snapshot.rewardWeights,
        hyperparams: snapshot.hyperparams,
        ablations: snapshot.ablations,
        seeds,
        spfMs: snapshot.spfMs,
        flapIntervalTicks: snapshot.flapIntervalTicks,
      });
      setReport(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Benchmark failed');
    } finally {
      setRunning(false);
    }
  };

  const labelA = ALGORITHM_META[snapshot.slotAId].shortLabel;
  const labelB = ALGORITHM_META[snapshot.slotBId].shortLabel;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="text-[0.75rem] font-semibold text-[#F0F0EC]">
            Multi-Seed Suite: {labelA} vs {labelB}
          </span>
          <span className="font-mono text-[0.65625rem] text-[#8E8E89]">
            5 scripted scenarios (incl. held-out dual failure) · runs off main thread
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 font-mono text-[0.6875rem] text-[#C8C8C3]">
            seeds
            <select
              aria-label="Benchmark seed count"
              value={seeds}
              onChange={(e) => setSeeds(Number(e.target.value))}
              className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-1.5 py-1 text-[#F0F0EC]"
            >
              <option value={3}>3</option>
              <option value={5}>5</option>
              <option value={10}>10</option>
            </select>
          </label>

          <button
            type="button"
            disabled={running}
            onClick={handleRun}
            className="specular-surface bg-[#E8E6E1] hover:bg-[#D8D6D0] disabled:opacity-50 text-[#1A1A18] text-[0.71875rem] font-medium px-3 py-1.5 rounded-[6px] cursor-pointer"
          >
            {running ? 'Running…' : 'Run Suite'}
          </button>

          {report && (
            <button
              type="button"
              onClick={() => downloadBenchmarkJson(report)}
              className="font-mono text-[0.6875rem] px-2.5 py-1.5 rounded-[6px] border border-[#3C3C39] text-[#C8C8C3] hover:bg-[#2A2A28] cursor-pointer"
            >
              Export JSON
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-[6px] bg-[#EB5757]/12 border border-[#EB5757]/40 p-2.5 font-mono text-[0.6875rem] text-[#EB5757]">
          {errorMsg}
        </div>
      )}

      {!report ? (
        <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-4 text-[0.71875rem] leading-[1.55] text-[#9A9A95]">
          Click <strong className="text-[#F0F0EC]">Run Suite</strong> to evaluate both active
          algorithms across nominal, 3× burst, D–T failover, D–T flapping, and a held-out
          dual-link cascade (<span className="font-mono">D–T + B–E</span>) with mean ± 95% CI,
          tail latency (<span className="font-mono">p50/p95/p99</span>), PDR, jitter, TTR,
          route flaps, regret vs. oracle, and unseen-state %.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <p className="font-mono text-[0.65625rem] text-[#3FB950]">
            ✓ Completed {report.seeds} seeds × {report.scenarios.length} scenarios in{' '}
            {report.durationMs.toFixed(0)} ms (base seed {report.baseSeed})
          </p>

          {report.scenarios.map(({ scenario, algoA, algoB }) => (
            <section
              key={scenario.id}
              className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-2.5 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-[0.75rem] font-semibold text-[#F0F0EC]">
                    {scenario.label}
                  </h4>
                  {scenario.heldOut && (
                    <span className="font-mono text-[0.59375rem] px-1.5 py-0.5 rounded-[3px] bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B]">
                      HELD-OUT
                    </span>
                  )}
                </div>
                <span className="font-mono text-[0.625rem] text-[#8E8E89]">
                  {scenario.ticks} ticks
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[0.625rem] tabular-nums">
                  <thead>
                    <tr className="border-b border-[#2E2E2C] text-[#8E8E89]">
                      <th className="py-1 pr-2">Metric</th>
                      <th className="py-1 px-2 text-[#4A9EFF]">
                        {ALGORITHM_META[report.algoA].shortLabel}
                      </th>
                      <th className="py-1 pl-2 text-[#EB5757]">
                        {ALGORITHM_META[report.algoB].shortLabel}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#262624] text-[#C8C8C3]">
                    <tr>
                      <td className="py-1 pr-2 text-[#9A9A95]">Avg ms ± 95% CI</td>
                      <td className="py-1 px-2">
                        {algoA.avgLatencyMs.mean.toFixed(1)} ± {algoA.avgLatencyMs.ci95.toFixed(1)}
                      </td>
                      <td className="py-1 pl-2">
                        {algoB.avgLatencyMs.mean.toFixed(1)} ± {algoB.avgLatencyMs.ci95.toFixed(1)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1 pr-2 text-[#9A9A95]">p50 / p95 / p99 ms</td>
                      <td className="py-1 px-2">
                        {algoA.p50Ms.mean.toFixed(0)} / {algoA.p95Ms.mean.toFixed(0)} /{' '}
                        {algoA.p99Ms.mean.toFixed(0)}
                      </td>
                      <td className="py-1 pl-2">
                        {algoB.p50Ms.mean.toFixed(0)} / {algoB.p95Ms.mean.toFixed(0)} /{' '}
                        {algoB.p99Ms.mean.toFixed(0)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1 pr-2 text-[#9A9A95]">PDR % · Goodput</td>
                      <td className="py-1 px-2">
                        {algoA.pdrPct.mean.toFixed(1)}% · {algoA.goodputPerTick.mean.toFixed(2)}/t
                      </td>
                      <td className="py-1 pl-2">
                        {algoB.pdrPct.mean.toFixed(1)}% · {algoB.goodputPerTick.mean.toFixed(2)}/t
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1 pr-2 text-[#9A9A95]">Jitter · TTR · Flaps</td>
                      <td className="py-1 px-2">
                        {algoA.jitterMs.mean.toFixed(1)}ms · {algoA.ttrMs.mean.toFixed(0)}ms ·{' '}
                        {algoA.flapCount.mean.toFixed(1)}
                      </td>
                      <td className="py-1 pl-2">
                        {algoB.jitterMs.mean.toFixed(1)}ms · {algoB.ttrMs.mean.toFixed(0)}ms ·{' '}
                        {algoB.flapCount.mean.toFixed(1)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1 pr-2 text-[#9A9A95]">Regret vs Oracle · Unseen</td>
                      <td className="py-1 px-2">
                        +{algoA.regretVsOracleMs.mean.toFixed(1)}ms ·{' '}
                        {algoA.unseenStatePct.mean.toFixed(0)}%
                      </td>
                      <td className="py-1 pl-2">
                        +{algoB.regretVsOracleMs.mean.toFixed(1)}ms ·{' '}
                        {algoB.unseenStatePct.mean.toFixed(0)}%
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

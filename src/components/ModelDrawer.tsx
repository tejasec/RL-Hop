import { useEffect, useState } from 'react';
import {
  AgentAblations,
  AgentHyperparams,
  DEFAULT_REWARD_WEIGHTS,
  PolicyDiffSummary,
  REWARD_PRESETS,
  RewardWeights,
} from '../sim/qAgent';
import { DqnWeights } from '../sim/dqnAgent';
import { SimulationSnapshot } from '../sim/simulator';
import { TopologyGraph, TopologyPresetId } from '../sim/topologyPresets';
import { BenchmarkSuiteTab } from './BenchmarkSuiteTab';
import { LearningCurvesPanel } from './LearningCurvesPanel';
import { PacketTraceTab } from './PacketTraceTab';
import { RealWorldTab } from './RealWorldTab';
import { TopologyLabTab } from './TopologyLabTab';

export interface TrainResult {
  episodes: number;
  durationMs: number;
  qStates: number;
  viaWorker?: boolean;
}

type DrawerTab = 'model' | 'trace' | 'benchmarks' | 'topology' | 'realworld';

interface ModelDrawerProps {
  open: boolean;
  snapshot: SimulationSnapshot;
  onClose: () => void;
  lastTrainResult: TrainResult | null;
  policyDiff?: PolicyDiffSummary | null;
  isTraining?: boolean;
  onRetrain: (
    weights: RewardWeights,
    episodes?: number,
    hyperparams?: AgentHyperparams,
    ablations?: AgentAblations
  ) => void;
  onUpdateTiming?: (opts: { spfMs?: number; flapIntervalTicks?: number }) => void;
  onSelectPreset?: (presetId: Exclude<TopologyPresetId, 'custom'>) => void;
  onApplyCustomTopology?: (graph: TopologyGraph) => void;
  onSetBrownoutLoss?: (rate: number) => void;
  onImportDqnWeights?: (weights: DqnWeights) => void;
}

export function ModelDrawer({
  open,
  snapshot,
  onClose,
  lastTrainResult,
  policyDiff = null,
  isTraining = false,
  onRetrain,
  onUpdateTiming,
  onSelectPreset,
  onApplyCustomTopology,
  onSetBrownoutLoss,
  onImportDqnWeights,
}: ModelDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('model');
  const [weights, setWeights] = useState<RewardWeights>(() => ({
    ...snapshot.rewardWeights,
  }));
  const [hyperparams, setHyperparams] = useState<AgentHyperparams>(() => ({
    ...snapshot.hyperparams,
  }));
  const [ablations, setAblations] = useState<AgentAblations>(() => ({
    ...snapshot.ablations,
  }));

  const weightsDirty =
    weights.deliver !== snapshot.rewardWeights.deliver ||
    weights.latency !== snapshot.rewardWeights.latency ||
    weights.drop !== snapshot.rewardWeights.drop ||
    weights.queue !== snapshot.rewardWeights.queue;

  const configDirty =
    weightsDirty ||
    hyperparams.alpha !== snapshot.hyperparams.alpha ||
    hyperparams.gamma !== snapshot.hyperparams.gamma ||
    hyperparams.epsilonStart !== snapshot.hyperparams.epsilonStart ||
    hyperparams.epsilonEnd !== snapshot.hyperparams.epsilonEnd ||
    hyperparams.episodes !== snapshot.hyperparams.episodes ||
    hyperparams.seed !== snapshot.hyperparams.seed ||
    ablations.useQueueObs !== snapshot.ablations.useQueueObs ||
    ablations.useRttObs !== snapshot.ablations.useRttObs ||
    ablations.usePriorShaping !== snapshot.ablations.usePriorShaping ||
    ablations.useLoopGuard !== snapshot.ablations.useLoopGuard;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const updateWeight = (key: keyof RewardWeights, raw: string) => {
    const val = Math.max(0, Number(raw) || 0);
    setWeights((prev) => ({ ...prev, [key]: val }));
  };

  const updateHp = (key: keyof AgentHyperparams, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    setHyperparams((prev) => ({ ...prev, [key]: val }));
  };

  const handleRetrainClick = () => {
    onRetrain(weights, hyperparams.episodes, hyperparams, ablations);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="RL Hop Model Deep-Dive Drawer"
      onClick={onClose}
    >
      <aside
        style={{ width: 'min(640px, 100vw)' }}
        className="h-full bg-[#181817] border-l border-[#2E2E2C] flex flex-col text-[#F0F0EC] specular-surface"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Drawer Header + 4 Segmented Tabs */}
        <div className="sticky top-0 z-10 shrink-0 bg-[#181817] border-b border-[#2E2E2C] px-5 pt-4 pb-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[0.9375rem] font-semibold text-[#F0F0EC]">
                RL Hop deep dive
              </h2>
              <p className="font-mono text-[0.6875rem] text-[#8E8E89] mt-0.5">
                client-side isolated FIFO engine · seed {snapshot.seed} · {snapshot.episodes} eps
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-[6px] border border-[#3C3C39] text-[0.75rem] text-[#B4B4AF] hover:bg-[#2A2A28] cursor-pointer"
            >
              Close
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Model drawer sections"
            className="grid grid-cols-5 rounded-[7px] border border-[#2E2E2C] bg-[#20201E] p-0.5 gap-0.5"
          >
            {(
              [
                { id: 'model', label: 'Model' },
                { id: 'trace', label: 'Trace' },
                { id: 'benchmarks', label: 'Benchmarks' },
                { id: 'topology', label: 'Topology' },
                { id: 'realworld', label: 'Systems' },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`font-sans text-[0.6875rem] py-1.5 px-1.5 rounded-[5px] transition-colors cursor-pointer whitespace-nowrap truncate ${
                    selected
                      ? 'bg-[#2E2E2B] text-[#F0F0EC] font-semibold shadow-sm'
                      : 'text-[#8E8E89] hover:text-[#E8E6E1]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col gap-5">
          {activeTab === 'model' && (
            <>
              {/* 1. Local State Space & Fairness */}
              <section className="flex flex-col gap-2">
                <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                  1. Local State Space &amp; Fairness
                </h3>
                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 text-[0.75rem] leading-[1.5] text-[#C8C8C3] flex flex-col gap-2">
                  <p>
                    Each algorithm runs in its own isolated FIFO network receiving identical
                    seeded traffic — never sharing router buffers.
                  </p>
                  <code className="font-mono text-[0.6875rem] leading-[1.55] text-[#4A9EFF] block">
                    r = +w_deliver·1[ok] − w_latency·(lat/max) − w_drop·1[drop] − w_queue·(q/cap)
                  </code>
                </div>
              </section>

              {/* 2. Reward Sliders + Reward-Hacking Presets */}
              <section className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                    2. Reward Weights &amp; Presets
                  </h3>
                  <button
                    type="button"
                    onClick={() => setWeights(DEFAULT_REWARD_WEIGHTS)}
                    className="text-[0.6875rem] text-[#8E8E89] hover:text-[#F0F0EC] underline cursor-pointer"
                  >
                    Reset defaults
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {REWARD_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.description}
                      onClick={() => setWeights({ ...preset.weights })}
                      className="font-mono text-[0.625rem] px-2 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] text-[#C8C8C3] hover:border-[#4A9EFF] hover:text-[#F0F0EC] cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2.5">
                  {(
                    [
                      { key: 'deliver', label: 'w_deliver (delivery bonus)', min: 0, max: 30, step: 0.5 },
                      { key: 'latency', label: 'w_latency (delay penalty)', min: 0, max: 20, step: 0.5 },
                      { key: 'drop', label: 'w_drop (packet loss penalty)', min: 0, max: 100, step: 1 },
                      { key: 'queue', label: 'w_queue (buffer pressure)', min: 0, max: 10, step: 0.1 },
                    ] as const
                  ).map((item) => (
                    <label key={item.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-[0.71875rem]">
                        <span className="text-[#C8C8C3]">{item.label}</span>
                        <span className="font-mono font-medium text-[#F0F0EC] tabular-nums">
                          {weights[item.key].toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={item.min}
                        max={item.max}
                        step={item.step}
                        value={weights[item.key]}
                        onChange={(e) => updateWeight(item.key, e.target.value)}
                        className="w-full accent-[#4A9EFF] cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </section>

              {/* 3. Hyperparameters, Timing & Ablations */}
              <section className="flex flex-col gap-2.5">
                <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                  3. Hyperparameters, Protocol Timers &amp; Ablations
                </h3>

                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[0.6875rem]">
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">α (learning rate)</span>
                      <input
                        type="number"
                        min={0.01}
                        max={1}
                        step={0.05}
                        value={hyperparams.alpha}
                        onChange={(e) => updateHp('alpha', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">γ (discount)</span>
                      <input
                        type="number"
                        min={0}
                        max={0.99}
                        step={0.05}
                        value={hyperparams.gamma}
                        onChange={(e) => updateHp('gamma', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">episodes</span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        step={100}
                        value={hyperparams.episodes}
                        onChange={(e) => updateHp('episodes', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">ε start</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={hyperparams.epsilonStart}
                        onChange={(e) => updateHp('epsilonStart', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">ε end</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step={0.01}
                        value={hyperparams.epsilonEnd}
                        onChange={(e) => updateHp('epsilonEnd', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[#9A9A95] font-mono">seed</span>
                      <input
                        type="number"
                        min={0}
                        max={999999}
                        step={1}
                        value={hyperparams.seed}
                        onChange={(e) => updateHp('seed', e.target.value)}
                        className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                      />
                    </label>
                  </div>

                  {onUpdateTiming && (
                    <div className="grid grid-cols-2 gap-2 border-t border-[#2E2E2C] pt-2.5 text-[0.6875rem]">
                      <label className="flex flex-col gap-1">
                        <span className="text-[#9A9A95] font-mono">SPF Hold-Down (ms)</span>
                        <input
                          type="number"
                          min={250}
                          max={12000}
                          step={250}
                          value={snapshot.spfMs}
                          onChange={(e) =>
                            onUpdateTiming({ spfMs: Number(e.target.value) || 4000 })
                          }
                          className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[#9A9A95] font-mono">Flap Interval (ticks)</span>
                        <input
                          type="number"
                          min={2}
                          max={24}
                          step={1}
                          value={snapshot.flapIntervalTicks}
                          onChange={(e) =>
                            onUpdateTiming({
                              flapIntervalTicks: Number(e.target.value) || 6,
                            })
                          }
                          className="rounded-[5px] bg-[#181817] border border-[#3C3C39] px-2 py-1 font-mono text-[#F0F0EC]"
                        />
                      </label>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5 border-t border-[#2E2E2C] pt-2.5 text-[0.6875rem]">
                    {(
                      [
                        { key: 'useQueueObs', label: 'Queue observations' },
                        { key: 'useRttObs', label: 'RTT observations' },
                        { key: 'usePriorShaping', label: 'Prior shaping' },
                        { key: 'useLoopGuard', label: 'Loop guard' },
                      ] as const
                    ).map((ab) => (
                      <label
                        key={ab.key}
                        className="flex items-center justify-between gap-2 text-[#C8C8C3] cursor-pointer"
                      >
                        <span>{ab.label}</span>
                        <input
                          type="checkbox"
                          checked={ablations[ab.key]}
                          onChange={(e) =>
                            setAblations((prev) => ({
                              ...prev,
                              [ab.key]: e.target.checked,
                            }))
                          }
                          className="accent-[#4A9EFF] cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>

                  {configDirty && (
                    <p
                      role="status"
                      className="font-mono text-[0.6875rem] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/35 rounded-[5px] px-2.5 py-1.5"
                    >
                      {weightsDirty
                        ? 'Weights changed — click Re-train to update the active Q-table.'
                        : 'Training config changed — click Re-train to apply.'}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={isTraining}
                    onClick={handleRetrainClick}
                    className="specular-surface bg-[#E8E6E1] hover:bg-[#D8D6D0] disabled:opacity-50 active:scale-[0.98] text-[#1A1A18] text-[0.78125rem] font-medium py-2 px-3 rounded-[6px] transition-all cursor-pointer"
                  >
                    {isTraining
                      ? 'Training in Worker…'
                      : `Re-train (${hyperparams.episodes} eps)`}
                  </button>

                  {lastTrainResult && (
                    <p className="font-mono text-[0.6875rem] text-[#3FB950]">
                      ✓ Swapped Q-table ({lastTrainResult.episodes} eps in{' '}
                      {lastTrainResult.durationMs.toFixed(1)} ms, {lastTrainResult.qStates}{' '}
                      states{lastTrainResult.viaWorker ? ' · Web Worker' : ''})
                    </p>
                  )}
                </div>
              </section>

              {/* 4. Learning Curves & Policy Diff */}
              <LearningCurvesPanel
                telemetry={snapshot.trainingTelemetry}
                policyDiff={policyDiff}
              />
            </>
          )}

          {activeTab === 'trace' && <PacketTraceTab snapshot={snapshot} />}
          {activeTab === 'benchmarks' && <BenchmarkSuiteTab snapshot={snapshot} />}
          {activeTab === 'topology' && (
            <TopologyLabTab
              snapshot={snapshot}
              onSelectPreset={onSelectPreset}
              onApplyCustomTopology={onApplyCustomTopology}
              onSetBrownoutLoss={onSetBrownoutLoss}
              onImportDqnWeights={onImportDqnWeights}
            />
          )}
          {activeTab === 'realworld' && <RealWorldTab />}
        </div>
      </aside>
    </div>
  );
}

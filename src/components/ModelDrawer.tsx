import { useEffect, useState } from 'react';
import { DEFAULT_REWARD_WEIGHTS, RewardWeights } from '../sim/qAgent';
import { SimulationSnapshot } from '../sim/simulator';
import { PacketTraceTab } from './PacketTraceTab';
import { RealWorldTab } from './RealWorldTab';

export interface TrainResult {
  episodes: number;
  durationMs: number;
  qStates: number;
}

type DrawerTab = 'model' | 'trace' | 'realworld';

interface ModelDrawerProps {
  open: boolean;
  snapshot: SimulationSnapshot;
  onClose: () => void;
  lastTrainResult: TrainResult | null;
  onRetrain: (weights: RewardWeights, episodes?: number) => void;
}

export function ModelDrawer({
  open,
  snapshot,
  onClose,
  lastTrainResult,
  onRetrain,
}: ModelDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('model');
  const [weights, setWeights] = useState<RewardWeights>(DEFAULT_REWARD_WEIGHTS);
  const [trainedWeights, setTrainedWeights] = useState<RewardWeights>(
    DEFAULT_REWARD_WEIGHTS
  );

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

  const handleRetrainClick = () => {
    setTrainedWeights(weights);
    onRetrain(weights, 1500);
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
        style={{ width: 'min(620px, 100vw)' }}
        className="h-full bg-[#181817] border-l border-[#2E2E2C] flex flex-col text-[#F0F0EC] specular-surface"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Drawer Header + 3 Segmented Tabs */}
        <div className="sticky top-0 z-10 shrink-0 bg-[#181817] border-b border-[#2E2E2C] px-5 pt-4 pb-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[0.9375rem] font-semibold text-[#F0F0EC]">
                RL Hop deep dive
              </h2>
              <p className="font-mono text-[0.6875rem] text-[#8E8E89] mt-0.5">
                engine: client-side typescript (isolated per tab)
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
            className="grid grid-cols-3 rounded-[7px] border border-[#2E2E2C] bg-[#20201E] p-0.5 gap-0.5"
          >
            {(
              [
                { id: 'model', label: 'Model & Rewards' },
                { id: 'trace', label: 'Packet Trace' },
                { id: 'realworld', label: 'Real-World Systems' },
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
                  className={`font-sans text-[0.71875rem] py-1.5 px-2 rounded-[5px] transition-colors cursor-pointer whitespace-nowrap truncate ${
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
              {/* 1. Local State Space & Fairness Note */}
              <section className="flex flex-col gap-2">
                <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                  1. Local State Space &amp; Fairness
                </h3>
                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 text-[0.75rem] leading-[1.5] text-[#C8C8C3] flex flex-col gap-2">
                  <p>
                    Each router observes only its local neighborhood — never the global
                    topology:
                  </p>
                  <ul className="font-mono text-[0.6875rem] space-y-1 text-[#AEAEA9]">
                    <li>
                      • <span className="text-[#F0F0EC]">4 queue buckets</span> (cap 12):{' '}
                      <span className="text-[#8E8E89]">
                        empty (0), low (1–3), med (4–7), high (8+)
                      </span>
                    </li>
                    <li>
                      • <span className="text-[#F0F0EC]">neighbor link state</span>: up (1) /
                      down (0)
                    </li>
                    <li>
                      • <span className="text-[#F0F0EC]">neighbor RTT bucket</span>: fast / ok
                      / slow
                    </li>
                  </ul>
                  <p className="text-[0.71875rem] text-[#9A9A95] border-t border-[#2E2E2C] pt-2">
                    <strong className="text-[#EB5757] font-medium">
                      Baseline Fairness:
                    </strong>{' '}
                    Dijkstra models a realistic <span className="font-mono">4.0s</span>{' '}
                    OSPF/SPF reconvergence delay on broken links rather than instant global
                    teleportation.
                  </p>
                </div>
              </section>

              {/* 2. Reward Equation */}
              <section className="flex flex-col gap-2">
                <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                  2. Per-Packet Reward Equation
                </h3>
                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2">
                  <code className="font-mono text-[0.71875rem] leading-[1.6] text-[#4A9EFF] block">
                    r = +w_deliver·1[ok] − w_latency·(lat/max) − w_drop·1[drop] −
                    w_queue·(q/cap)
                  </code>
                  <p className="text-[0.71875rem] leading-[1.45] text-[#AEAEA9]">
                    Maintaining{' '}
                    <span className="font-mono text-[#F0F0EC]">
                      w_drop &gt;&gt; w_latency &gt; w_queue
                    </span>{' '}
                    forces the priority: deliver packets first, avoid catastrophic drops at
                    all costs, then minimize latency and buffer occupancy.
                  </p>
                </div>
              </section>

              {/* 3. Live Reward Sliders + Fast In-Browser Re-train */}
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
                    3. Live Reward Sliders
                  </h3>
                  <button
                    type="button"
                    onClick={() => setWeights(DEFAULT_REWARD_WEIGHTS)}
                    className="text-[0.6875rem] text-[#8E8E89] hover:text-[#F0F0EC] underline cursor-pointer"
                  >
                    Reset defaults
                  </button>
                </div>

                <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-3">
                  {(
                    [
                      {
                        key: 'deliver',
                        label: 'w_deliver (delivery bonus)',
                        min: 0,
                        max: 30,
                        step: 0.5,
                      },
                      {
                        key: 'latency',
                        label: 'w_latency (delay penalty)',
                        min: 0,
                        max: 20,
                        step: 0.5,
                      },
                      {
                        key: 'drop',
                        label: 'w_drop (packet loss penalty)',
                        min: 0,
                        max: 100,
                        step: 1,
                      },
                      {
                        key: 'queue',
                        label: 'w_queue (buffer pressure)',
                        min: 0,
                        max: 10,
                        step: 0.1,
                      },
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

                  <button
                    type="button"
                    onClick={handleRetrainClick}
                    className="mt-1 specular-surface bg-[#E8E6E1] hover:bg-[#D8D6D0] active:scale-[0.98] text-[#1A1A18] text-[0.78125rem] font-medium py-2 px-3 rounded-[6px] transition-all cursor-pointer"
                  >
                    Re-train (1500 eps)
                  </button>

                  {lastTrainResult && (
                    <p className="font-mono text-[0.6875rem] text-[#3FB950]">
                      ✓ Swapped Q-table ({lastTrainResult.episodes} eps in{' '}
                      {lastTrainResult.durationMs.toFixed(1)} ms, {lastTrainResult.qStates}{' '}
                      states)
                    </p>
                  )}
                </div>
              </section>
            </>
          )}

          {activeTab === 'trace' && (
            <PacketTraceTab snapshot={snapshot} activeWeights={trainedWeights} />
          )}

          {activeTab === 'realworld' && <RealWorldTab />}
        </div>
      </aside>
    </div>
  );
}

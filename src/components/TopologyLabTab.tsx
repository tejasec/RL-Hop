import { useState } from 'react';
import { DqnWeights, parseDqnWeightsJson } from '../sim/dqnAgent';
import { SimulationSnapshot } from '../sim/simulator';
import {
  TOPOLOGY_PRESETS,
  TopologyGraph,
  TopologyPresetId,
  validateCustomGraph,
} from '../sim/topologyPresets';

interface TopologyLabTabProps {
  snapshot: SimulationSnapshot;
  onSelectPreset?: (presetId: Exclude<TopologyPresetId, 'custom'>) => void;
  onApplyCustomTopology?: (graph: TopologyGraph) => void;
  onSetBrownoutLoss?: (rate: number) => void;
  onImportDqnWeights?: (weights: DqnWeights) => void;
}

export function TopologyLabTab({
  snapshot,
  onSelectPreset,
  onApplyCustomTopology,
  onSetBrownoutLoss,
  onImportDqnWeights,
}: TopologyLabTabProps) {
  const [graphJson, setGraphJson] = useState<string>(() =>
    JSON.stringify(snapshot.topology, null, 2)
  );
  const [graphStatus, setGraphStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [dqnJson, setDqnJson] = useState<string>('');
  const [dqnStatus, setDqnStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const handlePresetClick = (id: Exclude<TopologyPresetId, 'custom'>) => {
    onSelectPreset?.(id);
    setGraphJson(JSON.stringify(TOPOLOGY_PRESETS[id], null, 2));
    setGraphStatus({ ok: true, msg: `Loaded ${TOPOLOGY_PRESETS[id].name}` });
  };

  const handleApplyCustom = () => {
    try {
      const parsed = JSON.parse(graphJson) as TopologyGraph;
      const check = validateCustomGraph(parsed);
      if (!check.valid) {
        setGraphStatus({ ok: false, msg: check.errors.join(' ') });
        return;
      }
      onApplyCustomTopology?.(parsed);
      setGraphStatus({
        ok: true,
        msg: `Applied custom graph (${parsed.nodes.length} nodes, ${parsed.edges.length} links).`,
      });
    } catch {
      setGraphStatus({ ok: false, msg: 'Invalid JSON syntax.' });
    }
  };

  const handleImportDqn = () => {
    const parsed = parseDqnWeightsJson(dqnJson);
    if (!parsed) {
      setDqnStatus({
        ok: false,
        msg: 'Invalid DQN weights JSON (expected 6-input MLP exported from python/train_dqn.py).',
      });
      return;
    }
    onImportDqnWeights?.(parsed);
    setDqnStatus({ ok: true, msg: `Loaded DQN weights (${parsed.trainedOn}).` });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Real-World Topology Presets */}
      <section className="flex flex-col gap-2">
        <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
          1. Topology Presets
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {(
            Object.values(TOPOLOGY_PRESETS) as Array<
              TopologyGraph & { id: Exclude<TopologyPresetId, 'custom'> }
            >
          ).map((preset) => {
            const active = snapshot.topologyId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePresetClick(preset.id)}
                className={`text-left rounded-[8px] border p-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#4A9EFF]/12 border-[#4A9EFF]/60 text-[#F0F0EC]'
                    : 'bg-[#20201E] border-[#2E2E2C] text-[#C8C8C3] hover:border-[#4C4C48]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.75rem] font-semibold">{preset.name}</span>
                  <span className="font-mono text-[0.625rem] text-[#8E8E89]">
                    {preset.edges.length} links
                  </span>
                </div>
                <p className="text-[0.65625rem] leading-[1.4] text-[#9A9A95] mt-1">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Brownout Loss Rate */}
      <section className="flex flex-col gap-2">
        <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
          2. Brownout / Probabilistic Packet Loss
        </h3>
        <div className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-[0.71875rem]">
            <span className="text-[#C8C8C3]">Global brownout loss rate</span>
            <span className="font-mono text-[#F59E0B] tabular-nums">
              {Math.round(snapshot.brownoutLossRate * 100)}%
            </span>
          </div>
          <input
            type="range"
            aria-label="Brownout loss rate"
            min={0}
            max={50}
            step={5}
            value={Math.round(snapshot.brownoutLossRate * 100)}
            onChange={(e) => onSetBrownoutLoss?.(Number(e.target.value) / 100)}
            className="w-full accent-[#F59E0B] cursor-pointer"
          />
          <p className="text-[0.65625rem] text-[#8E8E89]">
            Applies the same seeded per-tick loss roll to both isolated networks for fair
            brownout testing.
          </p>
        </div>
      </section>

      {/* 3. Custom Topology JSON Editor */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
            3. Custom Topology Editor (JSON)
          </h3>
          <button
            type="button"
            onClick={handleApplyCustom}
            className="font-mono text-[0.6875rem] px-2.5 py-1 rounded-[5px] bg-[#E8E6E1] text-[#1A1A18] font-medium hover:bg-[#D8D6D0] cursor-pointer"
          >
            Apply Graph
          </button>
        </div>
        <textarea
          aria-label="Custom topology JSON"
          value={graphJson}
          onChange={(e) => setGraphJson(e.target.value)}
          rows={8}
          className="w-full rounded-[6px] bg-[#141413] border border-[#2E2E2C] p-2 font-mono text-[0.625rem] leading-[1.45] text-[#C8C8C3]"
        />
        {graphStatus && (
          <p
            className={`font-mono text-[0.65625rem] ${
              graphStatus.ok ? 'text-[#3FB950]' : 'text-[#EB5757]'
            }`}
          >
            {graphStatus.msg}
          </p>
        )}
      </section>

      {/* 4. Offline Python DQN Weights Loader */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[0.78125rem] font-semibold uppercase tracking-wider text-[#9A9A95]">
            4. Import DQN Weights (JSON)
          </h3>
          <button
            type="button"
            onClick={handleImportDqn}
            className="font-mono text-[0.6875rem] px-2.5 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] text-[#E8E6E1] hover:bg-[#2A2A28] cursor-pointer"
          >
            Load Weights
          </button>
        </div>
        <p className="font-mono text-[0.625rem] text-[#8E8E89]">
          Active: {snapshot.dqnWeights.trainedOn} · select{' '}
          <span className="text-[#4A9EFF]">DQN (MLP)</span> in Slot A/B to run zero-shot on
          any topology.
        </p>
        <textarea
          aria-label="DQN weights JSON"
          placeholder='Paste weights.json exported from python/train_dqn.py...'
          value={dqnJson}
          onChange={(e) => setDqnJson(e.target.value)}
          rows={4}
          className="w-full rounded-[6px] bg-[#141413] border border-[#2E2E2C] p-2 font-mono text-[0.625rem] leading-[1.45] text-[#C8C8C3]"
        />
        {dqnStatus && (
          <p
            className={`font-mono text-[0.65625rem] ${
              dqnStatus.ok ? 'text-[#3FB950]' : 'text-[#EB5757]'
            }`}
          >
            {dqnStatus.msg}
          </p>
        )}
      </section>
    </div>
  );
}

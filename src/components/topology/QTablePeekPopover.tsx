import { NodeSnapshot } from '../../sim/simulator';
import { QUEUE_CAPACITY } from '../../sim/topology';
import {
  TOPOLOGY_PRESETS,
  TopologyGraph,
  getGraphNeighbors,
} from '../../sim/topologyPresets';

interface QTablePeekPopoverProps {
  selectedNodeId: string;
  topology?: TopologyGraph;
  telemetry: NodeSnapshot;
  popoverPos: { x: number; y: number };
  failedSet: Set<string>;
  chosenNextHop: string | null;
  onClose: () => void;
}

export function QTablePeekPopover({
  selectedNodeId,
  topology = TOPOLOGY_PRESETS.diamond_8,
  telemetry,
  popoverPos,
  failedSet,
  chosenNextHop,
  onClose,
}: QTablePeekPopoverProps) {
  const neighbors = getGraphNeighbors(topology, selectedNodeId, new Set());
  return (
    <div
      role="dialog"
      aria-label={`Router ${selectedNodeId} Q-Table Peek`}
      className="absolute z-30 -translate-x-1/2 w-[13.5rem] rounded-[8px] bg-[#141413]/95 border border-[#3C3C39] p-2.5 shadow-xl text-[0.6875rem] specular-surface"
      style={{
        left: `${popoverPos.x}px`,
        top: `${popoverPos.y}px`,
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#2E2E2C] pb-1.5 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono font-semibold text-[#F0F0EC]">
            Router {selectedNodeId}
          </span>
          <span
            className={`font-mono text-[0.625rem] px-1.5 py-0.5 rounded-[3px] whitespace-nowrap ${
              telemetry.bucket === 'high'
                ? 'bg-[#EB5757]/20 text-[#EB5757]'
                : telemetry.bucket === 'med'
                  ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                  : telemetry.bucket === 'low'
                    ? 'bg-[#3FB950]/20 text-[#3FB950]'
                    : 'bg-[#2B2B29] text-[#9A9A95]'
            }`}
          >
            {telemetry.bucket} ({telemetry.queueLen}/{QUEUE_CAPACITY})
          </span>
        </div>
        <button
          type="button"
          aria-label="Close Q-table peek"
          onClick={onClose}
          className="text-[#8E8E89] hover:text-[#F0F0EC] px-1 cursor-pointer"
        >
          ×
        </button>
      </div>

      {telemetry.stateSource && (
        <div className="font-mono text-[0.59375rem] text-[#8E8E89] mb-1.5">
          state: {telemetry.stateSource}
          {telemetry.visits !== undefined && telemetry.visits > 0
            ? ` (${telemetry.visits} visits)`
            : ''}
        </div>
      )}

      <div className="flex flex-col gap-1 font-mono text-[0.65625rem]">
        {neighbors.map(({ neighbor, edge }) => {
          const val = telemetry.qValues[neighbor];
          const isDown = failedSet.has(edge.id);
          const isChosen = !isDown && chosenNextHop === neighbor;
          return (
            <div
              key={neighbor}
              className={`flex items-center justify-between gap-2 px-1.5 py-0.5 rounded-[4px] ${
                isChosen
                  ? 'bg-[#4A9EFF]/15 text-[#F0F0EC]'
                  : isDown
                    ? 'text-[#EB5757]/90'
                    : 'text-[#B4B4AF]'
              }`}
            >
              <span>
                → {neighbor}{' '}
                {isDown && <span className="text-[0.59375rem]">(down)</span>}
                {isChosen && <span className="text-[#4A9EFF]">★</span>}
              </span>
              <span className="tabular-nums">
                {typeof val === 'number'
                  ? val >= 0
                    ? `+${val.toFixed(1)}`
                    : val.toFixed(1)
                  : '—'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

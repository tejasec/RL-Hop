import { useEffect, useRef, useState } from 'react';
import { NodeSnapshot } from '../sim/simulator';
import { TOPOLOGY_PRESETS, TopologyGraph } from '../sim/topologyPresets';
import { InfoTooltip } from './InfoTooltip';
import { StyleConfig, StyleMenu } from './StyleMenu';
import {
  HighlightedGraphTarget,
  edgeVisualMidpoint,
  findBottleneckPoint,
  nodePosForLayout,
} from './topology/geometry';
import {
  PlaybackSpeed,
  ShatterBurst,
  ShockwaveBurst,
  TopologyGraphCanvas,
} from './topology/TopologyGraphCanvas';

export type { HighlightedGraphTarget, PlaybackSpeed };
export type TopologyViewMode = 'overlay' | 'split';

interface TopologyCardProps {
  topology?: TopologyGraph;
  qPath: string[];
  dijkstraPath: string[];
  failedLinks: string[];
  flappingLinks: string[];
  reachable: boolean;
  dijkstraRecomputing: boolean;
  dijkstraDrops: number;
  nodes: Record<string, NodeSnapshot>;
  dijkstraNodes: Record<string, NodeSnapshot>;
  tick: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  styleConfig: StyleConfig;
  isHoveringExplanation: boolean;
  highlightedTarget: HighlightedGraphTarget;
  onChangeStyleConfig: (next: StyleConfig) => void;
  onTogglePlay: () => void;
  onStepTick: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onToggleEdge: (edgeId: string) => void;
}

export function TopologyCard({
  topology = TOPOLOGY_PRESETS.diamond_8,
  qPath,
  dijkstraPath,
  failedLinks,
  flappingLinks,
  reachable,
  dijkstraRecomputing,
  dijkstraDrops,
  nodes,
  dijkstraNodes,
  tick,
  isPlaying,
  speed,
  styleConfig,
  isHoveringExplanation,
  highlightedTarget,
  onChangeStyleConfig,
  onTogglePlay,
  onStepTick,
  onChangeSpeed,
  onToggleEdge,
}: TopologyCardProps) {
  const [viewMode, setViewMode] = useState<TopologyViewMode>('overlay');
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [shockwave, setShockwave] = useState<ShockwaveBurst | null>(null);
  const [shatterBursts, setShatterBursts] = useState<ShatterBurst[]>([]);

  const styleBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFailedRef = useRef<string[]>(failedLinks);
  const prevDropsRef = useRef<number>(dijkstraDrops);
  const burstCounterRef = useRef<number>(0);

  useEffect(() => {
    const prevSet = new Set(prevFailedRef.current);
    const newlyFailed = failedLinks.find((id) => !prevSet.has(id));
    prevFailedRef.current = failedLinks;

    if (newlyFailed) {
      const edge = topology.edges.find((e) => e.id === newlyFailed);
      if (edge) {
        const p1 = nodePosForLayout(edge.from, styleConfig.layoutPreset, topology);
        const p2 = nodePosForLayout(edge.to, styleConfig.layoutPreset, topology);
        const mid = edgeVisualMidpoint(p1, p2, styleConfig.edgeStyle);
        burstCounterRef.current += 1;
        const nextKey = burstCounterRef.current;
        setShockwave({ key: nextKey, x: mid.x, y: mid.y });
        const timer = window.setTimeout(() => {
          setShockwave((cur) => (cur?.key === nextKey ? null : cur));
        }, 300);
        return () => window.clearTimeout(timer);
      }
    }
  }, [failedLinks, styleConfig.layoutPreset, styleConfig.edgeStyle, topology]);

  useEffect(() => {
    if (dijkstraDrops > prevDropsRef.current) {
      const pt = findBottleneckPoint(
        dijkstraPath,
        failedLinks,
        styleConfig.layoutPreset,
        topology
      );
      if (pt) {
        burstCounterRef.current += 1;
        const burstKey = burstCounterRef.current;
        setShatterBursts((prev) => [
          ...prev.slice(-3),
          { key: burstKey, x: pt.x, y: pt.y },
        ]);
        const timer = window.setTimeout(() => {
          setShatterBursts((prev) => prev.filter((b) => b.key !== burstKey));
        }, 320);
        prevDropsRef.current = dijkstraDrops;
        return () => window.clearTimeout(timer);
      }
    }
    prevDropsRef.current = dijkstraDrops;
  }, [dijkstraDrops, dijkstraPath, failedLinks, styleConfig.layoutPreset, topology]);

  const handleSelectNode = (nodeId: string) => {
    setSelectedNodeId((cur) => (cur === nodeId ? null : nodeId));
  };

  const isFailedState = failedLinks.length > 0 || !reachable;
  const isReadingFocus = isHoveringExplanation || selectedNodeId !== null;

  return (
    <section
      aria-label="Network topology graph"
      className="relative overflow-hidden flex flex-col justify-between h-full min-h-[290px] lg:min-h-0 bg-[#181817] border border-[#2E2E2C] rounded-[10px] px-4 py-[12px] specular-surface"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-[400ms] ease-out"
        style={{
          opacity: isFailedState ? 0 : styleConfig.calmMode ? 0.5 : 1,
          background:
            'radial-gradient(circle at 50% 56%, rgba(74, 158, 255, 0.06) 0%, transparent 72%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-[400ms] ease-out"
        style={{
          opacity: isFailedState ? (styleConfig.calmMode ? 0.55 : 1) : 0,
          background:
            'radial-gradient(circle at 50% 56%, rgba(235, 87, 87, 0.08) 0%, transparent 72%)',
        }}
      />

      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
        <div className="relative flex items-center gap-2.5">
          <InfoTooltip text="Blue packets and edges show the adaptive Q-learning agent's live path.">
            <div className="flex items-center gap-1.5 text-[0.71875rem] leading-[1.3] text-[#9A9A95] cursor-help">
              <span
                className="inline-block w-[7px] h-[7px] rounded-full bg-[#4A9EFF] shrink-0"
                aria-hidden="true"
              />
              <span>q-learning</span>
            </div>
          </InfoTooltip>

          <InfoTooltip text="Red packets and edges show the static shortest-path Dijkstra baseline.">
            <div className="flex items-center gap-1.5 text-[0.71875rem] leading-[1.3] text-[#9A9A95] cursor-help">
              <span
                className="inline-block w-[7px] h-[7px] rounded-full bg-[#EB5757] shrink-0"
                aria-hidden="true"
              />
              <span>dijkstra</span>
            </div>
          </InfoTooltip>

          <InfoTooltip text="Customize router shapes, edge curves, graph layouts, and calm visual toggles.">
            <button
              ref={styleBtnRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={styleMenuOpen}
              onClick={() => setStyleMenuOpen((o) => !o)}
              className={`font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border transition-colors cursor-pointer ${
                styleMenuOpen
                  ? 'bg-[#4A9EFF]/15 border-[#4A9EFF]/60 text-[#F0F0EC]'
                  : 'bg-[#20201E] border-[#3C3C39] text-[#C8C8C3] hover:bg-[#2A2A28]'
              }`}
            >
              Style ▾
            </button>
          </InfoTooltip>

          <StyleMenu
            open={styleMenuOpen}
            config={styleConfig}
            anchorRef={styleBtnRef}
            onChange={onChangeStyleConfig}
            onClose={() => setStyleMenuOpen(false)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <InfoTooltip text="Pause or resume the 250ms packet routing simulation.">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
              className="font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] hover:bg-[#2A2A28] text-[#E8E6E1] cursor-pointer transition-colors"
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
          </InfoTooltip>

          <InfoTooltip text="Advance the simulation by exactly one 250ms tick while paused.">
            <button
              type="button"
              disabled={isPlaying}
              onClick={onStepTick}
              aria-label="Step +1 tick"
              className="font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] hover:bg-[#2A2A28] disabled:opacity-40 disabled:cursor-not-allowed text-[#C8C8C3] cursor-pointer transition-colors"
            >
              Step +1
            </button>
          </InfoTooltip>

          <InfoTooltip text="Scale simulation tick rate and packet speed (Calm Mode caps speed at 0.5×).">
            <div
              role="group"
              aria-label="Simulation speed"
              className="inline-flex rounded-[5px] border border-[#3C3C39] bg-[#20201E] overflow-hidden"
            >
              {([0.5, 1, 2] as PlaybackSpeed[]).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  disabled={styleConfig.calmMode && spd > 0.5}
                  onClick={() => onChangeSpeed(spd)}
                  className={`font-mono text-[0.6875rem] px-1.5 py-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                    speed === spd
                      ? 'bg-[#4A9EFF]/20 text-[#4A9EFF] font-medium'
                      : 'text-[#8E8E89] hover:text-[#E8E6E1]'
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>
          </InfoTooltip>

          <InfoTooltip text="Switch between one overlaid graph or side-by-side isolated Q-learning and Dijkstra views.">
            <div
              role="group"
              aria-label="Topology view mode"
              className="inline-flex rounded-[5px] border border-[#3C3C39] bg-[#20201E] overflow-hidden"
            >
              {(['overlay', 'split'] as TopologyViewMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`font-mono text-[0.6875rem] px-2 py-1 capitalize cursor-pointer transition-colors ${
                    viewMode === mode
                      ? 'bg-[#E8E6E1]/15 text-[#F0F0EC] font-medium'
                      : 'text-[#8E8E89] hover:text-[#E8E6E1]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </InfoTooltip>
        </div>
      </div>

      {viewMode === 'overlay' ? (
        <div className="relative z-10 flex-1 min-h-[248px] lg:min-h-0 flex">
          <TopologyGraphCanvas
            streamMode="both"
            topology={topology}
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={nodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
        </div>
      ) : (
        <div className="relative z-10 flex-1 min-h-[248px] lg:min-h-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <TopologyGraphCanvas
            streamMode="q"
            topology={topology}
            label="Q-LEARNING (ADAPTIVE)"
            labelTooltip="Isolated Q-learning network showing its own FIFO router queue levels."
            labelAccent="#4A9EFF"
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={nodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
          <TopologyGraphCanvas
            streamMode="dijkstra"
            topology={topology}
            label="DIJKSTRA (STATIC)"
            labelTooltip="Isolated Dijkstra network showing its own FIFO router queue levels."
            labelAccent="#EB5757"
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={dijkstraNodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
        </div>
      )}
    </section>
  );
}

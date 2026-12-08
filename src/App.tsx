import { useEffect, useRef, useState } from 'react';
import { DecisionFeedEntry, ExplanationCard } from './components/ExplanationCard';
import { HoverGuidesProvider, InfoTooltip } from './components/InfoTooltip';
import { MetricCard } from './components/MetricCard';
import { ModelDrawer, TrainResult } from './components/ModelDrawer';
import {
  DEFAULT_STYLE_CONFIG,
  StyleConfig,
} from './components/StyleMenu';
import {
  HighlightedGraphTarget,
  PlaybackSpeed,
  TopologyCard,
} from './components/TopologyCard';
import { VsDeltaBar } from './components/VsDeltaBar';
import { downloadBenchmarkCsv } from './sim/benchmarkExport';
import { RewardWeights } from './sim/qAgent';
import {
  SimulationController,
  SimulationSnapshot,
  TICK_MS,
  createSimulation,
  resetSimulation,
  retrainSimulationQTable,
  setCongestionMultiplier,
  stepSimulation,
  toggleFlapLink,
  toggleLinkFailure,
} from './sim/simulator';
import { formatEdgeLabel, formatPath } from './sim/topology';

const MAX_HISTORY_TICKS = 25;
const MAX_FEED_ENTRIES = 9;
const FONT_SCALES = [0.9, 1.0, 1.15, 1.3] as const;
const FONT_STORAGE_KEY = 'rlhop_font_scale';
const STYLE_STORAGE_KEY = 'rlhop_style_config';
const DISPLAY_WINDOW_SAMPLES = 4; // 4 * 250ms = 1000ms rolling smoothing window

interface SmoothedDisplayMetrics {
  qLatencyMs: number;
  dLatencyMs: number;
  qStdMs: number;
  dStdMs: number;
  qDrops: number;
  dDrops: number;
}

function loadInitialFontScale(): number {
  try {
    const raw = window.localStorage.getItem(FONT_STORAGE_KEY);
    const parsed = Number(raw);
    if ((FONT_SCALES as readonly number[]).includes(parsed)) {
      return parsed;
    }
  } catch {
    // Ignore storage access issues
  }
  return 1.0;
}

function loadInitialStyleConfig(): StyleConfig {
  try {
    const raw = window.localStorage.getItem(STYLE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StyleConfig>;
      return { ...DEFAULT_STYLE_CONFIG, ...parsed };
    }
  } catch {
    // Ignore storage access issues
  }
  return DEFAULT_STYLE_CONFIG;
}

function buildScenarioTag(snap: SimulationSnapshot): string {
  if (!snap.reachable) return 'PARTITION';
  if (snap.event.startsWith('KILL_LINK:')) {
    return `KILL ${formatEdgeLabel(snap.event.split(':')[1] ?? '')}`;
  }
  if (snap.event.startsWith('RESTORE_LINK:')) {
    return `RESTORE ${formatEdgeLabel(snap.event.split(':')[1] ?? '')}`;
  }
  if (snap.event.startsWith('FLAP_STOP:')) {
    return `STABILIZED ${formatEdgeLabel(snap.event.split(':')[1] ?? '')}`;
  }
  if (snap.event.startsWith('CONGESTION_BURST:')) {
    return `BURST ${snap.congestionMultiplier}×`;
  }
  if (snap.event === 'RESET') return 'RESET';
  if (snap.dijkstra.spfState === 'reconverging') return 'SPF RECONVERGING';
  if (!snap.allLinksUp) return 'SPF CONVERGED';
  if (snap.congestionMultiplier > 1) return `BURST ${snap.congestionMultiplier}×`;
  return 'NOMINAL';
}

function buildFlapTag(snap: SimulationSnapshot, cycleCount: number): string {
  const linkLabel = snap.flappingLinks.map(formatEdgeLabel).join(', ') || 'D–T';
  const isDown = snap.flappingLinks.some((id) => snap.failedLinks.includes(id));
  return `FLAPPING ${linkLabel} · cycle #${cycleCount} · currently ${isDown ? 'down' : 'up'}`;
}

function getTransitionKey(snap: SimulationSnapshot, resetEpoch: number): string {
  const onPrimary = snap.qAgent.route.join(',') === 'S,B,D,T' ? 'primary' : 'detour';
  return [
    resetEpoch,
    snap.reachable ? '1' : '0',
    snap.failedLinks.join(','),
    snap.flappingLinks.join(','),
    snap.congestionMultiplier,
    snap.dijkstra.spfState,
    onPrimary,
  ].join('|');
}

function avgWindow(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

export function App() {
  const simRef = useRef<SimulationController | null>(null);
  if (!simRef.current) {
    simRef.current = createSimulation();
  }

  const [styleConfig, setStyleConfig] = useState<StyleConfig>(loadInitialStyleConfig);
  const [fontScale, setFontScale] = useState<number>(loadInitialFontScale);
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() => simRef.current!.state);
  const [qHistory, setQHistory] = useState<number[]>(() => [
    simRef.current!.state.qAgent.latencyMs,
  ]);
  const [dHistory, setDHistory] = useState<number[]>(() => [
    simRef.current!.state.dijkstra.latencyMs,
  ]);

  const [smoothedMetrics, setSmoothedMetrics] = useState<SmoothedDisplayMetrics>(() => ({
    qLatencyMs: simRef.current!.state.qAgent.latencyMs,
    dLatencyMs: simRef.current!.state.dijkstra.latencyMs,
    qStdMs: simRef.current!.state.qAgent.latencyStdMs,
    dStdMs: simRef.current!.state.dijkstra.latencyStdMs,
    qDrops: simRef.current!.state.qAgent.dropsTotal,
    dDrops: simRef.current!.state.dijkstra.dropsTotal,
  }));

  const [resetEpoch, setResetEpoch] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastTrainResult, setLastTrainResult] = useState<TrainResult | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState<PlaybackSpeed>(() =>
    loadInitialStyleConfig().calmMode ? 0.5 : 1
  );
  const [highlightedTarget, setHighlightedTarget] =
    useState<HighlightedGraphTarget>(null);
  const [isHoveringExplanation, setIsHoveringExplanation] = useState(false);

  const feedIdRef = useRef(1);
  const flapFlipCountRef = useRef(0);
  const lastDisplayFlushTsRef = useRef<number>(performance.now());
  const qRollingRef = useRef<number[]>([simRef.current!.state.qAgent.latencyMs]);
  const dRollingRef = useRef<number[]>([simRef.current!.state.dijkstra.latencyMs]);

  const lastTransitionKeyRef = useRef<string>(
    getTransitionKey(simRef.current!.state, 0)
  );
  const [feedEntries, setFeedEntries] = useState<DecisionFeedEntry[]>(() => [
    {
      id: 1,
      elapsedMs: simRef.current!.state.elapsedMs,
      tag: 'NOMINAL',
      text: simRef.current!.state.explanation,
      scenarioKey: getTransitionKey(simRef.current!.state, 0),
    },
  ]);

  useEffect(() => {
    document.documentElement.style.setProperty('--font-scale', String(fontScale));
    try {
      window.localStorage.setItem(FONT_STORAGE_KEY, String(fontScale));
    } catch {
      // Ignore storage access issues
    }
  }, [fontScale]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STYLE_STORAGE_KEY, JSON.stringify(styleConfig));
    } catch {
      // Ignore storage access issues
    }
  }, [styleConfig]);

  const handleStyleChange = (next: StyleConfig) => {
    setStyleConfig(next);
    if (next.calmMode && speed > 0.5) {
      setSpeed(0.5);
    }
  };

  const applySnapshot = (
    next: SimulationSnapshot,
    epoch = resetEpoch,
    immediateDisplay = false
  ) => {
    setSnapshot({ ...next });
    setQHistory((prev) => [...prev.slice(-(MAX_HISTORY_TICKS - 1)), next.qAgent.latencyMs]);
    setDHistory((prev) => [
      ...prev.slice(-(MAX_HISTORY_TICKS - 1)),
      next.dijkstra.latencyMs,
    ]);

    qRollingRef.current = [
      ...qRollingRef.current.slice(-(DISPLAY_WINDOW_SAMPLES - 1)),
      next.qAgent.latencyMs,
    ];
    dRollingRef.current = [
      ...dRollingRef.current.slice(-(DISPLAY_WINDOW_SAMPLES - 1)),
      next.dijkstra.latencyMs,
    ];

    const now = performance.now();
    if (immediateDisplay || now - lastDisplayFlushTsRef.current >= 1000) {
      lastDisplayFlushTsRef.current = now;
      setSmoothedMetrics({
        qLatencyMs: immediateDisplay
          ? next.qAgent.latencyMs
          : avgWindow(qRollingRef.current),
        dLatencyMs: immediateDisplay
          ? next.dijkstra.latencyMs
          : avgWindow(dRollingRef.current),
        qStdMs: next.qAgent.latencyStdMs,
        dStdMs: next.dijkstra.latencyStdMs,
        qDrops: next.qAgent.dropsTotal,
        dDrops: next.dijkstra.dropsTotal,
      });
    }

    const tKey = getTransitionKey(next, epoch);
    const isFlapActive = next.flappingLinks.length > 0;

    // Collapse repeated flap events into a single pinned top card updated in place
    if (isFlapActive) {
      if (next.event.startsWith('FLAP_START:')) {
        flapFlipCountRef.current = 1;
        lastTransitionKeyRef.current = tKey;
        feedIdRef.current += 1;
        const pinned: DecisionFeedEntry = {
          id: feedIdRef.current,
          elapsedMs: next.elapsedMs,
          tag: buildFlapTag(next, 1),
          text: next.explanation,
          scenarioKey: tKey,
          isFlapPinned: true,
        };
        setFeedEntries((prev) => [pinned, ...prev].slice(0, MAX_FEED_ENTRIES));
        return;
      }

      if (
        next.event.startsWith('KILL_LINK:') ||
        next.event.startsWith('RESTORE_LINK:')
      ) {
        flapFlipCountRef.current += 1;
      }
      const cycleNum = Math.max(1, Math.ceil(flapFlipCountRef.current / 2));
      lastTransitionKeyRef.current = tKey;
      setFeedEntries((prev) => {
        if (prev.length > 0 && prev[0].isFlapPinned) {
          return [
            {
              ...prev[0],
              elapsedMs: next.elapsedMs,
              tag: buildFlapTag(next, cycleNum),
              text: next.explanation,
              scenarioKey: tKey,
            },
            ...prev.slice(1),
          ];
        }
        feedIdRef.current += 1;
        return [
          {
            id: feedIdRef.current,
            elapsedMs: next.elapsedMs,
            tag: buildFlapTag(next, cycleNum),
            text: next.explanation,
            scenarioKey: tKey,
            isFlapPinned: true,
          },
          ...prev,
        ].slice(0, MAX_FEED_ENTRIES);
      });
      return;
    }

    flapFlipCountRef.current = 0;

    if (immediateDisplay || tKey !== lastTransitionKeyRef.current) {
      lastTransitionKeyRef.current = tKey;
      feedIdRef.current += 1;
      const newEntry: DecisionFeedEntry = {
        id: feedIdRef.current,
        elapsedMs: next.elapsedMs,
        tag: buildScenarioTag(next),
        text: next.explanation,
        scenarioKey: tKey,
      };
      setFeedEntries((prev) => [newEntry, ...prev].slice(0, MAX_FEED_ENTRIES));
    } else {
      setFeedEntries((prev) =>
        prev.length === 0
          ? prev
          : [{ ...prev[0], text: next.explanation }, ...prev.slice(1)]
      );
    }
  };

  const applySnapshotRef = useRef(applySnapshot);
  applySnapshotRef.current = applySnapshot;

  useEffect(() => {
    if (!isPlaying) return;
    const effectiveSpeed = styleConfig.calmMode ? Math.min(0.5, speed) : speed;
    const intervalMs = Math.round(TICK_MS / effectiveSpeed);
    const timer = window.setInterval(() => {
      if (!simRef.current) return;
      const next = stepSimulation(simRef.current);
      applySnapshotRef.current(next);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPlaying, speed, styleConfig.calmMode]);

  const handleStepTick = () => {
    if (!simRef.current || isPlaying) return;
    const next = stepSimulation(simRef.current);
    applySnapshot(next, resetEpoch, true);
  };

  const handleToggleEdge = (edgeId: string) => {
    if (!simRef.current) return;
    applySnapshot(toggleLinkFailure(simRef.current, edgeId), resetEpoch, true);
  };

  const handleToggleFlap = (edgeId: string) => {
    if (!simRef.current) return;
    applySnapshot(toggleFlapLink(simRef.current, edgeId), resetEpoch, true);
  };

  const handleSetCongestion = (multiplier: 1 | 3) => {
    if (!simRef.current) return;
    applySnapshot(setCongestionMultiplier(simRef.current, multiplier), resetEpoch, true);
  };

  const handleReset = () => {
    if (!simRef.current) return;
    const nextEpoch = resetEpoch + 1;
    const next = resetSimulation(simRef.current);
    flapFlipCountRef.current = 0;
    qRollingRef.current = [next.qAgent.latencyMs];
    dRollingRef.current = [next.dijkstra.latencyMs];
    lastDisplayFlushTsRef.current = performance.now();
    setResetEpoch(nextEpoch);
    setSnapshot({ ...next });
    setQHistory([next.qAgent.latencyMs]);
    setDHistory([next.dijkstra.latencyMs]);
    setSmoothedMetrics({
      qLatencyMs: next.qAgent.latencyMs,
      dLatencyMs: next.dijkstra.latencyMs,
      qStdMs: next.qAgent.latencyStdMs,
      dStdMs: next.dijkstra.latencyStdMs,
      qDrops: next.qAgent.dropsTotal,
      dDrops: next.dijkstra.dropsTotal,
    });
    const tKey = getTransitionKey(next, nextEpoch);
    lastTransitionKeyRef.current = tKey;
    feedIdRef.current += 1;
    setFeedEntries((prev) =>
      [
        {
          id: feedIdRef.current,
          elapsedMs: next.elapsedMs,
          tag: 'RESET',
          text: next.explanation,
          scenarioKey: tKey,
        },
        ...prev,
      ].slice(0, MAX_FEED_ENTRIES)
    );
  };

  const handleRetrain = (weights: RewardWeights, episodes = 1500) => {
    if (!simRef.current) return;
    const res = retrainSimulationQTable(simRef.current, weights, episodes, 42);
    setLastTrainResult({
      episodes,
      durationMs: res.durationMs,
      qStates: res.qStates,
    });
    const next = stepSimulation(simRef.current);
    applySnapshot(next, resetEpoch, true);
  };

  const handleExportCsv = () => {
    if (!simRef.current) return;
    downloadBenchmarkCsv(simRef.current.historyRows);
  };

  const stepFontScale = (dir: -1 | 0 | 1) => {
    if (dir === 0) {
      setFontScale(1.0);
      return;
    }
    const idx = FONT_SCALES.indexOf(fontScale as (typeof FONT_SCALES)[number]);
    const curIdx = idx >= 0 ? idx : 1;
    const nextIdx = Math.max(0, Math.min(FONT_SCALES.length - 1, curIdx + dir));
    setFontScale(FONT_SCALES[nextIdx]);
  };

  const isAllUp = snapshot.allLinksUp;
  const isDTFailed = snapshot.failedLinks.includes('D-T');
  const isDTFlapping = snapshot.flappingLinks.includes('D-T');
  const isBurstActive = snapshot.congestionMultiplier === 3;

  const statusText = !snapshot.reachable
    ? 'partitioned (no path)'
    : snapshot.flappingLinks.length > 0
      ? `flapping ${snapshot.flappingLinks.map(formatEdgeLabel).join(', ')}`
      : !isAllUp
        ? `${snapshot.failedLinks.map(formatEdgeLabel).join(', ')} down`
        : snapshot.congestionMultiplier > 1
          ? `burst ${snapshot.congestionMultiplier}× active`
          : 'all links up';

  const statusDotColor =
    !snapshot.reachable || !isAllUp
      ? '#EB5757'
      : snapshot.flappingLinks.length > 0 || snapshot.congestionMultiplier > 1
        ? '#F59E0B'
        : '#3FB950';

  const qRouteLabel = snapshot.reachable
    ? formatPath(snapshot.qAgent.route)
    : 'unreachable';
  const dijkstraSecondaryLabel = !snapshot.reachable
    ? 'unreachable'
    : snapshot.dijkstra.spfState === 'reconverging'
      ? `recomputing ${(snapshot.dijkstra.spfRemainingMs / 1000).toFixed(1)}s`
      : isAllUp
        ? 'static shortest path'
        : formatPath(snapshot.dijkstra.route);

  const latencyDeltaMs =
    snapshot.reachable && (!isAllUp || snapshot.congestionMultiplier > 1)
      ? smoothedMetrics.qLatencyMs - smoothedMetrics.dLatencyMs
      : null;

  return (
    <HoverGuidesProvider enabled={styleConfig.showHoverGuides}>
      <main className="w-full min-h-[100dvh] lg:h-[100dvh] lg:overflow-hidden overflow-x-hidden bg-[#20201E] text-[#F0F0EC] flex flex-col p-3 sm:p-4 lg:p-5">
        <div className="w-full flex-1 min-h-0 flex flex-col gap-2.5 lg:gap-3">
          {/* Header Bar */}
          <header className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 py-0.5">
            {/* Left cluster */}
            <div className="flex flex-wrap items-baseline sm:items-center gap-x-3.5 gap-y-1 min-w-0">
              <h1 className="text-[1.125rem] font-semibold tracking-[-0.01em] text-[#F0F0EC] whitespace-nowrap">
                RL Hop
              </h1>
              <p className="text-[0.71875rem] font-normal leading-[1.35] text-[#8E8E89]">
                dynamic packet routing &amp; congestion control with q-learning
              </p>
            </div>

            {/* Right utility cluster */}
            <div className="flex flex-wrap items-center gap-1.5">
              <InfoTooltip text="Live link health, flapping, or congestion status across the 8-router topology.">
                <div className="flex items-center gap-1.5 text-[0.75rem] font-normal whitespace-nowrap mr-1 cursor-help">
                  <span
                    className="inline-block w-[6px] h-[6px] rounded-full shrink-0"
                    style={{ backgroundColor: statusDotColor }}
                    aria-hidden="true"
                  />
                  <span
                    className={
                      isAllUp && snapshot.congestionMultiplier === 1
                        ? 'text-[#9A9A95]'
                        : 'text-[#F0F0EC]'
                    }
                  >
                    {statusText}
                  </span>
                </div>
              </InfoTooltip>

              <InfoTooltip text="Preset failure toggle that severs or restores the primary D–T link.">
                <button
                  type="button"
                  onClick={() => handleToggleEdge('D-T')}
                  className="specular-surface bg-[#E8E6E1] hover:bg-[#EAE1DF] border border-transparent hover:border-[#EB5757]/60 active:scale-[0.97] text-[#1A1A18] text-[0.75rem] font-medium px-[11px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap"
                >
                  {isDTFailed ? 'Restore Link D–T' : 'Kill Link D–T'}
                </button>
              </InfoTooltip>

              <InfoTooltip text="Inject 3× traffic congestion on the centerline while keeping all links up.">
                <button
                  type="button"
                  onClick={() => handleSetCongestion(isBurstActive ? 1 : 3)}
                  className={`specular-surface border active:scale-[0.97] text-[0.75rem] px-[10px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap ${
                    isBurstActive
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/60 text-[#F59E0B] font-medium'
                      : 'bg-transparent hover:bg-[#2A2A28] border-[#3C3C39] text-[#B4B4AF]'
                  }`}
                >
                  {isBurstActive ? 'Burst 3×' : 'Burst 1×'}
                </button>
              </InfoTooltip>

              <InfoTooltip text="Toggle 1.5s up/down oscillation on link D–T to stress Dijkstra's 4.0s SPF timer.">
                <button
                  type="button"
                  onClick={() => handleToggleFlap('D-T')}
                  className={`specular-surface border active:scale-[0.97] text-[0.75rem] px-[10px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap ${
                    isDTFlapping
                      ? 'bg-[#EB5757]/15 border-[#EB5757]/60 text-[#EB5757] font-medium'
                      : 'bg-transparent hover:bg-[#2A2A28] border-[#3C3C39] text-[#B4B4AF]'
                  }`}
                >
                  {isDTFlapping ? 'Stop Flap D–T' : 'Flap D–T'}
                </button>
              </InfoTooltip>

              <InfoTooltip text="Inspect the 4-bucket state space, reward equation, and live Q-table re-training sliders.">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="specular-surface bg-transparent hover:bg-[#2A2A28] active:scale-[0.97] border border-[#3C3C39] text-[#B4B4AF] text-[0.75rem] px-[10px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap"
                >
                  ? Model
                </button>
              </InfoTooltip>

              <InfoTooltip text="Download a scientific benchmark CSV with metadata headers and event markers.">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="specular-surface bg-transparent hover:bg-[#2A2A28] active:scale-[0.97] border border-[#3C3C39] text-[#B4B4AF] text-[0.75rem] px-[10px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap"
                >
                  Export CSV
                </button>
              </InfoTooltip>

              <InfoTooltip text={`Adjust UI font scale across 90%, 100%, 115%, and 130% (currently ${Math.round(fontScale * 100)}%).`}>
                <div
                  role="group"
                  aria-label="Text size controls"
                  className="specular-surface inline-flex items-center rounded-[6px] border border-[#3C3C39] bg-[#181817] overflow-hidden"
                >
                  <button
                    type="button"
                    aria-label="Decrease text size"
                    disabled={fontScale <= FONT_SCALES[0]}
                    onClick={() => stepFontScale(-1)}
                    className={`font-mono text-[0.71875rem] px-2 py-[6px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                      fontScale < 1
                        ? 'text-[#4A9EFF] font-semibold'
                        : 'text-[#B4B4AF] hover:bg-[#2A2A28]'
                    }`}
                  >
                    A−
                  </button>
                  <button
                    type="button"
                    aria-label="Reset text size to 100%"
                    onClick={() => stepFontScale(0)}
                    className={`font-mono text-[0.71875rem] px-2 py-[6px] border-x border-[#2E2E2C] cursor-pointer transition-colors ${
                      fontScale === 1
                        ? 'text-[#F0F0EC] bg-[#2A2A28] font-semibold'
                        : 'text-[#B4B4AF] hover:bg-[#2A2A28]'
                    }`}
                  >
                    A
                  </button>
                  <button
                    type="button"
                    aria-label="Increase text size"
                    disabled={fontScale >= FONT_SCALES[FONT_SCALES.length - 1]}
                    onClick={() => stepFontScale(1)}
                    className={`font-mono text-[0.71875rem] px-2 py-[6px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                      fontScale > 1
                        ? 'text-[#4A9EFF] font-semibold'
                        : 'text-[#B4B4AF] hover:bg-[#2A2A28]'
                    }`}
                  >
                    A+
                  </button>
                </div>
              </InfoTooltip>

              <InfoTooltip text="Restore all links, clear congestion/flapping, and reset telemetry counters.">
                <button
                  type="button"
                  onClick={handleReset}
                  className="specular-surface bg-transparent hover:bg-[#2A2A28] active:bg-[#32322F] active:scale-[0.97] border border-[#3C3C39] text-[#B4B4AF] text-[0.75rem] font-normal px-[11px] py-[6px] rounded-[6px] transition-all [transition-duration:80ms] cursor-pointer whitespace-nowrap"
                >
                  Reset
                </button>
              </InfoTooltip>
            </div>
          </header>

          {/* Primary Split Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 lg:gap-3 lg:flex-1 lg:min-h-0">
            <TopologyCard
              qPath={snapshot.qAgent.route}
              dijkstraPath={snapshot.dijkstra.route}
              failedLinks={snapshot.failedLinks}
              flappingLinks={snapshot.flappingLinks}
              reachable={snapshot.reachable}
              dijkstraRecomputing={snapshot.dijkstra.spfState === 'reconverging'}
              dijkstraDrops={snapshot.dijkstra.dropsTotal}
              nodes={snapshot.nodes}
              tick={snapshot.tick}
              isPlaying={isPlaying}
              speed={speed}
              styleConfig={styleConfig}
              isHoveringExplanation={isHoveringExplanation}
              highlightedTarget={highlightedTarget}
              onChangeStyleConfig={handleStyleChange}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onStepTick={handleStepTick}
              onChangeSpeed={setSpeed}
              onToggleEdge={handleToggleEdge}
            />
            <ExplanationCard
              entries={feedEntries}
              latencyDeltaMs={latencyDeltaMs}
              onHighlightTarget={setHighlightedTarget}
              onHoverCardChange={setIsHoveringExplanation}
            />
          </div>

          {/* Live Head-to-Head VS Delta Bar (1000ms smoothed numbers) */}
          <VsDeltaBar
            reachable={snapshot.reachable}
            allLinksUp={snapshot.allLinksUp}
            congestionMultiplier={snapshot.congestionMultiplier}
            qRoute={snapshot.qAgent.route}
            dijkstraRoute={snapshot.dijkstra.route}
            qLatencyMs={smoothedMetrics.qLatencyMs}
            dijkstraLatencyMs={smoothedMetrics.dLatencyMs}
            qDrops={smoothedMetrics.qDrops}
            dijkstraDrops={smoothedMetrics.dDrops}
            spfState={snapshot.dijkstra.spfState}
            qHistory={qHistory}
            dHistory={dHistory}
          />

          {/* Bottom Metrics Row */}
          <div className="shrink-0 grid grid-cols-1 md:grid-cols-2 gap-2.5 lg:gap-3">
            <MetricCard
              title="q-learning agent"
              roleVariant="q"
              secondaryLabel={qRouteLabel}
              latencyMs={smoothedMetrics.qLatencyMs}
              latencyStdMs={smoothedMetrics.qStdMs}
              latencyHistory={qHistory}
              drops={smoothedMetrics.qDrops}
              accentColor="#4A9EFF"
            />
            <MetricCard
              title="dijkstra baseline"
              roleVariant="dijkstra"
              secondaryLabel={dijkstraSecondaryLabel}
              latencyMs={smoothedMetrics.dLatencyMs}
              latencyStdMs={smoothedMetrics.dStdMs}
              latencyHistory={dHistory}
              drops={smoothedMetrics.dDrops}
              spfState={snapshot.dijkstra.spfState}
              spfRemainingMs={snapshot.dijkstra.spfRemainingMs}
              accentColor="#EB5757"
            />
          </div>
        </div>

        <ModelDrawer
          open={drawerOpen}
          snapshot={snapshot}
          onClose={() => setDrawerOpen(false)}
          lastTrainResult={lastTrainResult}
          onRetrain={handleRetrain}
        />
      </main>
    </HoverGuidesProvider>
  );
}

export default App;

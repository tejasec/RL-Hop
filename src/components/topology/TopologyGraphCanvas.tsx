import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeSnapshot } from '../../sim/simulator';
import { QUEUE_CAPACITY, formatEdgeLabel } from '../../sim/topology';
import {
  GraphEdge,
  TOPOLOGY_PRESETS,
  TopologyGraph,
} from '../../sim/topologyPresets';
import { InfoTooltip, useHoverGuidesEnabled } from '../InfoTooltip';
import { StyleConfig } from '../StyleMenu';
import { NodeShapeGroup } from './NodeShapeGroup';
import { QTablePeekPopover } from './QTablePeekPopover';
import {
  HOP_DURATION_MS,
  HighlightedGraphTarget,
  PACKETS_PER_STREAM,
  SPARK_OFFSETS,
  SVG_HEIGHT,
  SVG_WIDTH,
  buildEdgePathD,
  computePacketOnSvgPaths,
  edgeVisualMidpoint,
  isEdgeInPath,
  isTargetEdgeHighlighted,
  isTargetNodeHighlighted,
  nodePosForLayout,
} from './geometry';

export type PlaybackSpeed = 0.5 | 1 | 2;

export interface ShockwaveBurst {
  key: number;
  x: number;
  y: number;
}

export interface ShatterBurst {
  key: number;
  x: number;
  y: number;
}

interface SvgHoverTip {
  text: string;
  left: number;
  top: number;
  above: boolean;
}

interface GraphCanvasProps {
  streamMode: 'both' | 'q' | 'dijkstra';
  label?: string;
  labelTooltip?: string;
  labelAccent?: string;
  topology?: TopologyGraph;
  qPath: string[];
  dijkstraPath: string[];
  failedLinks: string[];
  flappingLinks: string[];
  dijkstraRecomputing: boolean;
  nodes: Record<string, NodeSnapshot>;
  tick: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  styleConfig: StyleConfig;
  isReadingFocus: boolean;
  highlightedTarget: HighlightedGraphTarget;
  selectedNodeId: string | null;
  shockwave: ShockwaveBurst | null;
  shatterBursts: ShatterBurst[];
  onToggleEdge: (edgeId: string) => void;
  onSelectNode: (nodeId: string) => void;
}

export function TopologyGraphCanvas({
  streamMode,
  label,
  labelTooltip,
  labelAccent,
  topology = TOPOLOGY_PRESETS.diamond_8,
  qPath,
  dijkstraPath,
  failedLinks,
  flappingLinks,
  dijkstraRecomputing,
  nodes,
  tick,
  isPlaying,
  speed,
  styleConfig,
  isReadingFocus,
  highlightedTarget,
  selectedNodeId,
  shockwave,
  shatterBursts,
  onToggleEdge,
  onSelectNode,
}: GraphCanvasProps) {
  const uid = useId().replace(/:/g, '');
  const hoverGuidesEnabled = useHoverGuidesEnabled();

  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [svgTip, setSvgTip] = useState<SvgHoverTip | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number } | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const edgePathRefs = useRef<Record<string, SVGPathElement | null>>({});
  const hoverTimerRef = useRef<number | null>(null);

  const qCoreRefs = useRef<Array<SVGCircleElement | null>>([]);
  const qGlowRefs = useRef<Array<SVGCircleElement | null>>([]);
  const qTrailRefs = useRef<Array<SVGLineElement | null>>([]);
  const qGradRefs = useRef<Array<SVGLinearGradientElement | null>>([]);

  const dCoreRefs = useRef<Array<SVGCircleElement | null>>([]);
  const dGlowRefs = useRef<Array<SVGCircleElement | null>>([]);
  const dTrailRefs = useRef<Array<SVGLineElement | null>>([]);
  const dGradRefs = useRef<Array<SVGLinearGradientElement | null>>([]);

  const simElapsedRef = useRef<number>(0);
  const prevTickRef = useRef<number>(tick);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!isPlaying && tick !== prevTickRef.current) {
      simElapsedRef.current += 250;
    }
    prevTickRef.current = tick;
  }, [tick, isPlaying]);

  useEffect(() => {
    if (!hoverGuidesEnabled && hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, [hoverGuidesEnabled]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const scheduleSvgTooltip = (svgX: number, svgY: number, text: string) => {
    if (!hoverGuidesEnabled || !svgRef.current) return;
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      if (!svgRef.current) return;
      const ctm = svgRef.current.getScreenCTM();
      if (!ctm) return;
      const pt = new DOMPoint(svgX, svgY).matrixTransform(ctm);
      const clampedLeft = Math.max(128, Math.min(window.innerWidth - 128, pt.x));
      const above = pt.y > 82;
      setSvgTip({
        text,
        left: clampedLeft,
        top: above ? pt.y - 12 : pt.y + 16,
        above,
      });
    }, 250);
  };

  const clearSvgTooltip = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setSvgTip(null);
  };

  useEffect(() => {
    if (!selectedNodeId || !svgRef.current || !containerRef.current) {
      setPopoverPos(null);
      return;
    }
    const updatePos = () => {
      if (!svgRef.current || !containerRef.current || !selectedNodeId) return;
      const { x, y } = nodePosForLayout(selectedNodeId, styleConfig.layoutPreset, topology);
      const ctm = svgRef.current.getScreenCTM();
      const rect = containerRef.current.getBoundingClientRect();
      if (!ctm) return;
      const pt = new DOMPoint(x, y).matrixTransform(ctm);
      const relX = pt.x - rect.left;
      const relY = pt.y - rect.top;
      setPopoverPos({
        x: Math.max(108, Math.min(rect.width - 108, relX)),
        y:
          relY > rect.height * 0.55
            ? Math.max(10, relY - 128)
            : Math.min(rect.height - 128, relY + 18),
      });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [selectedNodeId, styleConfig.layoutPreset, topology]);

  // Paint packets once on state change; only spin rAF while actively playing and motion allowed
  useEffect(() => {
    const updateStreamPacket = (
      idx: number,
      pt: ReturnType<typeof computePacketOnSvgPaths>,
      coreRefs: React.MutableRefObject<Array<SVGCircleElement | null>>,
      glowRefs: React.MutableRefObject<Array<SVGCircleElement | null>>,
      trailRefs: React.MutableRefObject<Array<SVGLineElement | null>>,
      gradRefs: React.MutableRefObject<Array<SVGLinearGradientElement | null>>,
      glowOpacity: number
    ) => {
      const coreEl = coreRefs.current[idx];
      const glowEl = glowRefs.current[idx];
      const trailEl = trailRefs.current[idx];
      const gradEl = gradRefs.current[idx];

      if (!pt.visible) {
        coreEl?.setAttribute('opacity', '0');
        glowEl?.setAttribute('opacity', '0');
        trailEl?.setAttribute('opacity', '0');
        return;
      }

      const hxStr = pt.hx.toFixed(2);
      const hyStr = pt.hy.toFixed(2);
      const txStr = pt.tx.toFixed(2);
      const tyStr = pt.ty.toFixed(2);

      if (coreEl) {
        coreEl.setAttribute('cx', hxStr);
        coreEl.setAttribute('cy', hyStr);
        coreEl.setAttribute('opacity', '1');
      }
      if (glowEl) {
        glowEl.setAttribute('cx', hxStr);
        glowEl.setAttribute('cy', hyStr);
        glowEl.setAttribute('opacity', String(glowOpacity));
      }
      if (trailEl) {
        trailEl.setAttribute('x1', txStr);
        trailEl.setAttribute('y1', tyStr);
        trailEl.setAttribute('x2', hxStr);
        trailEl.setAttribute('y2', hyStr);
        trailEl.setAttribute('opacity', '1');
      }
      if (gradEl) {
        gradEl.setAttribute('x1', txStr);
        gradEl.setAttribute('y1', tyStr);
        gradEl.setAttribute('x2', hxStr);
        gradEl.setAttribute('y2', hyStr);
      }
    };

    const paintFrame = () => {
      const elapsed = simElapsedRef.current;
      const failedSet = new Set(failedLinks);
      const glowAlpha = styleConfig.calmMode ? 0.42 : 0.85;
      const qCycleMs = Math.max(1, qPath.length - 1) * HOP_DURATION_MS;
      const dCycleMs = Math.max(1, dijkstraPath.length - 1) * HOP_DURATION_MS;
      const qLaneOffset = streamMode === 'both' ? -2.4 : 0;
      const dLaneOffset = streamMode === 'both' ? 2.4 : 0;

      for (let i = 0; i < PACKETS_PER_STREAM; i++) {
        if (streamMode === 'both' || streamMode === 'q') {
          const qPhase = reducedMotion ? 0.5 : (elapsed / qCycleMs + i * 0.5) % 1;
          updateStreamPacket(
            i,
            computePacketOnSvgPaths(
              qPath,
              qPhase,
              qLaneOffset,
              failedSet,
              false,
              edgePathRefs.current,
              styleConfig.layoutPreset,
              topology
            ),
            qCoreRefs,
            qGlowRefs,
            qTrailRefs,
            qGradRefs,
            glowAlpha
          );
        }
        if (streamMode === 'both' || streamMode === 'dijkstra') {
          const dPhase = reducedMotion ? 0.35 : (elapsed / dCycleMs + i * 0.5 + 0.33) % 1;
          updateStreamPacket(
            i,
            computePacketOnSvgPaths(
              dijkstraPath,
              dPhase,
              dLaneOffset,
              failedSet,
              dijkstraRecomputing,
              edgePathRefs.current,
              styleConfig.layoutPreset,
              topology
            ),
            dCoreRefs,
            dGlowRefs,
            dTrailRefs,
            dGradRefs,
            glowAlpha
          );
        }
      }
    };

    paintFrame();

    if (!isPlaying || reducedMotion) {
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();

    const animate = (now: number) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      const dt = Math.max(0, Math.min(100, now - lastNow));
      lastNow = now;
      simElapsedRef.current += dt * speed;
      paintFrame();
      rafId = requestAnimationFrame(animate);
    };

    const handleVisibility = () => {
      if (!document.hidden && rafId === 0) {
        lastNow = performance.now();
        rafId = requestAnimationFrame(animate);
      } else if (document.hidden && rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    if (!document.hidden) {
      rafId = requestAnimationFrame(animate);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId !== 0) cancelAnimationFrame(rafId);
    };
  }, [
    qPath,
    dijkstraPath,
    failedLinks,
    dijkstraRecomputing,
    tick,
    isPlaying,
    speed,
    streamMode,
    styleConfig.layoutPreset,
    styleConfig.calmMode,
    reducedMotion,
    topology,
  ]);

  const failedSet = new Set(failedLinks);
  const flappingSet = new Set(flappingLinks);
  const showQ = streamMode === 'both' || streamMode === 'q';
  const showD = streamMode === 'both' || streamMode === 'dijkstra';

  const selectedTelemetry = selectedNodeId ? nodes[selectedNodeId] : null;
  const activeRouteForPeek = streamMode === 'dijkstra' ? dijkstraPath : qPath;
  const chosenNextHopForSelected = (() => {
    if (!selectedNodeId) return null;
    const idx = activeRouteForPeek.indexOf(selectedNodeId);
    if (idx >= 0 && idx < activeRouteForPeek.length - 1) return activeRouteForPeek[idx + 1];
    return null;
  })();

  const glowFilterId = `packet-glow-${uid}`;
  const edgeGlowId = `edge-glow-${uid}`;

  const directedEdgePathD = (edge: GraphEdge, path: string[]): string => {
    const pFrom = nodePosForLayout(edge.from, styleConfig.layoutPreset, topology);
    const pTo = nodePosForLayout(edge.to, styleConfig.layoutPreset, topology);
    for (let i = 0; i < path.length - 1; i++) {
      if (path[i] === edge.from && path[i + 1] === edge.to) {
        return buildEdgePathD(pFrom, pTo, styleConfig.edgeStyle);
      }
      if (path[i] === edge.to && path[i + 1] === edge.from) {
        return buildEdgePathD(pTo, pFrom, styleConfig.edgeStyle);
      }
    }
    return buildEdgePathD(pFrom, pTo, styleConfig.edgeStyle);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-[210px] lg:min-h-0 w-full flex flex-col items-center justify-center rounded-[8px] topology-dot-grid p-1 border border-[#262624]/60"
    >
      {label && (
        <div className="w-full flex items-center justify-between px-2 pt-1">
          <InfoTooltip text={labelTooltip ?? label}>
            <span
              className="font-mono text-[0.625rem] font-semibold tracking-wider uppercase cursor-help"
              style={{ color: labelAccent }}
            >
              {label}
            </span>
          </InfoTooltip>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        className="w-full h-full min-h-[190px] lg:min-h-0 overflow-visible select-none"
        role="img"
        aria-label={label ? `${label} topology` : `${topology.name} network topology`}
      >
        <defs>
          <filter id={glowFilterId} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur
              stdDeviation={styleConfig.calmMode ? '1.4' : '2.5'}
              result="blur"
            />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <filter id={edgeGlowId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={styleConfig.calmMode ? '1.0' : '1.6'} />
          </filter>

          {showQ &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <linearGradient
                key={`q-grad-${idx}`}
                id={`q-trail-grad-${uid}-${idx}`}
                ref={(el) => {
                  qGradRefs.current[idx] = el;
                }}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#4A9EFF" stopOpacity="0" />
                <stop offset="100%" stopColor="#4A9EFF" stopOpacity="0.88" />
              </linearGradient>
            ))}

          {showD &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <linearGradient
                key={`d-grad-${idx}`}
                id={`d-trail-grad-${uid}-${idx}`}
                ref={(el) => {
                  dGradRefs.current[idx] = el;
                }}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#EB5757" stopOpacity="0" />
                <stop offset="100%" stopColor="#EB5757" stopOpacity="0.88" />
              </linearGradient>
            ))}
        </defs>

        {topology.edges.map((edge) => {
          const p1 = nodePosForLayout(edge.from, styleConfig.layoutPreset, topology);
          const p2 = nodePosForLayout(edge.to, styleConfig.layoutPreset, topology);
          const pathD = buildEdgePathD(p1, p2, styleConfig.edgeStyle);
          const midPt = edgeVisualMidpoint(p1, p2, styleConfig.edgeStyle);

          const isFailed = failedSet.has(edge.id);
          const isFlapping = flappingSet.has(edge.id);
          const isHovered = hoveredEdgeId === edge.id;
          const isSyncedHighlight = isTargetEdgeHighlighted(
            edge.id,
            highlightedTarget,
            topology
          );

          const inQ = showQ && !isFailed && isEdgeInPath(edge.id, qPath, topology);
          const inD = showD && !isFailed && isEdgeInPath(edge.id, dijkstraPath, topology);

          const baseStrokeColor = isSyncedHighlight
            ? '#F0F0EC'
            : isFailed
              ? '#EB5757'
              : isHovered
                ? '#787872'
                : '#2C2C29';

          const baseStrokeWidth = isSyncedHighlight ? 2.8 : isHovered ? 2.5 : 1.5;
          const edgeStateWord = isFlapping ? 'flapping' : isFailed ? 'down' : 'up';
          const edgeTooltipText = `Link ${formatEdgeLabel(edge.id)} (${edge.baseDelayMs} ms · ${edgeStateWord}) — Click to sever or restore link`;

          return (
            <g key={edge.id}>
              {isSyncedHighlight && (
                <path
                  d={pathD}
                  fill="none"
                  stroke="#4A9EFF"
                  strokeWidth={4.5}
                  strokeOpacity={0.55}
                  filter={`url(#${edgeGlowId})`}
                  strokeLinecap="round"
                />
              )}

              {inQ && (
                <path
                  d={
                    styleConfig.edgeStyle === 'flow'
                      ? directedEdgePathD(edge, qPath)
                      : pathD
                  }
                  fill="none"
                  stroke="#4A9EFF"
                  strokeWidth={styleConfig.edgeStyle === 'flow' ? 2.2 : 2.5}
                  strokeOpacity={styleConfig.calmMode ? 0.28 : 0.45}
                  strokeDasharray={styleConfig.edgeStyle === 'flow' ? '5 3' : undefined}
                  filter={styleConfig.edgeStyle === 'flow' ? undefined : `url(#${edgeGlowId})`}
                  strokeLinecap="round"
                  className={
                    styleConfig.edgeStyle === 'flow' ? 'animate-flow-dash' : undefined
                  }
                />
              )}

              {inD && (
                <path
                  d={
                    styleConfig.edgeStyle === 'flow'
                      ? directedEdgePathD(edge, dijkstraPath)
                      : pathD
                  }
                  fill="none"
                  stroke="#EB5757"
                  strokeWidth={styleConfig.edgeStyle === 'flow' ? 2.0 : 2.5}
                  strokeOpacity={styleConfig.calmMode ? 0.28 : 0.45}
                  strokeDasharray={styleConfig.edgeStyle === 'flow' ? '5 3' : undefined}
                  filter={styleConfig.edgeStyle === 'flow' ? undefined : `url(#${edgeGlowId})`}
                  strokeLinecap="round"
                  className={
                    styleConfig.edgeStyle === 'flow' ? 'animate-flow-dash' : undefined
                  }
                />
              )}

              {isFlapping && (
                <path
                  d={pathD}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth={3.2}
                  strokeLinecap="round"
                  className={
                    styleConfig.calmMode
                      ? 'pointer-events-none opacity-65'
                      : 'animate-flap-pulse pointer-events-none'
                  }
                />
              )}

              <path
                ref={(el) => {
                  edgePathRefs.current[edge.id] = el;
                }}
                d={pathD}
                fill="none"
                stroke={baseStrokeColor}
                strokeWidth={baseStrokeWidth}
                strokeDasharray={isFailed ? '4 4' : undefined}
                strokeOpacity={isFailed ? 0.85 : 1}
                strokeLinecap="round"
                className="transition-[stroke,stroke-width] duration-100"
              />

              {isFailed && (
                <g aria-label={`Link ${edge.id} failed`}>
                  <circle
                    cx={midPt.x}
                    cy={midPt.y}
                    r={7}
                    fill="#181817"
                    stroke="#EB5757"
                    strokeWidth={1.1}
                  />
                  <line
                    x1={midPt.x - 2.6}
                    y1={midPt.y - 2.6}
                    x2={midPt.x + 2.6}
                    y2={midPt.y + 2.6}
                    stroke="#EB5757"
                    strokeWidth={1.35}
                    strokeLinecap="round"
                  />
                  <line
                    x1={midPt.x + 2.6}
                    y1={midPt.y - 2.6}
                    x2={midPt.x - 2.6}
                    y2={midPt.y + 2.6}
                    stroke="#EB5757"
                    strokeWidth={1.35}
                    strokeLinecap="round"
                  />
                </g>
              )}

              <path
                d={pathD}
                fill="none"
                stroke="transparent"
                strokeWidth={14}
                className="cursor-crosshair focus-visible:stroke-[#4A9EFF]/40 focus-visible:outline-none"
                onMouseEnter={() => {
                  setHoveredEdgeId(edge.id);
                  scheduleSvgTooltip(midPt.x, midPt.y, edgeTooltipText);
                }}
                onMouseLeave={() => {
                  setHoveredEdgeId(null);
                  clearSvgTooltip();
                }}
                onFocus={() => {
                  setHoveredEdgeId(edge.id);
                  scheduleSvgTooltip(midPt.x, midPt.y, edgeTooltipText);
                }}
                onBlur={() => {
                  setHoveredEdgeId(null);
                  clearSvgTooltip();
                }}
                onClick={() => {
                  clearSvgTooltip();
                  onToggleEdge(edge.id);
                }}
                role="button"
                tabIndex={0}
                aria-label={`${isFailed ? 'Restore' : 'Fail'} link ${edge.from} to ${edge.to}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleEdge(edge.id);
                  }
                }}
              />
            </g>
          );
        })}

        {shockwave && !reducedMotion && (
          <circle
            key={`shock-${shockwave.key}`}
            cx={shockwave.x}
            cy={shockwave.y}
            r={2}
            fill="none"
            stroke="#EB5757"
            className="pointer-events-none animate-link-shockwave"
          />
        )}

        <g
          className="pointer-events-none"
          style={{
            opacity: isReadingFocus ? 0.35 : 1,
            transition: 'opacity 200ms ease',
          }}
        >
          {showQ &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <g key={`q-pkt-grp-${idx}`}>
                <line
                  ref={(el) => {
                    qTrailRefs.current[idx] = el;
                  }}
                  stroke={`url(#q-trail-grad-${uid}-${idx})`}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    qGlowRefs.current[idx] = el;
                  }}
                  r={2.4}
                  fill="#4A9EFF"
                  filter={styleConfig.showTrailsAndGlow ? `url(#${glowFilterId})` : undefined}
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    qCoreRefs.current[idx] = el;
                  }}
                  r={1.75}
                  fill="#EAF4FF"
                  opacity={0}
                />
              </g>
            ))}

          {showD &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <g key={`d-pkt-grp-${idx}`}>
                <line
                  ref={(el) => {
                    dTrailRefs.current[idx] = el;
                  }}
                  stroke={`url(#d-trail-grad-${uid}-${idx})`}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    dGlowRefs.current[idx] = el;
                  }}
                  r={2.4}
                  fill="#EB5757"
                  filter={styleConfig.showTrailsAndGlow ? `url(#${glowFilterId})` : undefined}
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    dCoreRefs.current[idx] = el;
                  }}
                  r={1.75}
                  fill="#FFECEC"
                  opacity={0}
                />
              </g>
            ))}
        </g>

        {showD &&
          !reducedMotion &&
          shatterBursts.map((burst) => (
            <g
              key={`shatter-${burst.key}`}
              transform={`translate(${burst.x}, ${burst.y})`}
              className="pointer-events-none"
            >
              {SPARK_OFFSETS.map((sp, i) => (
                <circle
                  key={i}
                  cx={0}
                  cy={0}
                  r={1.3}
                  fill="#EB5757"
                  className="animate-packet-spark"
                  style={
                    {
                      '--spark-dx': sp.dx,
                      '--spark-dy': sp.dy,
                    } as React.CSSProperties
                  }
                />
              ))}
            </g>
          ))}

        {topology.nodes.map((node) => {
          const { x, y } = nodePosForLayout(node.id, styleConfig.layoutPreset, topology);
          const telemetry = nodes[node.id];
          const bucket = telemetry?.bucket ?? 'empty';
          const qLen = telemetry?.queueLen ?? 0;
          const isSelected = selectedNodeId === node.id;
          const isSyncedNode = isTargetNodeHighlighted(node.id, highlightedTarget);

          let activeSegments = 0;
          let arcColor = '#2E2E2C';
          if (bucket === 'low') {
            activeSegments = 1;
            arcColor = '#3FB950';
          } else if (bucket === 'med') {
            activeSegments = 2;
            arcColor = '#F59E0B';
          } else if (bucket === 'high') {
            activeSegments = 3;
            arcColor = '#EB5757';
          }

          const nodeStroke = isSyncedNode
            ? '#F0F0EC'
            : isSelected
              ? '#4A9EFF'
              : bucket === 'high'
                ? '#EB5757'
                : bucket === 'med'
                  ? '#F59E0B'
                  : bucket === 'low'
                    ? '#3FB950'
                    : '#4C4C48';

          const nodeTooltipText = `Router ${node.id} · queue ${qLen}/${QUEUE_CAPACITY} (${bucket}) — Click to inspect local Q-table values`;

          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`Inspect router ${node.id} Q-table`}
              className="cursor-pointer focus-visible:outline-none"
              onMouseEnter={() => scheduleSvgTooltip(x, y, nodeTooltipText)}
              onMouseLeave={clearSvgTooltip}
              onFocus={() => scheduleSvgTooltip(x, y, nodeTooltipText)}
              onBlur={clearSvgTooltip}
              onClick={() => {
                clearSvgTooltip();
                onSelectNode(node.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode(node.id);
                }
              }}
            >
              <NodeShapeGroup
                shape={styleConfig.nodeShape}
                x={x}
                y={y}
                activeSegments={activeSegments}
                arcColor={arcColor}
                nodeStroke={nodeStroke}
                isSelected={isSelected}
                isSyncedNode={isSyncedNode}
                isHighAndAnimated={!styleConfig.calmMode && !reducedMotion && bucket === 'high'}
              />

              <text
                x={x}
                y={y}
                fill="#E4E4DF"
                fontSize={node.label.length > 2 ? 6.2 : node.label.length > 1 ? 7.2 : 9}
                fontWeight={500}
                textAnchor="middle"
                dominantBaseline="central"
                className="font-mono pointer-events-none"
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>

      {hoverGuidesEnabled &&
        svgTip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-[100] max-w-[240px] rounded-[6px] bg-[#141413] border border-[#3C3C39] px-2.5 py-1.5 text-[0.6875rem] leading-[1.35] text-[#E8E6E1] shadow-xl"
            style={{
              left: `${svgTip.left}px`,
              top: `${svgTip.top}px`,
              transform: svgTip.above
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
            }}
          >
            {svgTip.text}
          </div>,
          document.body
        )}

      {selectedNodeId && selectedTelemetry && popoverPos && (
        <QTablePeekPopover
          selectedNodeId={selectedNodeId}
          topology={topology}
          telemetry={selectedTelemetry}
          popoverPos={popoverPos}
          failedSet={failedSet}
          chosenNextHop={chosenNextHopForSelected}
          onClose={() => onSelectNode(selectedNodeId)}
        />
      )}
    </div>
  );
}

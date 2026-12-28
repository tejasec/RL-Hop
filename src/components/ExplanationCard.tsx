import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_EXPLANATION } from '../sim/explainer';
import { NodeId, normalizeLinkId } from '../sim/topology';
import { InfoTooltip } from './InfoTooltip';
import { HighlightedGraphTarget } from './TopologyCard';

export interface DecisionFeedEntry {
  id: number;
  elapsedMs: number;
  tag: string;
  text: string;
  scenarioKey: string;
  isFlapPinned?: boolean;
}

interface ExplanationCardProps {
  entries: DecisionFeedEntry[];
  latencyDeltaMs?: number | null;
  onHighlightTarget: (target: HighlightedGraphTarget) => void;
  onHoverCardChange: (hovering: boolean) => void;
}

interface TokenSegment {
  text: string;
  colorClass?: string;
  chipTarget?: HighlightedGraphTarget;
}

const MAX_PREVIOUS_ENTRIES = 8;

const TOKEN_PATTERN =
  /([SABCDEFGT](?:\s*→\s*[SABCDEFGT])+|[SABCDEFGT]→[SABCDEFGT]|[SABCDEFGT]–[SABCDEFGT]|-\d+\s*ms|\b0\s+(?:packet\s+)?drops\b|\b[1-9]\d*\s+drops\b|\b\d+\s+lost\b|-\d+(?:\.\d+)?\s+drop\s+penalty|\b[23]x\b|\b[SABCDEFGT]\b)/g;

function formatElapsedTimestamp(elapsedMs: number): string {
  const totalSec = elapsedMs / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}

function classifySegment(token: string): {
  colorClass?: string;
  chipTarget?: HighlightedGraphTarget;
} {
  if (/^[SABCDEFGT](?:\s*→\s*[SABCDEFGT])+$/.test(token) || /^[SABCDEFGT]→[SABCDEFGT]$/.test(token)) {
    const nodes = token
      .split('→')
      .map((s) => s.trim())
      .filter(Boolean) as NodeId[];
    return {
      colorClass:
        'inline-block px-1 py-0.2 rounded-[3px] bg-[#4A9EFF]/12 border border-[#4A9EFF]/35 text-[#4A9EFF] font-medium hover:bg-[#4A9EFF]/25 cursor-pointer transition-colors',
      chipTarget: { type: 'route', nodes },
    };
  }

  if (/^[SABCDEFGT]–[SABCDEFGT]$/.test(token)) {
    try {
      const edgeId = normalizeLinkId(token);
      return {
        colorClass:
          'inline-block px-1 py-0.2 rounded-[3px] bg-[#EB5757]/12 border border-[#EB5757]/35 text-[#EB5757] font-medium hover:bg-[#EB5757]/25 cursor-pointer transition-colors',
        chipTarget: { type: 'edge', edgeId },
      };
    } catch {
      return { colorClass: 'text-[#EB5757] font-medium' };
    }
  }

  if (/^[SABCDEFGT]$/.test(token)) {
    return {
      colorClass:
        'inline-block px-1 rounded-[3px] bg-[#2C2C29] border border-[#3E3E3A] text-[#F0F0EC] font-medium hover:border-[#4A9EFF] hover:text-[#4A9EFF] cursor-pointer transition-colors',
      chipTarget: { type: 'node', nodeId: token as NodeId },
    };
  }

  if (
    /^\d+\s+lost$/.test(token) ||
    /^[1-9]\d*\s+drops$/.test(token) ||
    /^-\d+(?:\.\d+)?\s+drop\s+penalty$/.test(token)
  ) {
    return { colorClass: 'text-[#EB5757] font-medium' };
  }
  if (/^[23]x$/.test(token)) {
    return { colorClass: 'text-[#F59E0B] font-medium' };
  }
  if (/^-\d+\s*ms$/.test(token) || /^0\s+(?:packet\s+)?drops$/.test(token)) {
    return { colorClass: 'text-[#3FB950] font-medium' };
  }
  return {};
}

function tokenizeExplanation(input: string): TokenSegment[] {
  const segments: TokenSegment[] = [];
  let lastIndex = 0;

  for (const match of input.matchAll(TOKEN_PATTERN)) {
    const idx = match.index ?? 0;
    const token = match[0];
    if (idx > lastIndex) {
      segments.push({ text: input.slice(lastIndex, idx) });
    }
    const { colorClass, chipTarget } = classifySegment(token);
    segments.push({
      text: token,
      colorClass,
      chipTarget,
    });
    lastIndex = idx + token.length;
  }

  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex) });
  }

  return segments;
}

function sliceSegments(segments: TokenSegment[], charLimit: number): TokenSegment[] {
  const out: TokenSegment[] = [];
  let remaining = charLimit;

  for (const seg of segments) {
    if (remaining <= 0) break;
    if (seg.text.length <= remaining) {
      out.push(seg);
      remaining -= seg.text.length;
    } else {
      out.push({
        text: seg.text.slice(0, remaining),
        colorClass: seg.colorClass,
        chipTarget: seg.chipTarget,
      });
      remaining = 0;
    }
  }

  return out;
}

function InteractiveExplanationText({
  text,
  charLimit,
  showCursor,
  onHighlightTarget,
}: {
  text: string;
  charLimit?: number;
  showCursor?: boolean;
  onHighlightTarget: (target: HighlightedGraphTarget) => void;
}) {
  const segments = useMemo(() => {
    const all = tokenizeExplanation(text);
    return charLimit !== undefined ? sliceSegments(all, charLimit) : all;
  }, [text, charLimit]);

  return (
    <>
      {segments.map((seg, i) => {
        if (seg.chipTarget) {
          return (
            <span
              key={i}
              tabIndex={0}
              className={seg.colorClass}
              onMouseEnter={() => onHighlightTarget(seg.chipTarget!)}
              onMouseLeave={() => onHighlightTarget(null)}
              onFocus={() => onHighlightTarget(seg.chipTarget!)}
              onBlur={() => onHighlightTarget(null)}
            >
              {seg.text}
            </span>
          );
        }
        return (
          <Fragment key={i}>
            {seg.colorClass ? <span className={seg.colorClass}>{seg.text}</span> : seg.text}
          </Fragment>
        );
      })}
      {showCursor && <span className="terminal-cursor" aria-hidden="true" />}
    </>
  );
}

export function ExplanationCard({
  entries,
  latencyDeltaMs = null,
  onHighlightTarget,
  onHoverCardChange,
}: ExplanationCardProps) {
  const latestEntry = entries[0] ?? {
    id: 0,
    elapsedMs: 0,
    tag: 'NOMINAL',
    text: DEFAULT_EXPLANATION,
    scenarioKey: 'init',
  };
  const historyEntries = entries.slice(1, 1 + MAX_PREVIOUS_ENTRIES);

  const isInitialMount = useRef(true);
  const [displayedCount, setDisplayedCount] = useState<number>(latestEntry.text.length);
  const [streamDone, setStreamDone] = useState<boolean>(true);
  const latestTextRef = useRef(latestEntry.text);
  useEffect(() => {
    latestTextRef.current = latestEntry.text;
  }, [latestEntry.text]);

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      setDisplayedCount(latestTextRef.current.length);
      setStreamDone(true);
      return;
    }

    let index = 0;
    setDisplayedCount(0);
    setStreamDone(false);

    const intervalId = window.setInterval(() => {
      index += 1;
      const targetLen = latestTextRef.current.length;
      if (index >= targetLen) {
        setDisplayedCount(targetLen);
        setStreamDone(true);
        window.clearInterval(intervalId);
      } else {
        setDisplayedCount(index);
      }
    }, 28);

    return () => window.clearInterval(intervalId);
  }, [latestEntry.id]);

  const handleFinishReveal = () => {
    if (!streamDone) {
      setDisplayedCount(latestEntry.text.length);
      setStreamDone(true);
    }
  };

  const visibleCount = streamDone
    ? latestEntry.text.length
    : Math.min(displayedCount, latestEntry.text.length);

  return (
    <section
      aria-label="AI routing explanation"
      onClick={handleFinishReveal}
      onMouseEnter={() => onHoverCardChange(true)}
      onMouseLeave={() => onHoverCardChange(false)}
      className="flex flex-col gap-[10px] h-full min-h-[220px] lg:min-h-0 bg-[#181817] border border-[#2E2E2C] rounded-[10px] px-4 py-[12px] specular-surface cursor-pointer"
    >
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <InfoTooltip text="Deterministic local state analyzer running 100% in-browser with zero external API keys.">
            <span className="inline-flex items-center gap-2 cursor-help">
              <span className="inline-flex items-center justify-center bg-[#E8E6E1] text-[#1A1A18] text-[0.6875rem] font-bold lowercase px-[6px] py-[2px] rounded-[4px] leading-none">
                ai
              </span>
              <h2 className="text-[0.84375rem] font-semibold text-[#F0F0EC] leading-tight">
                why it rerouted
              </h2>
            </span>
          </InfoTooltip>
          {!streamDone && (
            <span className="font-mono text-[0.625rem] text-[#8E8E89]">
              click to reveal
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {latencyDeltaMs !== null && latencyDeltaMs < 0 && (
            <span className="font-mono text-[0.6875rem] font-medium px-2 py-0.5 rounded-[4px] bg-[#3FB950]/10 border border-[#3FB950]/30 text-[#3FB950] tabular-nums">
              {latencyDeltaMs} ms vs dijkstra
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Timestamped Decision Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-2">
        {/* Newest / Pinned Event Entry */}
        <article className="rounded-[7px] bg-[#20201E]/85 border border-[#2E2E2C] p-2.5">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span
              className={`font-mono text-[0.65625rem] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-[3px] ${
                latestEntry.isFlapPinned
                  ? 'bg-[#F59E0B]/18 text-[#F59E0B]'
                  : 'bg-[#4A9EFF]/15 text-[#4A9EFF]'
              }`}
            >
              {latestEntry.tag}
            </span>
            <span className="font-mono text-[0.65625rem] text-[#8E8E89] tabular-nums">
              {formatElapsedTimestamp(latestEntry.elapsedMs)}
            </span>
          </div>
          <p className="font-mono text-[0.75rem] font-normal leading-[1.6] text-[#C8C8C3]">
            <InteractiveExplanationText
              text={latestEntry.text}
              charLimit={visibleCount}
              showCursor
              onHighlightTarget={onHighlightTarget}
            />
          </p>
        </article>

        {/* Up to 8 Previous Compact Events */}
        {historyEntries.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {historyEntries.map((entry) => (
              <article
                key={entry.id}
                className="rounded-[6px] bg-[#1B1B19] border border-[#262624] px-2.5 py-2 opacity-75 hover:opacity-100 transition-opacity"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono text-[0.625rem] font-medium uppercase tracking-wide text-[#9A9A95]">
                    {entry.tag}
                  </span>
                  <span className="font-mono text-[0.625rem] text-[#787872] tabular-nums">
                    {formatElapsedTimestamp(entry.elapsedMs)}
                  </span>
                </div>
                <p className="font-mono text-[0.6875rem] leading-[1.5] text-[#9A9A95]">
                  <InteractiveExplanationText
                    text={entry.text}
                    onHighlightTarget={onHighlightTarget}
                  />
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

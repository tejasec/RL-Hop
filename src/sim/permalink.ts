import { RoutingAlgorithmId, isValidAlgorithmId } from './algorithms';
import { AgentAblations, AgentHyperparams, RewardWeights } from './qAgent';
import { normalizeLinkId } from './topology';

export interface ScenarioPermalinkPayload {
  slotA?: RoutingAlgorithmId;
  slotB?: RoutingAlgorithmId;
  failedLinks?: string[];
  congestionMultiplier?: 1 | 3;
  weights?: RewardWeights;
  hyperparams?: AgentHyperparams;
  ablations?: AgentAblations;
  spfMs?: number;
  flapIntervalTicks?: number;
}

const HASH_PREFIX = '#s=';

function finiteInRange(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

export function encodeScenarioHash(payload: ScenarioPermalinkPayload): string {
  return `${HASH_PREFIX}${encodeURIComponent(JSON.stringify(payload))}`;
}

export function decodeScenarioHash(hash: string): ScenarioPermalinkPayload | null {
  if (!hash || !hash.startsWith(HASH_PREFIX)) return null;
  try {
    const raw = JSON.parse(decodeURIComponent(hash.slice(HASH_PREFIX.length)));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const out: ScenarioPermalinkPayload = {};

    if (isValidAlgorithmId(obj.slotA)) out.slotA = obj.slotA;
    if (isValidAlgorithmId(obj.slotB)) out.slotB = obj.slotB;

    if (Array.isArray(obj.failedLinks)) {
      const safeLinks: string[] = [];
      for (const link of obj.failedLinks.slice(0, 13)) {
        if (typeof link !== 'string') continue;
        try {
          safeLinks.push(normalizeLinkId(link));
        } catch {
          // Ignore invalid link IDs
        }
      }
      out.failedLinks = Array.from(new Set(safeLinks));
    }

    if (obj.congestionMultiplier === 1 || obj.congestionMultiplier === 3) {
      out.congestionMultiplier = obj.congestionMultiplier;
    }

    if (obj.weights && typeof obj.weights === 'object' && !Array.isArray(obj.weights)) {
      const w = obj.weights as Record<string, unknown>;
      const deliver = finiteInRange(w.deliver, 0, 50);
      const latency = finiteInRange(w.latency, 0, 50);
      const drop = finiteInRange(w.drop, 0, 200);
      const queue = finiteInRange(w.queue, 0, 20);
      if (
        deliver !== undefined &&
        latency !== undefined &&
        drop !== undefined &&
        queue !== undefined
      ) {
        out.weights = { deliver, latency, drop, queue };
      }
    }

    if (
      obj.hyperparams &&
      typeof obj.hyperparams === 'object' &&
      !Array.isArray(obj.hyperparams)
    ) {
      const h = obj.hyperparams as Record<string, unknown>;
      const alpha = finiteInRange(h.alpha, 0.01, 1);
      const gamma = finiteInRange(h.gamma, 0, 0.99);
      const epsilonStart = finiteInRange(h.epsilonStart, 0, 1);
      const epsilonEnd = finiteInRange(h.epsilonEnd, 0, 1);
      const episodes = finiteInRange(h.episodes, 0, 10000);
      const seed = finiteInRange(h.seed, 0, 1_000_000);
      if (
        alpha !== undefined &&
        gamma !== undefined &&
        epsilonStart !== undefined &&
        epsilonEnd !== undefined &&
        episodes !== undefined &&
        seed !== undefined
      ) {
        out.hyperparams = {
          alpha,
          gamma,
          epsilonStart,
          epsilonEnd,
          episodes: Math.round(episodes),
          seed: Math.round(seed),
        };
      }
    }

    if (obj.ablations && typeof obj.ablations === 'object' && !Array.isArray(obj.ablations)) {
      const a = obj.ablations as Record<string, unknown>;
      if (
        typeof a.useQueueObs === 'boolean' &&
        typeof a.useRttObs === 'boolean' &&
        typeof a.usePriorShaping === 'boolean' &&
        typeof a.useLoopGuard === 'boolean'
      ) {
        out.ablations = {
          useQueueObs: a.useQueueObs,
          useRttObs: a.useRttObs,
          usePriorShaping: a.usePriorShaping,
          useLoopGuard: a.useLoopGuard,
        };
      }
    }

    const spfMs = finiteInRange(obj.spfMs, 250, 15000);
    if (spfMs !== undefined) out.spfMs = Math.round(spfMs);

    const flapIntervalTicks = finiteInRange(obj.flapIntervalTicks, 2, 40);
    if (flapIntervalTicks !== undefined) out.flapIntervalTicks = Math.round(flapIntervalTicks);

    return out;
  } catch {
    return null;
  }
}

import { BenchmarkSuiteInput, BenchmarkSuiteReport, runBenchmarkSuite } from './benchmarks';
import {
  AgentAblations,
  AgentHyperparams,
  QTable,
  RewardWeights,
  TrainingTelemetry,
  trainAgentTable,
} from './qAgent';
import type { WorkerRequest, WorkerResponse } from './worker';

export interface TrainWorkerResult {
  qTable: QTable;
  sarsaTable: QTable;
  telemetry: TrainingTelemetry;
  viaWorker: boolean;
}

let sharedWorker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (val: WorkerResponse) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    });
    sharedWorker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg);
      }
    };
    sharedWorker.onerror = (err) => {
      for (const entry of pending.values()) {
        entry.reject(new Error(err.message || 'Web Worker error'));
      }
      pending.clear();
      sharedWorker = null;
    };
  }
  return sharedWorker;
}

function sendRequest(req: WorkerRequest): Promise<WorkerResponse> {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Worker unavailable'));
  }
  return new Promise((resolve, reject) => {
    pending.set(req.id, { resolve, reject });
    worker.postMessage(req);
  });
}

export async function trainInWorker(
  weights: RewardWeights,
  hyperparams: AgentHyperparams,
  ablations: AgentAblations
): Promise<TrainWorkerResult> {
  try {
    const id = nextId++;
    const res = await sendRequest({ id, type: 'train', weights, hyperparams, ablations });
    if (res.type === 'train_done') {
      return {
        qTable: res.qTable,
        sarsaTable: res.sarsaTable,
        telemetry: res.telemetry,
        viaWorker: true,
      };
    }
    throw new Error('Unexpected worker response');
  } catch {
    const qRes = trainAgentTable(weights, hyperparams, ablations, 'q');
    const sarsaRes = trainAgentTable(weights, hyperparams, ablations, 'sarsa');
    return {
      qTable: qRes.qTable,
      sarsaTable: sarsaRes.qTable,
      telemetry: qRes.telemetry,
      viaWorker: false,
    };
  }
}

export async function runBenchmarkInWorker(
  input: BenchmarkSuiteInput
): Promise<{ report: BenchmarkSuiteReport; viaWorker: boolean }> {
  try {
    const id = nextId++;
    const res = await sendRequest({ id, type: 'benchmark', input });
    if (res.type === 'benchmark_done') {
      return { report: res.report, viaWorker: true };
    }
    throw new Error('Unexpected worker response');
  } catch {
    return { report: runBenchmarkSuite(input), viaWorker: false };
  }
}

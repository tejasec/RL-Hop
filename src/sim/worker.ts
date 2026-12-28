import { BenchmarkSuiteInput, BenchmarkSuiteReport, runBenchmarkSuite } from './benchmarks';
import {
  AgentAblations,
  AgentHyperparams,
  QTable,
  RewardWeights,
  TrainingTelemetry,
  trainAgentTable,
} from './qAgent';

export type WorkerRequest =
  | {
      id: number;
      type: 'train';
      weights: RewardWeights;
      hyperparams: AgentHyperparams;
      ablations: AgentAblations;
    }
  | {
      id: number;
      type: 'benchmark';
      input: BenchmarkSuiteInput;
    };

export type WorkerResponse =
  | {
      id: number;
      type: 'train_done';
      qTable: QTable;
      sarsaTable: QTable;
      telemetry: TrainingTelemetry;
    }
  | {
      id: number;
      type: 'benchmark_done';
      report: BenchmarkSuiteReport;
    }
  | {
      id: number;
      type: 'error';
      message: string;
    };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'train') {
      const qRes = trainAgentTable(msg.weights, msg.hyperparams, msg.ablations, 'q');
      const sarsaRes = trainAgentTable(msg.weights, msg.hyperparams, msg.ablations, 'sarsa');
      const out: WorkerResponse = {
        id: msg.id,
        type: 'train_done',
        qTable: qRes.qTable,
        sarsaTable: sarsaRes.qTable,
        telemetry: qRes.telemetry,
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === 'benchmark') {
      const report = runBenchmarkSuite(msg.input);
      const out: WorkerResponse = {
        id: msg.id,
        type: 'benchmark_done',
        report,
      };
      self.postMessage(out);
    }
  } catch (err) {
    const out: WorkerResponse = {
      id: msg.id,
      type: 'error',
      message: err instanceof Error ? err.message : 'Worker execution failed',
    };
    self.postMessage(out);
  }
};

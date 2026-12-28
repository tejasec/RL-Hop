import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BenchmarkSuiteTab } from '../BenchmarkSuiteTab';
import { LearningCurvesPanel } from '../LearningCurvesPanel';
import { TopologyLabTab } from '../TopologyLabTab';
import { DEFAULT_DQN_WEIGHTS } from '../../sim/dqnAgent';
import { createSimulation } from '../../sim/simulator';

describe('Phase 2 drawer tabs', () => {
  it('switches topology presets, validates custom JSON, and loads DQN weights', () => {
    const sim = createSimulation();
    const onSelectPreset = vi.fn();
    const onApplyCustomTopology = vi.fn();
    const onSetBrownoutLoss = vi.fn();
    const onImportDqnWeights = vi.fn();

    render(
      <TopologyLabTab
        snapshot={sim.state}
        onSelectPreset={onSelectPreset}
        onApplyCustomTopology={onApplyCustomTopology}
        onSetBrownoutLoss={onSetBrownoutLoss}
        onImportDqnWeights={onImportDqnWeights}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Abilene Backbone/i }));
    expect(onSelectPreset).toHaveBeenCalledWith('abilene_11');
    expect(screen.getByText(/Loaded Abilene Backbone/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Brownout loss rate'), {
      target: { value: '20' },
    });
    expect(onSetBrownoutLoss).toHaveBeenCalledWith(0.2);

    const graphBox = screen.getByLabelText('Custom topology JSON');
    fireEvent.change(graphBox, { target: { value: '{broken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Graph' }));
    expect(screen.getByText(/Invalid JSON syntax/i)).toBeInTheDocument();
    expect(onApplyCustomTopology).not.toHaveBeenCalled();

    const dqnBox = screen.getByLabelText('DQN weights JSON');
    fireEvent.change(dqnBox, { target: { value: '{"inputDim": 2}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Weights' }));
    expect(screen.getByText(/Invalid DQN weights JSON/i)).toBeInTheDocument();

    fireEvent.change(dqnBox, { target: { value: JSON.stringify(DEFAULT_DQN_WEIGHTS) } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Weights' }));
    expect(onImportDqnWeights).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Loaded DQN weights/i)).toBeInTheDocument();
  });

  it('renders empty and populated learning curves with policy diff', () => {
    const { rerender } = render(
      <LearningCurvesPanel
        telemetry={{
          points: [],
          totalStates: 0,
          visitedStates: 0,
          coveragePct: 0,
          durationMs: 0,
        }}
        policyDiff={null}
      />
    );
    expect(screen.getByText(/No training episodes run yet/i)).toBeInTheDocument();

    const sim = createSimulation();
    rerender(
      <LearningCurvesPanel
        telemetry={sim.state.trainingTelemetry}
        policyDiff={{
          changedCount: 1,
          scenarios: [
            {
              label: 'Fail D–T',
              beforeRoute: ['S', 'B', 'D', 'T'],
              afterRoute: ['S', 'B', 'E', 'T'],
              changed: true,
            },
          ],
        }}
      />
    );
    expect(screen.getByText('Avg Episode Return')).toBeInTheDocument();
    expect(screen.getByText('1/1 routes changed')).toBeInTheDocument();
  });

  it('runs BenchmarkSuiteTab and renders scenario tables with HELD-OUT badge', async () => {
    const sim = createSimulation();
    render(<BenchmarkSuiteTab snapshot={sim.state} />);

    fireEvent.change(screen.getByLabelText('Benchmark seed count'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run Suite' }));

    await waitFor(
      () => {
        expect(screen.getByText(/Completed 3 seeds/i)).toBeInTheDocument();
      },
      { timeout: 10000 }
    );
    expect(screen.getByText('HELD-OUT', { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeInTheDocument();
  });
});

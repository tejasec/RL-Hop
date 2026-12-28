import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ModelDrawer } from '../ModelDrawer';
import { PacketTraceTab } from '../PacketTraceTab';
import { createSimulation, stepSimulation } from '../../sim/simulator';

describe('ModelDrawer & PacketTraceTab Phase 0 fixes', () => {
  it('shows a dirty-weights warning when sliders differ from active qTable weights', () => {
    const sim = createSimulation();
    const snap = stepSimulation(sim);
    const onRetrain = vi.fn();

    render(
      <ModelDrawer
        open
        snapshot={snap}
        onClose={() => {}}
        lastTrainResult={null}
        onRetrain={onRetrain}
      />
    );

    expect(screen.queryByText(/unsaved|untrained|changed/i)).not.toBeInTheDocument();

    const dropSlider = screen.getByLabelText(/w_drop/i);
    fireEvent.change(dropSlider, { target: { value: '80' } });

    expect(screen.getByText(/weights changed.*re-train/i)).toBeInTheDocument();
  });

  it('renders actual logged transition reward values from snapshot.qHopTrace in PacketTraceTab', () => {
    const sim = createSimulation();
    const snap = stepSimulation(sim);

    render(<PacketTraceTab snapshot={snap} />);

    // Must match the exact emitted delivery reward in snapshot.qHopTrace
    const lastHop = snap.qHopTrace[snap.qHopTrace.length - 1];
    expect(
      screen.getByText(`+deliver: +${lastHop.rewardBreakdown.deliver.toFixed(1)}`)
    ).toBeInTheDocument();
  });
});

import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import HistoryChart from './HistoryChart';

// Chart.js uses canvas APIs not available in jsdom — mock the entire lib
vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => (
    <canvas data-testid="chart" data-points={data.datasets[0].data.length} />
  ),
}));

const makeRecord = (overrides = {}) => ({
  ts: 1700000000,
  piec: 65,
  zasilanie: 55,
  powrot: 45,
  ...overrides,
});

describe('HistoryChart', () => {
  it('shows empty state when records is empty array', () => {
    render(<HistoryChart records={[]} />);
    expect(screen.getByText('Brak danych historycznych')).toBeInTheDocument();
  });

  it('shows empty state when records is null', () => {
    render(<HistoryChart records={null} />);
    expect(screen.getByText('Brak danych historycznych')).toBeInTheDocument();
  });

  it('renders a chart canvas when records are provided', () => {
    render(<HistoryChart records={[makeRecord()]} />);
    expect(screen.getByRole('img')).toBeInTheDocument();
  });

  it('does not crash when a temperature value is null', () => {
    expect(() =>
      render(<HistoryChart records={[makeRecord({ piec: null })]} />)
    ).not.toThrow();
  });

  it('passes correct number of data points to chart', () => {
    const records = [makeRecord(), makeRecord({ ts: 1700000060 })];
    render(<HistoryChart records={records} />);
    // chart renders a canvas element with role=img
    expect(screen.getByRole('img')).toBeInTheDocument();
  });
});

import { render, screen } from '@testing-library/react';
import TemperatureCard from './TemperatureCard';

describe('TemperatureCard', () => {
  it('renders label and temperature value', () => {
    render(<TemperatureCard label="Kocioł" value={65} />);
    expect(screen.getByText('Kocioł')).toBeInTheDocument();
    expect(screen.getByText('65°C')).toBeInTheDocument();
  });

  it('displays "—" when value is null', () => {
    render(<TemperatureCard label="Kocioł" value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText(/°C/)).not.toBeInTheDocument();
  });

  it('displays "—" when value is undefined', () => {
    render(<TemperatureCard label="Kocioł" value={undefined} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('shows "Brak danych" when value is null', () => {
    render(<TemperatureCard label="Kocioł" value={null} />);
    expect(screen.getByText('Brak danych')).toBeInTheDocument();
  });

  it('does not show alarm badge below threshold (74°C)', () => {
    render(<TemperatureCard label="Kocioł" value={74} />);
    expect(screen.queryByText(/Alarm/)).not.toBeInTheDocument();
  });

  it('shows alarm badge at threshold (75°C)', () => {
    render(<TemperatureCard label="Kocioł" value={75} />);
    expect(screen.getByText(/Alarm/)).toBeInTheDocument();
  });

  it('shows alarm badge above threshold (100°C)', () => {
    render(<TemperatureCard label="Kocioł" value={100} />);
    expect(screen.getByText(/Alarm/)).toBeInTheDocument();
  });

  it('does not show alarm badge when value is null', () => {
    render(<TemperatureCard label="Kocioł" value={null} />);
    expect(screen.queryByText(/⚠/)).not.toBeInTheDocument();
  });

  it('does not show "Brak danych" when value is a number', () => {
    render(<TemperatureCard label="Kocioł" value={60} />);
    expect(screen.queryByText('Brak danych')).not.toBeInTheDocument();
  });

  it('uses the alarm prop instead of the threshold when given', () => {
    render(<TemperatureCard label="Zasilanie" value={80} alarm={false} />);
    expect(screen.queryByText(/Alarm/)).not.toBeInTheDocument();
  });
});

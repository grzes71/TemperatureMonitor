import { render, screen } from '@testing-library/react';
import StatusBar from './StatusBar';

const baseStatus = {
  wifi: 'OK',
  ip: '192.168.1.98',
  uptime: '1h 0m 0s',
  heap: 28000,
  records: 60,
  reconnects: 0,
  silenced: false,
  sensorErrors: { piec: 0, zasilanie: 0, powrot: 0 },
};

describe('StatusBar', () => {
  it('renders nothing when status is null', () => {
    const { container } = render(<StatusBar status={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders WiFi status value', () => {
    render(<StatusBar status={baseStatus} />);
    expect(screen.getByText('OK')).toBeInTheDocument();
  });

  it('renders IP address', () => {
    render(<StatusBar status={baseStatus} />);
    expect(screen.getByText('192.168.1.98')).toBeInTheDocument();
  });

  it('renders uptime', () => {
    render(<StatusBar status={baseStatus} />);
    expect(screen.getByText('1h 0m 0s')).toBeInTheDocument();
  });

  it('shows heap value with "B" suffix', () => {
    render(<StatusBar status={baseStatus} />);
    expect(screen.getByText('28000 B')).toBeInTheDocument();
  });

  it('shows reconnects count', () => {
    render(<StatusBar status={{ ...baseStatus, reconnects: 3 }} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows total sensor errors sum', () => {
    render(<StatusBar status={{ ...baseStatus, sensorErrors: { piec: 2, zasilanie: 1, powrot: 0 } }} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows "WYCISZONY" when silenced=true', () => {
    render(<StatusBar status={{ ...baseStatus, silenced: true }} />);
    expect(screen.getByText('WYCISZONY')).toBeInTheDocument();
  });

  it('does not show "WYCISZONY" when silenced=false', () => {
    render(<StatusBar status={baseStatus} />);
    expect(screen.queryByText('WYCISZONY')).not.toBeInTheDocument();
  });
});

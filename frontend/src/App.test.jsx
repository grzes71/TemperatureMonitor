import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('chart.js', () => ({
  Chart: { register: vi.fn() },
  CategoryScale: {},
  LinearScale: {},
  PointElement: {},
  LineElement: {},
  Title: {},
  Tooltip: {},
  Legend: {},
}));
vi.mock('react-chartjs-2', () => ({
  Line: () => <canvas role="img" />,
}));

import App from './App';

// Mock fetch globally (same technique as espApi.test.js)
const mockJson = (data) => Promise.resolve({ ok: true, json: () => Promise.resolve(data) });
const mockError = (status) => Promise.resolve({ ok: false, status });

const makeRecords = (piec = 65, zasilanie = 55, powrot = 45) => [
  { ts: 1700000000, piec, zasilanie, powrot },
];

const makeStatus = (overrides = {}) => ({
  wifi: 'OK',
  ip: '192.168.1.98',
  uptime: '1h 0m',
  heap: 28000,
  records: 1,
  reconnects: 0,
  silenced: false,
  sensorErrors: { piec: 0, zasilanie: 0, powrot: 0 },
  ...overrides,
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** fetch returns history for /api/data and status for /api/status */
function mockBothApis(historyData, statusData) {
  fetch.mockImplementation((url) => {
    if (url.includes('/api/data')) return mockJson(historyData);
    if (url.includes('/api/status')) return mockJson(statusData);
    if (url.includes('/api/alarm/silence')) return mockJson({ msg: 'ok' });
    return mockError(404);
  });
}

describe('App', () => {
  it('shows spinner before data loads', () => {
    fetch.mockReturnValue(new Promise(() => {}));
    render(<App />);
    expect(screen.getByText(/Łączenie z ESP8266/)).toBeInTheDocument();
  });

  it('renders temperature cards, status bar and chart after data loads', async () => {
    mockBothApis(makeRecords(), makeStatus());
    render(<App />);
    await waitFor(() => expect(screen.getByText('Kocioł')).toBeInTheDocument());
    expect(screen.getByText('Zasilanie')).toBeInTheDocument();
    expect(screen.getByText('Powrót')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.98')).toBeInTheDocument();
  });

  it('shows error message when API fails', async () => {
    fetch.mockResolvedValue(mockError(503));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/HTTP 503/)).toBeInTheDocument());
  });

  it('shows retry button in error state', async () => {
    fetch.mockResolvedValue(mockError(503));
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Ponów/ })).toBeInTheDocument());
  });

  it('shows alarm banner when piec >= 75°C', async () => {
    mockBothApis(makeRecords(75), makeStatus());
    render(<App />);
    await waitFor(() => expect(screen.getByText(/ALARM!/)).toBeInTheDocument());
  });

  it('does not show alarm banner when all temps < 75°C', async () => {
    mockBothApis(makeRecords(65, 55, 45), makeStatus());
    render(<App />);
    await waitFor(() => expect(screen.getByText('Kocioł')).toBeInTheDocument());
    expect(screen.queryByText(/ALARM!/)).not.toBeInTheDocument();
  });

  it('shows alarm banner when sensorErrors > 10', async () => {
    mockBothApis(makeRecords(65), makeStatus({ sensorErrors: { piec: 11, zasilanie: 0, powrot: 0 } }));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/ALARM!/)).toBeInTheDocument());
  });

  it('does not show alarm banner when only zasilanie >= 75°C (firmware alarms on piec only)', async () => {
    mockBothApis(makeRecords(65, 80, 45), makeStatus());
    render(<App />);
    await waitFor(() => expect(screen.getByText('Kocioł')).toBeInTheDocument());
    expect(screen.queryByText(/ALARM!/)).not.toBeInTheDocument();
  });

  it('does not show alarm banner for sensor errors on non-boiler sensors', async () => {
    mockBothApis(makeRecords(65), makeStatus({ sensorErrors: { piec: 0, zasilanie: 20, powrot: 0 } }));
    render(<App />);
    await waitFor(() => expect(screen.getByText('Kocioł')).toBeInTheDocument());
    expect(screen.queryByText(/ALARM!/)).not.toBeInTheDocument();
  });

  it('uses alarm state reported by firmware (sensor fault)', async () => {
    mockBothApis(makeRecords(65), makeStatus({
      temps: { piec: null, zasilanie: 55, powrot: 45 },
      alarm: { active: true, reason: 'sensor', silenced: false, silenceLeft: 0, threshold: 75 },
    }));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Awaria czujnika pieca/)).toBeInTheDocument());
    expect(screen.getByText('Brak danych')).toBeInTheDocument();
  });

  it('hides alarm banner when firmware says no alarm, even if history shows 75°C', async () => {
    mockBothApis(makeRecords(75), makeStatus({
      temps: { piec: 71, zasilanie: 55, powrot: 45 },
      alarm: { active: false, reason: null, silenced: false, silenceLeft: 0, threshold: 75 },
    }));
    render(<App />);
    await waitFor(() => expect(screen.getByText('71°C')).toBeInTheDocument());
    expect(screen.queryByText(/ALARM!/)).not.toBeInTheDocument();
  });

  it('shows current temperatures from /api/status instead of history', async () => {
    mockBothApis(makeRecords(60, 50, 40), makeStatus({
      temps: { piec: 66.5, zasilanie: 52.25, powrot: 41 },
    }));
    render(<App />);
    await waitFor(() => expect(screen.getByText('67°C')).toBeInTheDocument());
    expect(screen.getByText('52°C')).toBeInTheDocument();
  });

  it('sends the PIN with POST when firmware requires it', async () => {
    mockBothApis(makeRecords(65), makeStatus({
      pinRequired: true,
      alarm: { active: true, reason: 'overheat', silenced: false, silenceLeft: 0, threshold: 75 },
    }));
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => screen.getByLabelText('PIN'));
    await user.type(screen.getByLabelText('PIN'), '4321');
    await user.click(screen.getByRole('button', { name: /Wycisz alarm/ }));
    await waitFor(() => {
      const call = fetch.mock.calls.find((c) => c[0].includes('/api/alarm/silence'));
      expect(call[1]).toMatchObject({ method: 'POST', headers: { 'X-Alarm-Pin': '4321' } });
    });
  });

  it('shows error when PIN is wrong', async () => {
    fetch.mockImplementation((url) => {
      if (url.includes('/api/data')) return mockJson(makeRecords(65));
      if (url.includes('/api/status')) return mockJson(makeStatus({
        pinRequired: true,
        alarm: { active: true, reason: 'overheat', silenced: false, silenceLeft: 0, threshold: 75 },
      }));
      return mockError(403);
    });
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => screen.getByLabelText('PIN'));
    await user.type(screen.getByLabelText('PIN'), '0000');
    await user.click(screen.getByRole('button', { name: /Wycisz alarm/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Błędny PIN'));
  });

  it('calls silence endpoint and updates status on silence button click', async () => {
    mockBothApis(makeRecords(75), makeStatus());
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => screen.getByRole('button', { name: /Wycisz alarm/ }));
    await user.click(screen.getByRole('button', { name: /Wycisz alarm/ }));
    await waitFor(() => {
      const calls = fetch.mock.calls.map((c) => c[0]);
      expect(calls.some((u) => u.includes('/api/alarm/silence'))).toBe(true);
    });
  });
});

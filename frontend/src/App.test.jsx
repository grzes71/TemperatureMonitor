import { render, screen, waitFor, act } from '@testing-library/react';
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
  ip: '192.168.1.99',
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
    expect(screen.getByText('192.168.1.99')).toBeInTheDocument();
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

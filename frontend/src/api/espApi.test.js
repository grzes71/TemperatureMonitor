import { fetchHistory, fetchStatus, silenceAlarm } from './espApi';

const mockJson = (data) => Promise.resolve({ ok: true, json: () => Promise.resolve(data) });
const mockError = (status) => Promise.resolve({ ok: false, status });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── fetchHistory ──────────────────────────────────────────────
describe('fetchHistory', () => {
  it('calls /api/data?n=60 by default', async () => {
    fetch.mockResolvedValue(mockJson([]));
    await fetchHistory();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/data?n=60'), expect.anything());
  });

  it('calls /api/data?n=30 when n=30', async () => {
    fetch.mockResolvedValue(mockJson([]));
    await fetchHistory(30);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/data?n=30'), expect.anything());
  });

  it('returns parsed JSON array on success', async () => {
    const data = [{ ts: 1, piec: 65, zasilanie: 55, powrot: 45 }];
    fetch.mockResolvedValue(mockJson(data));
    const result = await fetchHistory();
    expect(result).toEqual(data);
  });

  it('throws Error with HTTP status on non-ok response', async () => {
    fetch.mockResolvedValue(mockError(500));
    await expect(fetchHistory()).rejects.toThrow('HTTP 500');
  });
});

// ── fetchStatus ───────────────────────────────────────────────
describe('fetchStatus', () => {
  it('calls /api/status', async () => {
    fetch.mockResolvedValue(mockJson({}));
    await fetchStatus();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/status'), expect.anything());
  });

  it('returns parsed status object on success', async () => {
    const status = { wifi: 'OK', ip: '192.168.1.98', heap: 28000, records: 60, reconnects: 0, silenced: false, sensorErrors: { piec: 0, zasilanie: 0, powrot: 0 } };
    fetch.mockResolvedValue(mockJson(status));
    const result = await fetchStatus();
    expect(result).toEqual(status);
  });

  it('throws on HTTP error', async () => {
    fetch.mockResolvedValue(mockError(503));
    await expect(fetchStatus()).rejects.toThrow('HTTP 503');
  });

  it('propagates network error (TypeError)', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchStatus()).rejects.toThrow('Failed to fetch');
  });
});

// ── silenceAlarm ──────────────────────────────────────────────
describe('silenceAlarm', () => {
  it('sends POST to /api/alarm/silence with an empty PIN by default', async () => {
    fetch.mockResolvedValue(mockJson({ msg: 'ok' }));
    await silenceAlarm();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/alarm/silence'),
      expect.objectContaining({ method: 'POST', headers: { 'X-Alarm-Pin': '' } })
    );
  });

  it('sends the PIN in the X-Alarm-Pin header', async () => {
    fetch.mockResolvedValue(mockJson({ msg: 'ok' }));
    await silenceAlarm('1234');
    expect(fetch.mock.calls[0][1].headers).toEqual({ 'X-Alarm-Pin': '1234' });
  });

  it('exposes HTTP status on the thrown error (e.g. wrong PIN)', async () => {
    fetch.mockResolvedValue(mockError(403));
    await expect(silenceAlarm('0000')).rejects.toMatchObject({ status: 403 });
  });

  it('returns parsed response on success', async () => {
    const response = { msg: 'Alarm wyciszony na 10 minut' };
    fetch.mockResolvedValue(mockJson(response));
    const result = await silenceAlarm();
    expect(result).toEqual(response);
  });

  it('throws Error with HTTP status on non-ok response', async () => {
    fetch.mockResolvedValue(mockError(503));
    await expect(silenceAlarm()).rejects.toThrow('HTTP 503');
  });
});

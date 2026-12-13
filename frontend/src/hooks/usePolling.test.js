import { renderHook, act } from '@testing-library/react';
import { usePolling } from './usePolling';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('usePolling', () => {
  it('calls fetchFn immediately on mount', async () => {
    const fetchFn = vi.fn().mockResolvedValue('data');
    renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('sets loading=false and data after successful fetch', async () => {
    const fetchFn = vi.fn().mockResolvedValue([1, 2, 3]);
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual([1, 2, 3]);
    expect(result.current.error).toBeNull();
  });

  it('sets loading=false and error after failed fetch', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error('HTTP 500'));
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe('HTTP 500');
    expect(result.current.data).toBeNull();
  });

  it('uses fallback error message when err.message is undefined', async () => {
    const fetchFn = vi.fn().mockRejectedValue({});
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(result.current.error).toBe('Błąd połączenia');
  });

  it('calls fetchFn again after intervalMs', async () => {
    const fetchFn = vi.fn().mockResolvedValue('data');
    renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(30001); });
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('clears interval on unmount', async () => {
    const fetchFn = vi.fn().mockResolvedValue('data');
    const { unmount } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    unmount();
    await act(async () => { vi.advanceTimersByTime(60000); });
    // only 1 call (initial), no more after unmount
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('refresh() triggers an additional fetch', async () => {
    const fetchFn = vi.fn().mockResolvedValue('data');
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await act(async () => { result.current.refresh(); });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('clears error on subsequent successful fetch', async () => {
    const fetchFn = vi.fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValue('ok');
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    expect(result.current.error).toBe('fail');
    await act(async () => { result.current.refresh(); });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe('ok');
  });
});

describe('usePolling – brak nakładania zapytań (F-22)', () => {
  function deferred() {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  }

  it('does not start a new request while the previous one is still pending', async () => {
    const first = deferred();
    const fetchFn = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue('next');
    renderHook(() => usePolling(fetchFn, 1000));
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // ESP odpowiada wolno: mija kilka interwałów, a zapytanie nadal trwa
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Po odpowiedzi następne zapytanie dopiero po intervalMs
    await act(async () => { first.resolve('first'); });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1001); });
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('refresh() during a pending request fetches once more right after it', async () => {
    const first = deferred();
    const fetchFn = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue('fresh');
    const { result } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});

    act(() => { result.current.refresh(); result.current.refresh(); });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await act(async () => { first.resolve('stale'); });
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe('fresh');
  });

  it('passes an AbortSignal and aborts the pending request on unmount', async () => {
    const fetchFn = vi.fn(() => new Promise(() => {}));
    const { unmount } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    const signal = fetchFn.mock.calls[0][0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it('ignores the result of an aborted request', async () => {
    const first = deferred();
    const fetchFn = vi.fn().mockReturnValueOnce(first.promise);
    const { result, unmount } = renderHook(() => usePolling(fetchFn, 30000));
    await act(async () => {});
    unmount();
    await act(async () => { first.resolve('late'); });
    expect(result.current.data).toBeNull();
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

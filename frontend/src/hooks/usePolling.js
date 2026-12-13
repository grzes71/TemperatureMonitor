import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Generic polling hook. Calls fetchFn immediately on mount, then every intervalMs.
 * @param {Function} fetchFn - async function returning data
 * @param {number} intervalMs - polling interval in milliseconds
 * @returns {{ data: any, loading: boolean, error: string|null, refresh: Function }}
 */
export function usePolling(fetchFn, intervalMs) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const timerRef = useRef(null);

  const run = useCallback(async () => {
    try {
      const result = await fetchFn();
      setData(result);
      setError(null);
    } catch (err) {
      setError(err.message ?? 'Błąd połączenia');
    } finally {
      setLoading(false);
    }
  }, [fetchFn]);

  useEffect(() => {
    // run() ustawia stan dopiero po `await fetchFn()`, czyli asynchronicznie –
    // to typowa synchronizacja z zewnętrznym systemem (ESP8266), a nie
    // kaskadowy setState, przed którym chroni ta reguła.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    run();
    timerRef.current = setInterval(run, intervalMs);
    return () => clearInterval(timerRef.current);
  }, [run, intervalMs]);

  return { data, loading, error, refresh: run };
}

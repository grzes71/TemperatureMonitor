import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Generic polling hook. Calls fetchFn immediately on mount, then again
 * intervalMs after the previous request has finished.
 *
 * ESP8266WebServer obsługuje jedno połączenie naraz, więc zapytania nigdy się
 * nie nakładają: kolejne jest planowane (setTimeout) dopiero po zakończeniu
 * poprzedniego, a refresh() w trakcie trwającego zapytania tylko zleca jedno
 * dodatkowe pobranie zaraz po nim. Przy odmontowaniu trwające zapytanie jest
 * przerywane przez AbortController.
 *
 * @param {Function} fetchFn - async function (signal: AbortSignal) => data
 * @param {number} intervalMs - pause between requests in milliseconds
 * @returns {{ data: any, loading: boolean, error: string|null, refresh: Function }}
 */
export function usePolling(fetchFn, intervalMs) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Stan cyklu odpytywania dla bieżącego (fetchFn, intervalMs).
  const cycleRef = useRef(null);

  const startCycle = useCallback(() => {
    const cycle = {
      controller: new AbortController(),
      timer: null,
      inFlight: null,
      pending: false,
    };

    const run = () => {
      if (cycle.controller.signal.aborted) return Promise.resolve();
      if (cycle.inFlight) {
        // Nie nakładamy zapytań – pobierz ponownie zaraz po bieżącym.
        cycle.pending = true;
        return cycle.inFlight;
      }
      clearTimeout(cycle.timer);
      const { signal } = cycle.controller;

      cycle.inFlight = (async () => {
        try {
          const result = await fetchFn(signal);
          if (signal.aborted) return;
          setData(result);
          setError(null);
        } catch (err) {
          if (signal.aborted) return;
          setError(err?.message ?? 'Błąd połączenia');
        } finally {
          if (!signal.aborted) {
            setLoading(false);
            cycle.inFlight = null;
            if (cycle.pending) {
              cycle.pending = false;
              run();
            } else {
              cycle.timer = setTimeout(run, intervalMs);
            }
          }
        }
      })();
      return cycle.inFlight;
    };

    cycle.run = run;
    cycle.stop = () => {
      cycle.controller.abort();
      clearTimeout(cycle.timer);
    };
    return cycle;
  }, [fetchFn, intervalMs]);

  useEffect(() => {
    const cycle = startCycle();
    cycleRef.current = cycle;
    cycle.run();
    return () => {
      cycle.stop();
      if (cycleRef.current === cycle) cycleRef.current = null;
    };
  }, [startCycle]);

  const refresh = useCallback(
    () => cycleRef.current?.run() ?? Promise.resolve(),
    [],
  );

  return { data, loading, error, refresh };
}

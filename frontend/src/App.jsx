import { useCallback, useState } from 'react';
import { fetchHistory, fetchStatus, silenceAlarm, ESP_HOST } from './api/espApi';
import { usePolling } from './hooks/usePolling';
import TemperatureCard from './components/TemperatureCard';
import AlarmBanner from './components/AlarmBanner';
import StatusBar from './components/StatusBar';
import HistoryChart from './components/HistoryChart';
import { LoadingSpinner, ErrorMessage } from './components/LoadingSpinner';
import { getAlarmState, getCurrentTemps } from './alarmState';
import styles from './App.module.css';

// Status (bieżące temperatury + stan alarmu) odświeżamy częściej niż
// historię, która w firmware zapisywana jest co 60 s.
const STATUS_POLL_INTERVAL = 10_000;
const HISTORY_POLL_INTERVAL = 60_000;
const PIN_STORAGE_KEY = 'alarmPin';

function silenceErrorMessage(err) {
  if (err?.status === 403) return 'Błędny PIN';
  if (err?.status === 429) return 'Za dużo błędnych prób PIN – spróbuj za minutę';
  if (err?.status === 405) return 'Firmware nie obsługuje wyciszania przez POST – zaktualizuj ESP8266';
  return 'Nie udało się wyciszyć alarmu';
}

const fetchHistory60 = (signal) => fetchHistory(60, signal);

export default function App() {
  const {
    data: records,
    loading: histLoading,
    error: histError,
    refresh: refreshHist,
  } = usePolling(fetchHistory60, HISTORY_POLL_INTERVAL);

  const {
    data: status,
    loading: statusLoading,
    error: statusError,
    refresh: refreshStatus,
  } = usePolling(fetchStatus, STATUS_POLL_INTERVAL);

  const [silenceError, setSilenceError] = useState(null);

  const handleSilence = useCallback(async (pin = '') => {
    setSilenceError(null);
    try {
      await silenceAlarm(pin);
      if (pin) localStorage.setItem(PIN_STORAGE_KEY, pin);
      refreshStatus();
    } catch (err) {
      if (err?.status === 403) localStorage.removeItem(PIN_STORAGE_KEY);
      setSilenceError(silenceErrorMessage(err));
    }
  }, [refreshStatus]);

  const temps = getCurrentTemps(status, records);
  const alarm = getAlarmState(status, temps.piec);

  const isLoading = histLoading && statusLoading;
  const combinedError = histError || statusError;

  return (
    <div className={styles.app}>
      <header className={styles.header}>
        <h1 className={styles.title}>🔥 Monitor Kotłowni CO</h1>
        <span className={styles.subtitle}>ESP8266 · {ESP_HOST}</span>
      </header>

      {isLoading && <LoadingSpinner />}

      {!isLoading && combinedError && (
        <ErrorMessage
          message={combinedError}
          onRetry={() => { refreshHist(); refreshStatus(); }}
        />
      )}

      {!isLoading && (
        <>
          <AlarmBanner
            active={alarm.active}
            silenced={alarm.silenced}
            reason={alarm.reason}
            silenceLeft={alarm.silenceLeft}
            pinRequired={status?.pinRequired ?? false}
            savedPin={localStorage.getItem(PIN_STORAGE_KEY) ?? ''}
            error={silenceError}
            onSilence={handleSilence}
          />

          <div className={styles.cards}>
            <TemperatureCard
              label="Kocioł"
              value={temps.piec}
              alarm={alarm.active && alarm.reason === 'overheat'}
            />
            <TemperatureCard label="Zasilanie" value={temps.zasilanie} alarm={false} />
            <TemperatureCard label="Powrót" value={temps.powrot} alarm={false} />
          </div>

          <StatusBar status={status} />

          <HistoryChart records={records} />
        </>
      )}
    </div>
  );
}

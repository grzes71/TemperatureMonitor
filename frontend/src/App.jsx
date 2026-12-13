import { useCallback } from 'react';
import { fetchHistory, fetchStatus, silenceAlarm, ESP_HOST } from './api/espApi';
import { usePolling } from './hooks/usePolling';
import TemperatureCard from './components/TemperatureCard';
import AlarmBanner from './components/AlarmBanner';
import StatusBar from './components/StatusBar';
import HistoryChart from './components/HistoryChart';
import { LoadingSpinner, ErrorMessage } from './components/LoadingSpinner';
import styles from './App.module.css';

const TEMP_ALARM_THRESHOLD = 75;
const POLL_INTERVAL = 30_000;

const fetchHistory60 = () => fetchHistory(60);

export default function App() {
  const {
    data: records,
    loading: histLoading,
    error: histError,
    refresh: refreshHist,
  } = usePolling(fetchHistory60, POLL_INTERVAL);

  const {
    data: status,
    loading: statusLoading,
    error: statusError,
    refresh: refreshStatus,
  } = usePolling(fetchStatus, POLL_INTERVAL);

  const handleSilence = useCallback(async () => {
    try {
      await silenceAlarm();
      refreshStatus();
    } catch {
      // silently ignore — next poll will update status
    }
  }, [refreshStatus]);

  // Derive current temps from latest history record
  const latest = records?.[records.length - 1] ?? null;
  const tempPiec = latest?.piec ?? null;
  const tempZas = latest?.zasilanie ?? null;
  const tempPow = latest?.powrot ?? null;

  const isAlarm =
    (tempPiec !== null && tempPiec >= TEMP_ALARM_THRESHOLD) ||
    (tempZas  !== null && tempZas  >= TEMP_ALARM_THRESHOLD) ||
    (tempPow  !== null && tempPow  >= TEMP_ALARM_THRESHOLD) ||
    (status?.sensorErrors &&
      Object.values(status.sensorErrors).some((e) => e > 10));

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
            active={isAlarm}
            silenced={status?.silenced ?? false}
            onSilence={handleSilence}
          />

          <div className={styles.cards}>
            <TemperatureCard label="Kocioł" value={tempPiec} />
            <TemperatureCard label="Zasilanie" value={tempZas} />
            <TemperatureCard label="Powrót" value={tempPow} />
          </div>

          <StatusBar status={status} />

          <HistoryChart records={records} />
        </>
      )}
    </div>
  );
}

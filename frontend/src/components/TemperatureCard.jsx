import styles from './TemperatureCard.module.css';

const TEMP_ALARM_THRESHOLD = 75;

/**
 * Displays a single temperature sensor card.
 * @param {{ label: string, value: number|null }} props
 */
export default function TemperatureCard({ label, value }) {
  const isNull = value === null || value === undefined;
  const isAlarm = !isNull && value >= TEMP_ALARM_THRESHOLD;

  return (
    <div className={`${styles.card} ${isAlarm ? styles.alarm : ''}`}>
      <div className={styles.label}>{label}</div>
      <div className={styles.value}>
        {isNull ? '—' : `${Math.round(value)}°C`}
      </div>
      {isAlarm && <div className={styles.badge}>⚠ Alarm</div>}
      {isNull && <div className={styles.missing}>Brak danych</div>}
    </div>
  );
}

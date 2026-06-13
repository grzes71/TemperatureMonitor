import styles from './AlarmBanner.module.css';

/**
 * Shows an alarm banner when temperature exceeds threshold or a sensor is faulty.
 * Provides a silence button that calls the provided callback.
 * @param {{ active: boolean, silenced: boolean, onSilence: Function }} props
 */
export default function AlarmBanner({ active, silenced, onSilence }) {
  if (!active) return null;

  return (
    <div className={`${styles.banner} ${silenced ? styles.silenced : ''}`}>
      <span className={styles.icon}>⚠</span>
      <span className={styles.text}>
        {silenced
          ? 'Alarm wyciszony (maks. 10 min)'
          : 'ALARM! Przekroczono próg temperatury lub awaria czujnika'}
      </span>
      {!silenced && (
        <button className={styles.btn} onClick={onSilence}>
          Wycisz alarm
        </button>
      )}
    </div>
  );
}

import { useState } from 'react';
import styles from './AlarmBanner.module.css';

const REASON_TEXT = {
  overheat: 'ALARM! Wysoka temperatura kotła',
  sensor: 'ALARM! Awaria czujnika pieca',
};
const DEFAULT_TEXT = 'ALARM! Przekroczono próg temperatury lub awaria czujnika';

/**
 * Shows the alarm banner using the alarm state reported by the firmware.
 * When the firmware requires a PIN, a PIN field is shown next to the button.
 * @param {{
 *   active: boolean, silenced: boolean, reason?: 'overheat'|'sensor'|null,
 *   silenceLeft?: number|null, pinRequired?: boolean, savedPin?: string,
 *   error?: string|null, onSilence: (pin: string) => void
 * }} props
 */
export default function AlarmBanner({
  active,
  silenced,
  reason = null,
  silenceLeft = null,
  pinRequired = false,
  savedPin = '',
  error = null,
  onSilence,
}) {
  const [pin, setPin] = useState(savedPin);

  if (!active) return null;

  const reasonText = REASON_TEXT[reason] ?? DEFAULT_TEXT;
  const silencedText =
    silenceLeft !== null && silenceLeft !== undefined
      ? `Alarm wyciszony (jeszcze ${Math.max(1, Math.ceil(silenceLeft / 60))} min)`
      : 'Alarm wyciszony (maks. 10 min)';

  const handleSubmit = (e) => {
    e.preventDefault();
    onSilence(pinRequired ? pin : '');
  };

  return (
    <div className={`${styles.banner} ${silenced ? styles.silenced : ''}`}>
      <span className={styles.icon}>⚠</span>
      <span className={styles.text}>
        {silenced ? `${silencedText}: ${reasonText.replace('ALARM! ', '')}` : reasonText}
      </span>
      {!silenced && (
        <form className={styles.form} onSubmit={handleSubmit}>
          {pinRequired && (
            <input
              className={styles.pin}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              placeholder="PIN"
              aria-label="PIN"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
          )}
          <button className={styles.btn} type="submit" disabled={pinRequired && !pin}>
            Wycisz alarm
          </button>
        </form>
      )}
      {error && <span className={styles.error} role="alert">{error}</span>}
    </div>
  );
}

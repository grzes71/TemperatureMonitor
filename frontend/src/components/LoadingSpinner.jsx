import styles from './LoadingSpinner.module.css';

export function LoadingSpinner() {
  return (
    <div className={styles.wrapper}>
      <div className={styles.spinner} />
      <span>Łączenie z ESP8266…</span>
    </div>
  );
}

export function ErrorMessage({ message, onRetry }) {
  return (
    <div className={styles.error}>
      <span className={styles.icon}>✕</span>
      <span>Błąd połączenia: {message}</span>
      {onRetry && (
        <button className={styles.retry} onClick={onRetry}>
          Ponów
        </button>
      )}
    </div>
  );
}

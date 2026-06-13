import styles from './StatusBar.module.css';

/**
 * Displays system status: WiFi, IP, uptime, heap, records, reconnects, sensor errors.
 * @param {{ status: Object|null }} props
 */
export default function StatusBar({ status }) {
  if (!status) return null;

  const { wifi, ip, uptime, heap, records, reconnects, silenced, sensorErrors } = status;

  const wifiOk = wifi === 'OK';
  const errTotal = (sensorErrors?.piec ?? 0) + (sensorErrors?.zasilanie ?? 0) + (sensorErrors?.powrot ?? 0);

  return (
    <div className={styles.bar}>
      <Item label="WiFi" value={wifi} accent={wifiOk ? 'green' : 'red'} />
      <Item label="IP" value={ip} />
      <Item label="Uptime" value={uptime} />
      <Item label="Heap" value={`${heap} B`} accent={heap < 20000 ? 'red' : undefined} />
      <Item label="Rekordy" value={records} />
      <Item label="Reconnects" value={reconnects} accent={reconnects > 0 ? 'yellow' : undefined} />
      <Item label="Błędy czujników" value={errTotal} accent={errTotal > 0 ? 'red' : undefined} />
      {silenced && <Item label="Alarm" value="WYCISZONY" accent="yellow" />}
    </div>
  );
}

function Item({ label, value, accent }) {
  const cls = accent ? styles[`accent_${accent}`] : '';
  return (
    <div className={styles.item}>
      <span className={styles.itemLabel}>{label}</span>
      <span className={`${styles.itemValue} ${cls}`}>{value}</span>
    </div>
  );
}

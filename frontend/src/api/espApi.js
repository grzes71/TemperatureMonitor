// Adres ESP8266. Można go nadpisać w pliku .env.local: VITE_ESP_URL=http://192.168.1.98
export const ESP_BASE_URL = (import.meta.env.VITE_ESP_URL || 'http://192.168.1.98').replace(/\/+$/, '');

/** Sam host (bez http://) – do wyświetlenia w nagłówku. */
export const ESP_HOST = ESP_BASE_URL.replace(/^https?:\/\//, '');

/**
 * Fetch last N history records from /api/data.
 * @param {number} n - number of records (default 60)
 * @param {AbortSignal} [signal] - allows aborting the request
 * @returns {Promise<Array>}
 */
export async function fetchHistory(n = 60, signal) {
  const res = await fetch(`${ESP_BASE_URL}/api/data?n=${n}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Fetch current system status from /api/status.
 * @param {AbortSignal} [signal] - allows aborting the request
 * @returns {Promise<Object>}
 */
export async function fetchStatus(signal) {
  const res = await fetch(`${ESP_BASE_URL}/api/status`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Silence the alarm for 10 minutes: POST /api/alarm/silence with the PIN
 * in the X-Alarm-Pin header (the firmware rejects GET).
 * @param {string} [pin] - PIN configured in firmware (ALARM_PIN), may be empty
 * @returns {Promise<Object>}
 */
export async function silenceAlarm(pin = '') {
  const res = await fetch(`${ESP_BASE_URL}/api/alarm/silence`, {
    method: 'POST',
    headers: { 'X-Alarm-Pin': pin },
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// // Mock data — no backend needed
// export async function fetchHistory(n = 60) {
//   const now = Date.now();
//   return Array.from({ length: n }, (_, i) => ({
//     ts: Math.floor((now - (n - i) * 60_000) / 1000),
//     piec: 55 + Math.sin(i / 5) * 10,
//     zasilanie: 48 + Math.cos(i / 6) * 8,
//     powrot: 35 + Math.sin(i / 8) * 5,
//   }));
// }
// export async function fetchStatus() {
//   return {
//     wifi: 'connected',
//     ip: '192.168.1.98',
//     uptime: 12345,
//     heap: 30000,
//     recordCount: 60,
//     sensorErrors: { piec: 0, zasilanie: 0, powrot: 0 },
//     silenced: false,
//   };
// }
// export async function silenceAlarm() {
//   return { ok: true };
// }

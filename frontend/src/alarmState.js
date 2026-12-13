// Stan alarmu pochodzi z firmware (pole `alarm` w /api/status), żeby strona
// pokazywała dokładnie to samo co buzzer i LCD. Dla starszego firmware bez
// tego pola liczymy go tak jak firmware: tylko czujnik pieca.

export const TEMP_ALARM_THRESHOLD = 75;
const SENSOR_FAIL_THRESHOLD = 10;

/**
 * @param {Object|null} status - odpowiedź /api/status
 * @param {number|null} tempPiec - bieżąca temperatura pieca
 * @returns {{ active: boolean, reason: 'overheat'|'sensor'|null, silenced: boolean, silenceLeft: number|null }}
 */
export function getAlarmState(status, tempPiec) {
  if (status?.alarm) {
    return {
      active: Boolean(status.alarm.active),
      reason: status.alarm.reason ?? null,
      silenced: Boolean(status.alarm.silenced),
      silenceLeft: status.alarm.silenceLeft ?? null,
    };
  }

  // Zgodność ze starszym firmware
  const sensorFailed = (status?.sensorErrors?.piec ?? 0) > SENSOR_FAIL_THRESHOLD;
  const overheat = tempPiec !== null && tempPiec !== undefined && tempPiec >= TEMP_ALARM_THRESHOLD;
  return {
    active: sensorFailed || overheat,
    reason: sensorFailed ? 'sensor' : overheat ? 'overheat' : null,
    silenced: Boolean(status?.silenced),
    silenceLeft: null,
  };
}

/**
 * Bieżące temperatury: z /api/status (odczyt co 2 s), a gdy firmware ich nie
 * podaje – z ostatniego wpisu historii (co 60 s).
 */
export function getCurrentTemps(status, records) {
  if (status?.temps) {
    return {
      piec: status.temps.piec ?? null,
      zasilanie: status.temps.zasilanie ?? null,
      powrot: status.temps.powrot ?? null,
    };
  }
  const latest = records?.[records.length - 1] ?? null;
  return {
    piec: latest?.piec ?? null,
    zasilanie: latest?.zasilanie ?? null,
    powrot: latest?.powrot ?? null,
  };
}

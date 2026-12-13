# 🔥 Monitor Kotłowni CO — Firmware Internals Analysis

> Deep dive into `TemperatureMonitor.ino` — ESP8266-based boiler room temperature monitoring system.

---

## Table of Contents

1. [Boot Sequence](#1-boot-sequence)
2. [Main Loop Architecture](#2-main-loop-architecture)
3. [Ring Buffer Mechanics](#3-ring-buffer-mechanics)
4. [Sensor Reading & Error Handling](#4-sensor-reading--error-handling)
5. [Alarm State Machine](#5-alarm-state-machine)
6. [WiFi Reconnect Strategy](#6-wifi-reconnect-strategy)
7. [LCD Custom Characters & Display](#7-lcd-custom-characters--display)
8. [Button Debounce](#8-button-debounce)
9. [Chunked JSON Streaming](#9-chunked-json-streaming)
10. [Memory Map](#10-memory-map)
11. [Edge Cases & Potential Bugs](#11-edge-cases--potential-bugs)

---

## 1. Boot Sequence

The `setup()` function runs as a strict linear pipeline — each step must complete before the next begins:

```mermaid
flowchart LR
    A[LCD Init\ncreateLcdSymbols] --> B[WiFi Connect\nblocking, 20s timeout]
    B --> C{NTP Sync\nnon-blocking, 15s timeout}
    C -->|success| D[Sensor Init\n10-bit resolution]
    C -->|fail| D
    D --> E[Register Routes\nREST API + HTML]
    E --> F[Enable Watchdog\nSW ~3.2s / HW ~8s]
```

### Step-by-step breakdown

| Step | Code | Duration | Failure handling |
|------|------|----------|-----------------|
| I2C init | `Wire.begin(SDA, SCL)` | instant | N/A |
| Buzzer init | `pinMode(BUZZER_PIN, OUTPUT)` | instant | N/A |
| Button init | `pinMode(BUTTON_PIN, INPUT_PULLUP)` | instant | N/A |
| LCD init | `lcd.begin()`, `createLcdSymbols()` | ~50ms | N/A |
| LCD start screen | `showLcdStatus("CO Monitoring", ...)` | ~10ms | N/A |
| WiFi connect | `WiFi.begin()` + blocking loop | up to **20s** | Shows "No WiFi! Restart..." → `ESP.restart()` |
| NTP sync | `initTime()` | up to **15s** | Silently continues with `ts=0` |
| Sensor init | `sensors.begin()`, `setResolution(10)` | ~200ms | N/A |
| First reading | `readTemperatures()` | ~188ms | N/A |
| Routes | `server.on(...)` for all endpoints | instant | N/A |
| Watchdog | `ESP.wdtEnable(0)` (argument ignored) | instant | N/A |

### Key details

- **WiFi failure = boot loop** — If WiFi can't connect during startup, the ESP restarts after 2 seconds. If the network is down, the device will restart forever.
- **NTP failure is non-critical** — `initTime()` has a 15s timeout but no restart. If NTP fails, `time(nullptr)` returns a value < 100000, and all history timestamps become `0`.
- **`firstReadDone` starts as `false`** — This is critical: it prevents the alarm from triggering on the initial `NAN` values before the first sensor reading completes.
- **Watchdog enabled last** — the timeout argument of `ESP.wdtEnable()` is ignored by the ESP8266 Arduino core. The software WDT fires after ~3.2 s and the hardware WDT after ~8 s without `ESP.wdtFeed()`/`yield()`/`delay()`, so no operation may block for more than ~3 s without feeding it.

---

## 2. Main Loop Architecture

The `loop()` function implements **cooperative multitasking** — no RTOS, everything driven by `millis()` comparisons.

### Timing breakdown

```
Every loop iteration (~5ms):
├── ESP.wdtFeed()              ← feeds hardware watchdog
├── server.handleClient()      ← processes one HTTP request
├── checkWiFi()                ← guarded by 15s interval
├── checkLcdBacklight()        ← checks 30s backlight timeout
├── yield()                    ← allows ESP8266 SDK housekeeping
└── button debounce logic      ← non-blocking, runs every cycle

Every 2000ms (guarded by static `lastCheck`):
├── readTemperatures()         ← 188ms blocking (sensor conversion)
├── alarm evaluation           ← boiler temp + sensor fault checks
├── silence timer check        ← auto-reset after 10 min
├── digitalWrite(BUZZER_PIN)   ← buzzer on/off
└── updateLcd()                ← refresh 16x2 display

Every 60000ms (guarded by static `lastHistorySave`):
└── saveToHistory()            ← write one ring buffer entry
```

### Why this matters

- **No `delay()` in the hot path** — The only `delay()` calls are inside `checkWiFi()` (500ms polling during reconnect) and `initTime()` (200ms polling during NTP). Everywhere else uses `millis()` timers.
- **Web server stays responsive** — `server.handleClient()` runs every cycle, so API requests are processed between sensor reads.
- **Watchdog is fed every cycle** — Even if a long-running operation blocks, `wdtFeed()` runs before it.

---

## 3. Ring Buffer Mechanics

### Data structure

```cpp
struct __attribute__((packed)) Entry {
    uint32_t ts;    // 4 bytes — Unix timestamp (time_t is 8 bytes in core 3.x)
    int8_t tPiec;   // 1 byte  — Boiler temperature (-128..127°C)
    int8_t tZas;    // 1 byte  — Supply temperature
    int8_t tPow;    // 1 byte  — Return temperature
};                  // Total: 7 bytes (packed, no padding)
```

Without `__attribute__((packed))`, the compiler would pad this struct to 8 bytes (aligning `ts` to a 4-byte boundary). Packing saves **1,440 bytes** across the full buffer — a 14% reduction.

**Capacity:** 1440 entries × 7 bytes = 10,080 bytes (~10 KB) = 24 hours at 1-minute resolution.

### Sentinel value

`INT8_MIN` (-128) marks missing sensor data. It's converted to JSON `null` by the API handler. This allows partial records — if one sensor fails, the other two still get recorded.

### Write algorithm

```
function saveToHistory(entry):
    if histCount < MAX_HISTORY (1440):
        // Phase 1 — filling up
        history[histCount] = entry
        histCount++
    else:
        // Phase 2 — steady state, overwrite oldest
        history[histStart] = entry
        histStart = (histStart + 1) % MAX_HISTORY
        histCount = MAX_HISTORY
```

| Phase | Condition | histStart | histCount | Behavior |
|-------|-----------|-----------|-----------|----------|
| Filling | `histCount < 1440` | 0 | 0 → 1440 | Append to end |
| Steady state | `histCount == 1440` | 0 → 1439 | 1440 | Overwrite oldest, advance start pointer |

### Read algorithm (API)

```
function handleApi(n):
    n = min(n, histCount)           // clamp to available

    for i = 0 to n-1:
        if histCount < MAX_HISTORY:
            idx = histCount - n + i     // linear read
        else:
            idx = (histStart + MAX_HISTORY - n + i) % MAX_HISTORY  // ring read
        
        // Convert INT8_MIN → "null"
        // Build JSON object
        // Stream via server.sendContent()
```

This always returns **the last N entries in chronological order** (oldest → newest).

---

## 4. Sensor Reading & Error Handling

### Conversion

```cpp
sensors.setResolution(10);           // 10-bit = ±0.25°C, 187.5ms conversion
sensors.setWaitForConversion(true);  // Blocking mode
```

`setWaitForConversion(true)` means `requestTemperatures()` blocks until conversion finishes. This is intentional — the async mode caused sporadic `NAN` readings (documented in the troubleshooting table).

### Validation pipeline (per sensor)

```mermaid
flowchart LR
    A[Raw float from sensor] --> B{== DEVICE_DISCONNECTED_C?}
    B -->|yes| C[Increment error counter]
    B -->|no| D{In range\n-40°C to 120°C?}
    D -->|no| C
    D -->|yes| E[Update cached temperature]
    E --> F[Reset error counter to 0]
    E --> G[Set firstReadDone = true\nonly for PIEC sensor]
    C --> H{Errors > 10?}
    H -->|yes| I[Set cached temp = NAN]
    H -->|no| J[Keep previous valid value]
```

### Error debouncing

- **10 consecutive failures** (~20 seconds) before marking a sensor as dead
- This prevents false alarms from transient noise, WiFi interference, or timing glitches
- A genuine wiring fault persists well beyond 20 seconds

### Important asymmetry

- `firstReadDone` is **only set by the PIEC (boiler) sensor**
- The alarm buzzer **only checks `lastTempPiec`**
- ZASILANIE and POWROT sensor failures are tracked in their error counters and reported via API, but **never trigger the buzzer**

---

## 5. Alarm State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle : firstReadDone = false

    Idle --> Active : (firstReadDone && isnan(p)) || (p >= 75°C)

    Active --> Idle : temp < 75°C && sensor OK

    Active --> Silenced : silence API called
    Silenced --> Active : 10 minutes elapsed
    Silenced --> Idle : temp < 75°C && sensor OK\n&& silence expired
```

### Alarm conditions

| Condition | Expression | Scenario |
|-----------|------------|----------|
| Overheat | `!isnan(t) && t >= 75°C` | Boiler exceeds threshold |
| Sensor fault | `firstReadDone && isnan(t)` | 10+ consecutive read failures |

### Silence logic

```cpp
// Check silence expiry every 2s
if (alarmSilenced && millis() - alarmSilenceStart > ALARM_SILENCE_TIME) {
    alarmSilenced = false;
}

// Buzzer is NOT latched — evaluated fresh every 2s
digitalWrite(BUZZER_PIN, (alarmActive && !alarmSilenced) ? HIGH : LOW);
```

Key behavior: if the temperature drops below 75°C mid-silence, the buzzer turns off immediately, even if `alarmSilenced` is still `true`.

### `firstReadDone` protection

At boot, `lastTempPiec = NAN`. Without `firstReadDone`, the alarm would trigger immediately. The flag ensures the alarm only activates for sensor faults *after* at least one successful reading has occurred.

---

## 6. WiFi Reconnect Strategy

### State machine

```mermaid
flowchart TD
    A[WiFi connected] -->|Lost connection| B{Check every 15s}
    B -->|Attempt 1| C[Disconnect + reconnect\nblocking 20s]
    C -->|Success| A
    C -->|Fail| D{Attempt 2}
    D -->|blocking 20s| E{Attempt 3}
    E -->|blocking 20s| F[Survival mode\n2 minutes]
    F --> G[ESP.restart]
```

### Parameters

| Constant | Value | Purpose |
|----------|-------|---------|
| `WIFI_CHECK_INTERVAL` | 15,000 ms | How often `checkWiFi()` executes |
| `WIFI_RECONNECT_TIMEOUT` | 20,000 ms | Timeout per reconnect attempt |
| `WIFI_RESTART_TIMEOUT` | 120,000 ms | Total disconnect time before restart |
| `MAX_RECONNECT_ATTEMPTS` | 3 | Max reconnection tries |

### The blocking problem

During each reconnect attempt, the loop is stuck in:

```cpp
while (WiFi.status() != WL_CONNECTED &&
       millis() - startAttempt < WIFI_RECONNECT_TIMEOUT) {
    delay(500);
    ESP.wdtFeed();
    yield();
}
```

**Consequences while blocked:**
- ❌ No sensor reads (up to 20s)
- ❌ No LCD updates
- ❌ No web server responses
- ✅ Watchdog is fed (no hardware reset)
- ✅ `yield()` allows background SDK tasks

If all 3 attempts fail = 60 seconds of blocked loop total (not continuous — the loop runs briefly between attempts).

### Survival mode

After 3 failures, `checkWiFi()` skips further reconnect attempts and just waits. During this time:
- ✅ All local functions work (sensors, LCD, alarm)
- ✅ API returns `wifi: "WAIT (Xs)"` with countdown
- ❌ Web UI cannot be reached
- After 2 total minutes disconnected → `ESP.restart()`

---

## 7. LCD Custom Characters & Display

### Custom characters (CGRAM slots 0-4)

| Slot | Symbol | Byte pattern | Used in |
|------|--------|--------------|---------|
| 0 | — | (unused) | Left empty: char code 0 would terminate a `String`/`char*` |
| 1 | ↑ | `04 0E 15 04 04 04 04 00` | Trend up (`getTrendSymbol`) |
| 2 | ↓ | `00 04 04 04 04 15 0E 04` | Trend down (`getTrendSymbol`) |
| 3 | ⚠ | `04 0E 1B 1B 1F 1B 1F 00` | Alarm status (triangle with `!`) |
| 4 | ° | `06 09 09 06 00 00 00 00` | After temperature values |

HD44780 uses only the 5 low bits of each row. The former heart glyph (slot 0, unused) and the warning glyph set bit 5, and the arrows had an asymmetric `1D` row; all of this was fixed (audit F-15).

### Display layout

```
Line 1: P:65°C↑ Z:55°C↓    (boiler + supply, 8 chars each)
Line 2: W:45°C  OK          (return + status)
```

**Column alignment:** The code pads each half to exactly 8 characters with spaces (`while ((int)line1.length() < 8) line1 += ' ';`). This ensures clean two-column layout even when one sensor shows `ERR`.

### Trend detection

```cpp
char getTrendSymbol(float current, const TrendBuffer &b) {
    float avg = trendAverage(b);                              // mean of last 30 readings (~60 s)
    if (isnan(current) || isnan(avg)) return ' ';             // window not full yet
    if (current > avg + TREND_THRESHOLD) return (char)1;      // ↑ rising
    if (current < avg - TREND_THRESHOLD) return (char)2;      // ↓ falling
    return ' ';                                               // stable (±0.4°C)
}
```

Comparing with the ~60 s average instead of the reading from 2 s earlier, with a 0.4°C threshold (above the 0.25°C sensor step), keeps the arrows from flickering on sensor noise. A missing reading (NaN) clears the window.

### Status indicators (right side of line 2)

| Displayed | Condition |
|-----------|-----------|
| ` OK` | No alarm, WiFi connected |
| `⚠ALARM!` | Alarm active, not silenced |
| `MUTED` | Alarm active but silenced |
| `NoWiFi` | WiFi disconnected, no alarm |

---

## 8. Button Debounce

The LCD backlight button uses a **two-stage non-blocking debounce**:

```cpp
bool reading = digitalRead(BUTTON_PIN);      // 1. Raw read

if (reading != lastButtonState) {            // 2. Signal changed?
    lastDebounceTime = millis();              //    Reset stabilization timer
}

if (millis() - lastDebounceTime > 50) {      // 3. Stable for 50ms?
    if (reading != stableButtonState) {       // 4. State actually changed?
        stableButtonState = reading;
        if (stableButtonState == LOW) {       // 5. Falling edge = press
            activateLcdBacklight();           //    Reset 30s timer
        }
    }
}

lastButtonState = reading;                    // 6. Store for next iteration
```

**Why `INPUT_PULLUP`?** The internal pull-up resistor keeps the pin at `HIGH` by default. When the button (connected to GND) is pressed, the pin goes `LOW`. The code detects the `HIGH→LOW` transition (falling edge).

**Backlight auto-off:**
```cpp
void checkLcdBacklight() {
    if (lcdBacklightOn && (millis() - lcdBacklightStart > LCD_BACKLIGHT_TIMEOUT)) {
        lcd.noBacklight();
        lcdBacklightOn = false;
    }
}
```

Each button press resets the 30-second timer. The backlight is off by default on boot, then activated for the initial setup screen.

---

## 9. Chunked JSON Streaming

The `/api/data` endpoint uses **chunked transfer encoding** to avoid out-of-memory crashes.

### The problem

A full 1440-record response would require ~35KB of JSON string buffers. The ESP8266 typically has only 20-40KB of free heap. Building the entire response in memory would crash.

### The solution

```cpp
server.setContentLength(CONTENT_LENGTH_UNKNOWN);  // Enable chunked mode
server.send(200, "application/json", "");          // Send headers
server.sendContent("[");                           // Open array

for (int i = 0; i < n; i++) {
    char buf[256];                                  // Tiny buffer per record
    snprintf(buf, sizeof(buf), "{...},");           // One JSON object
    server.sendContent(buf);                        // Stream immediately
    
    if (i % 50 == 0) ESP.wdtFeed();                // Feed watchdog
    yield();
}

server.sendContent("]");                            // Close array
```

**Peak heap usage:** ~256 bytes (one buffer) + TCP stack overhead — independent of the number of records.

### `handleStatus` — no chunking needed

The `/api/status` endpoint builds the entire JSON string in memory because it's small (~300 bytes):
```cpp
String json = "{";
json += "\"wifi\":\"" + getWiFiStatusString() + "\",";
// ... ~10 fields ...
json += "}}";
server.send(200, "application/json", json);
```

---

## 10. Memory Map

Approximate RAM usage on ESP8266 (80 KB DRAM total):

| Section | Size | Notes |
|---------|------|-------|
| History buffer | 10,080 B | 1440 × 7 bytes (packed) |
| HTML page buffer | 9,500 B | `h.reserve(9500)` in `pageHTML()` |
| WiFi stack + TCP | ~20 KB | ESP8266 SDK overhead |
| String temporaries | ~2 KB | Various `String` concatenations |
| LCD I2C buffer | ~256 B | LiquidCrystal_I2C internal |
| OneWire/Dallas | ~256 B | Sensor state |
| Web server objects | ~2 KB | Route handlers, connection state |
| **Total estimated** | **~44 KB** | |
| **Typical free heap** | **~28-36 KB** | Varies with WiFi state |

The 9.5KB HTML reserve in `pageHTML()` is important: `h.reserve(9500)` pre-allocates a single buffer that's reused on every `/` request, preventing heap fragmentation from repeated string concatenations.

The `StatusBar` in the React frontend marks heap values `< 20 KB` in red — this is a practical warning threshold based on typical ESP8266 behavior.

---

## 11. Edge Cases & Potential Bugs

### Bug: `firstReadDone` only set by PIEC sensor

```cpp
// In readTemperatures() — PIEC section:
if (valid) {
    lastTempPiec = p;
    sensorErrorsPiec = 0;
    firstReadDone = true;    // ← Only happens here
}
```

**Impact:** If the PIEC sensor never gets a valid reading (but ZASILANIE and POWROT work fine), `firstReadDone` stays `false` forever. The sensor-fault alarm condition `(firstReadDone && isnan(t))` is **permanently suppressed** — the buzzer will never sound for a sensor fault, even though the boiler sensor is clearly broken.

ZASILANIE and POWROT don't set `firstReadDone`, so even if they work, the flag stays false.

**Fix:** Set `firstReadDone = true` when *any* sensor gets a valid reading.

---

### ~~Bug: Ring buffer overflow edge case~~ (not a bug)

> **Correction (audit F-24):** this scenario cannot happen. When `histCount >= MAX_HISTORY` the condition `histCount < MAX_HISTORY` is false, so the `else` branch runs and nothing is written past the array. The text below is kept for reference only.

```cpp
void saveToHistory() {
    if (histCount < MAX_HISTORY) {
        history[histCount++] = e;
    } else {
        // ...
        histCount = MAX_HISTORY;
    }
}
```

If `histCount` somehow exceeds `MAX_HISTORY` (due to a memory corruption or previous bug), it stays in the `if` branch and writes past the array bounds. The `handleApi()` function has a defensive guard: `if (histCount > MAX_HISTORY) histCount = MAX_HISTORY;`, but `saveToHistory()` does not.

---

### Issue: Blocking WiFi = no sensor readings

During a 20-second reconnect attempt, the loop is blocked inside `checkWiFi()`. No sensor readings, LCD updates, or alarm evaluations happen.

**Worst case:** All 3 attempts fail — the loop is blocked for 60 total seconds. During this window, a critical temperature spike would not trigger the buzzer.

---

### Issue: No EEPROM persistence

The entire history buffer is RAM-only. Any power cycle (even a brief brownout) erases all 24 hours of accumulated data. The ESP8266 has ~512KB of flash EEPROM emulation available that could be used for periodic backups.

---

### Issue: `time_t` overflow (Year 2038)

Resolved: history entries store `ts` as `uint32_t`, which is valid until 2106 (and the ESP8266 Arduino core 3.x `time_t` is 64-bit anyway).

---

### Quirk: `delay(100)` before `ESP.restart()`

```cpp
// In checkWiFi():
delay(100);
ESP.restart();
```

`ESP.restart()` schedules a hardware reset and returns immediately. The `delay(100)` before it is unnecessary — it just adds 100ms of dead time.

---

### Quirk: `sensorErrorsPiec` safety clamp

```cpp
if (sensorErrorsPiec < 1000000) sensorErrorsPiec++;
```

At 2s per error, reaching 1,000,000 would take ~23 days of continuous failures. The clamp is unnecessary for a 32-bit `int` — it would take 68 years to overflow naturally. This is defensive programming with an excessively conservative threshold.

---

### Edge case: Dual web UIs check different sensors for alarm

| UI | Alarm checks |
|----|-------------|
| Embedded HTML (`pageHTML`) | `l.piec >= TEMP_THRESHOLD` — boiler only |
| LCD display (`updateLcd`) | `firstReadDone && isnan(p)` OR `p >= 75°C` — boiler only |
| React frontend (`App.jsx`) | **All three sensors** ≥ 75°C, or sensor errors > 10 |

The React frontend is more comprehensive — it shows alarm for overheating on ANY sensor, while the physical buzzer and LCD only monitor the boiler. This means the web UI could show an alarm state while the buzzer stays silent (e.g., supply overheating while boiler is normal).

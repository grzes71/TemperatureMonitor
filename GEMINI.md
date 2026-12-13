# Project Context for Gemini

## 🚀 Tech Stack
- **Language:** C++ (Arduino)
- **Platform:** ESP8266 (NodeMCU / Wemos D1 Mini)
- **Microcontroller:** Tensilica Xtensa L106 (32-bit), 80/160 MHz, ~80 KB DRAM, 4MB Flash (NodeMCU)
- **Database:** Ring buffer (1440 records = 24h history)
- **Web Framework:** ESP8266WebServer (built-in)
- **Frontend:** AJAX + własny wykres na `<canvas>` (HTML inline w kodzie, bez CDN); osobna aplikacja React/Vite w `frontend/`

## 🏗️ Project Structure
```
TemperatureMonitor/
├── TemperatureMonitor.ino          # Główny kod (~950 linii)
│   ├── WiFi config + reconnect logic
│   ├── REST API endpoints (/api/data, /api/status, /api/alarm/silence)
│   ├── Temperature sensors (DS18B20 x3)
│   ├── LCD 16x2 HD44780 I2C display
│   ├── Buzzer alarm system
│   ├── Ring buffer history manager
│   └── Inline HTML/JavaScript dashboard
├── README.md                        # Dokumentacja + troubleshooting
└── GEMINI.md                        # To jest ten plik
```

## 🛠️ Coding Standards & Preferences
- Używaj **C++ (Arduino style)** — `setup()` i `loop()` funkcje
- Wszystkie **stałe definiuj jako `#define`** (np. `#define BUZZER_PIN D6`, `#define TEMP_ALARM_THRESHOLD 75`)
- Wszystkie **zmienne globalne z prefiksem typu** (np. `float lastTempPiec`, `static unsigned long lastCheck`)
- **Komentarze w angielskim**, zwłaszcza w kodzie — polskie komentarze tylko dla sekcji konfiguracyjnych
- **Dokumentuj funkcje komentarzem** bezpośrednio nad deklaracją:
  ```cpp
  // Reads temperatures from all 3 DS18B20 sensors and validates ranges
  void readTemperatures() { ... }
  ```
- Używaj **`millis()`-based timing** (unikaj `delay()` w głównym loop)
- Kod powinien być **bare-metal/low-level** — minimalizuj allokacje, unikaj `std::vector`
- **Pin definitions** — zawsze na górze (GPIO mapping via `#define`)
- **Struktury danych** — przy potrzebie użyj `__attribute__((packed))` aby oszczędzić RAM (np. ring buffer)

## ⚠️ Important Rules
- **Nigdy nie modyfikuj adresy MAC czujników DS18B20** — są one unikalne i zweryfikowane fizycznie
- **Buffy History** — zawsze ring buffer, nigdy nie dynamiczne allokacje (~80 KB DRAM na dane)
- **WiFi reconnect** — Zawsze nieblokujący (bez pętli `while` czekających na WiFi); alarm i czujniki muszą działać bez WiFi, także od startu. 3 szybkie próby, potem co 5 min; restart dopiero po 30 min bez WiFi i nigdy w trakcie alarmu
- **Watchdog timer** — Zawsze włączony (software WDT ~3,2 s, hardware ~8 s; argument `ESP.wdtEnable()` jest ignorowany) + feed w loop/długich operacjach
- **Alarm logic** — awaria czujnika pieca = `sensorErrorsPiec > SENSOR_FAIL_THRESHOLD` (bez flagi `firstReadDone`, która blokowała alarm przy czujniku uszkodzonym od startu); wspólna funkcja `isAlarmActive()`
- **CORS headers** — Zawsze dodawaj `Access-Control-Allow-Origin: *` do API responses
- **NTP sync** — Synchronizuj czas z `pool.ntp.org` (CET timezone)
- **One-Wire pull-up** — 4.7kΩ między D5 a 3.3V jest OBOWIĄZKOWY
- **I2C address** — LCD może być na 0x27 lub 0x3F — zawsze konfigurowalny `#define LCD_I2C_ADDR`
- Nie twórz nowych bibliotek — używaj tylko open-source z Arduino Package Manager
- **Comments in English**, variable names in English, comments for config in Polish (legacy)

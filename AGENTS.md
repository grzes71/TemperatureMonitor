# AGENTS.md — wytyczne dla agentów AI

Ten plik opisuje, jak pracować z tym repozytorium. Czytają go agenci AI
(Claude Code przez `CLAUDE.md`, Codex, Gemini i inni). Dokumentacja projektu
i komunikacja z właścicielem są po polsku.

## Projekt w skrócie

Monitor temperatury kotłowni centralnego ogrzewania:

- **Firmware:** jeden szkic Arduino `TemperatureMonitor.ino` (C++, ESP8266
  NodeMCU / Wemos D1 Mini, rdzeń `esp8266:esp8266@3.1.2`). Trzy czujniki
  DS18B20 (Piec, Zasilanie, Powrót) na 1-Wire (D5), LCD HD44780 I2C 2×16,
  buzzer (D6), przycisk podświetlenia (D7), serwer WWW z wbudowanym dashboardem
  (HTML inline, wykres rysowany na `<canvas>`, bez CDN) i REST API.
- **Frontend:** osobna aplikacja React 19 + Vite w `frontend/` (vitest,
  ESLint), pobiera dane z API ESP.

## Struktura repozytorium

```
TemperatureMonitor/
├── TemperatureMonitor.ino     # Cały firmware (~950 linii)
├── secrets.h.example          # Szablon secrets.h (WiFi, ALARM_PIN, CORS)
├── frontend/                  # Aplikacja React/Vite (src/, testy *.test.jsx/js)
├── .github/workflows/ci.yml   # CI: frontend + kompilacja firmware
├── docs/AUDIT.md              # Audyt (F-01..F-25, S-01..S-15)
├── README.md                  # Dokumentacja użytkownika, sprzęt, troubleshooting
├── PROJECT.md                 # Algorytmy i logika
├── ANALYSIS.md                # Analiza wnętrza firmware
├── AGENTS.md                  # Ten plik
└── CLAUDE.md                  # Przekierowanie do AGENTS.md
```

Przy zmianie zachowania firmware lub API zaktualizuj też `README.md`,
`PROJECT.md` i/lub `ANALYSIS.md`, jeśli opisują zmieniany fragment.

## secrets.h

- `TemperatureMonitor.ino` wymaga pliku `secrets.h` obok szkicu
  (`#error`, jeśli go brak). Plik jest w `.gitignore`.
- Zawiera `WIFI_SSID`, `WIFI_PASSWORD`, `ALARM_PIN` (opcjonalny PIN wyciszania)
  i opcjonalnie `CORS_ALLOW_ORIGIN`.
- **Nigdy nie commituj `secrets.h` ani prawdziwych danych WiFi/PIN-u.** Historia
  repo była już czyszczona z hasła WiFi. Do kompilacji kopiuj
  `secrets.h.example` jako `secrets.h`.
- Nowe ustawienia „sekretne” dodawaj do `secrets.h.example` z domyślną
  wartością w szkicu (`#ifndef ... #define ... #endif`).

## Budowanie i testy

### Frontend

```bash
cd frontend
npm ci
npm run lint        # ESLint – musi być czysto
npx vitest run      # testy jednorazowo (npm test uruchamia tryb watch)
npm run build
```

Adres ESP ustawia `VITE_ESP_URL` w `frontend/.env.local`
(domyślnie `http://192.168.1.98`).

### Firmware

Wzorcem jest job `firmware` w `.github/workflows/ci.yml`:

```bash
INDEX=https://github.com/esp8266/Arduino/releases/download/3.1.2/package_esp8266com_index.json
arduino-cli core update-index --additional-urls "$INDEX"
arduino-cli core install esp8266:esp8266@3.1.2 --additional-urls "$INDEX"
arduino-cli lib install "OneWire@2.3.8" "DallasTemperature@4.1.0" "LiquidCrystal I2C@1.1.2"
# szkic musi leżeć w katalogu o tej samej nazwie co plik .ino
mkdir -p /tmp/TemperatureMonitor
cp TemperatureMonitor.ino /tmp/TemperatureMonitor/
cp secrets.h.example /tmp/TemperatureMonitor/secrets.h
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 --warnings default \
  --additional-urls "$INDEX" /tmp/TemperatureMonitor
```

Wskazówki dla środowisk z ograniczoną siecią (np. kontenery w chmurze):

- `downloads.arduino.cc` i `api.github.com` mogą być zablokowane. Pobierz
  arduino-cli o stałej wersji bezpośrednio z GitHub Releases, np.
  `https://github.com/arduino/arduino-cli/releases/download/v1.4.1/arduino-cli_1.4.1_Linux_64bit.tar.gz`.
  `core install esp8266:esp8266` działa z indeksem z GitHuba, nawet gdy
  `update-index` zgłasza błędy innych indeksów.
- Biblioteki można sklonować z GitHuba (`PaulStoffregen/OneWire`,
  `milesburton/Arduino-Temperature-Control-Library`,
  `johnrickman/LiquidCrystal_I2C`) do katalogu bibliotek arduino-cli.
- Gdy brakuje działającego `ctags` (wersja z dystrybucji nie współpracuje
  z arduino-cli): utwórz `Wrap/Wrap.ino`, który `#include`'uje kopię szkicu jako
  `tm_body.h` (z `secrets.h` obok), i podaj
  `--build-property runtime.tools.ctags.path=<katalog ze skryptem ctags kończącym się kodem 0>`.
  Dopisz w kopii deklaracje funkcji używanych przed definicją.
- **Taka kompilacja bez ctags ukrywa błędy prototypów Arduino IDE** (patrz
  niżej). Rozstrzygające jest CI w GitHub Actions z prawdziwym arduino-cli.

Sprzętu nie da się przetestować z poziomu agenta — w opisie PR zaznacz, co
wymaga sprawdzenia na urządzeniu (LCD, buzzer, czujniki, WiFi).

## Pułapki

- **Prototypy Arduino IDE/arduino-cli:** preprocesor wstawia automatyczne
  prototypy wszystkich funkcji **przed pierwszą definicją funkcji** w szkicu.
  Każdy typ (struct, enum, klasa) użyty w sygnaturze funkcji musi być
  zdefiniowany powyżej pierwszej funkcji, inaczej kompilacja w IDE/CI się
  wysypie (tak było z `TrendBuffer`).
- **Watchdog:** argument `ESP.wdtEnable()` jest ignorowany. Programowy WDT
  ~3,2 s, sprzętowy ~8 s. Żadna operacja w `loop()` nie może blokować dłużej
  niż ~3 s bez `yield()`/`delay()`/`ESP.wdtFeed()` (długie pętle, np.
  strumieniowanie historii, karmią watchdoga).
- **Pamięć:** ~80 KB DRAM. Historia to statyczny ring buffer (1440 rekordów
  `packed` po 7 B = 24 h); bez dynamicznych alokacji, `std::vector` ani
  dużych `String`. Duże odpowiedzi JSON wysyłaj w kawałkach (chunked).
- **`time_t` w rdzeniu 3.x ma 8 B** — w strukturach do zapisu używaj `uint32_t`.

## Kod alarmu — zmieniaj ostrożnie

Alarm chroni prawdziwą kotłownię. Każda zmiana w tej logice wymaga
uzasadnienia w PR i wyraźnej informacji, że trzeba ją sprawdzić na sprzęcie.

- Wspólna funkcja `isAlarmActive()` decyduje o buzzerze, LCD i API.
- Przegrzanie z histerezą: włączenie przy `TEMP_ALARM_THRESHOLD` (75 °C) po
  `OVERHEAT_CONFIRM_READINGS` kolejnych odczytach, wyłączenie poniżej
  75 − `TEMP_ALARM_HYSTERESIS` (72 °C). Nagły skok do dokładnie 85 °C (wartość
  DS18B20 po zaniku zasilania) jest odrzucany jako błąd odczytu.
- Awaria czujnika pieca = `sensorErrorsPiec > SENSOR_FAIL_THRESHOLD`. Bez flag
  typu `firstReadDone` — czujnik uszkodzony od startu też musi włączyć alarm.
- Wyciszenie tylko gdy alarm jest aktywny, wyłącznie przez `POST
  /api/alarm/silence` z nagłówkiem `X-Alarm-Pin` (gdy `ALARM_PIN` niepusty),
  z blokadą po błędnych próbach.
- **WiFi zawsze nieblokujące** (żadnych pętli `while` czekających na sieć).
  Alarm, pomiary i LCD muszą działać bez WiFi, także od startu. Restart
  dopiero po 30 min bez WiFi i **nigdy w trakcie alarmu**.
- Nie zmieniaj adresów DS18B20 (`T_PIEC`, `T_ZASILANIE`, `T_POWROT`) — są
  przypisane do fizycznych czujników.

## API

- `GET /api/data` — historia, `GET /api/status` — temperatury, stan alarmu
  (`alarm{active,reason,silenced,silenceLeft}`), `pinRequired`, diagnostyka;
  `POST /api/alarm/silence` — wyciszenie.
- Każda odpowiedź API ma nagłówki CORS (`CORS_ALLOW_ORIGIN`, domyślnie `*`)
  i obsługę `OPTIONS`. Zmiana formatu API wymaga zmian we frontendzie
  (`frontend/src/api/espApi.js`) i w testach.

## Konwencje kodu

Firmware:

- Styl Arduino: `setup()` / `loop()`, czas oparty na `millis()` — bez `delay()`
  w głównej pętli.
- Piny i stałe konfiguracyjne na górze pliku jako `#define` (np.
  `LCD_I2C_ADDR`, który bywa 0x27 lub 0x3F — musi zostać konfigurowalny);
  rozmiary i progi mogą być `const`.
- Nazwy zmiennych i funkcji po angielsku (z polskimi członami jak
  `Piec`/`Zas`/`Pow`, jak w istniejącym kodzie). Komentarze w kodzie są po
  polsku — pisz w stylu otoczenia. Krótki komentarz nad funkcją opisujący,
  co robi.
- Tylko biblioteki z Arduino Library Manager; nie twórz własnych bibliotek.
- NTP: `pool.ntp.org`, strefa CET/CEST.

Frontend:

- Komponenty funkcyjne React, CSS Modules (`*.module.css`), testy obok kodu
  (`*.test.jsx`/`*.test.js`, Testing Library + vitest).
- Stan alarmu pochodzi z firmware (`/api/status`), frontend nie liczy go sam.

## Git i PR

- Commity i opisy PR po polsku. Przy poprawkach z audytu podawaj ID
  (np. „F-12”).
- Przed PR: lint + testy + build frontendu, kompilacja firmware (lub zielone CI).
- Hardware (rezystor pull-up 4,7 kΩ D5–3,3 V, zasilanie LCD z 5 V) opisuje
  `README.md`.

# 🔥 Monitor Kotłowni CO

System monitoringu temperatury kotłowni centralnego ogrzewania na ESP8266 z wyświetlaczem LCD, alarmem dźwiękowym i interfejsem webowym.

![ESP8266](https://img.shields.io/badge/ESP8266-NodeMCU-blue)
![DS18B20](https://img.shields.io/badge/Czujniki-DS18B20%20x3-green)
![HD44780](https://img.shields.io/badge/Wyświetlacz-HD44780%20I2C%202x16-purple)
![License](https://img.shields.io/badge/Licencja-MIT-gray)

---

## ✨ Funkcje

- **Monitor temperatury** — 3 czujniki DS18B20 (Piec, Zasilanie, Powrót), odczyt co 2 sekundy
- **Alarm dźwiękowy** — buzzer przy temp ≥ 75°C lub przy awarii czujnika
- **Wyświetlacz LCD** — HD44780 I2C 2×16, trendy temperatur (↑↓), status alarmu; podświetlenie włączane przyciskiem na 30 s
- **Interfejs webowy** — responsywny dashboard z wykresem (rysowany lokalnie, działa bez internetu) i wyciszaniem alarmu, oraz osobna aplikacja React w `frontend/`
- **API RESTful** — historia, status i stan alarmu, wyciszanie przez `POST` z PIN-em, pełna obsługa CORS
- **Historia 24h** — ring buffer, 1440 rekordów (1 na minutę)
- **WiFi reconnect** — nieblokujący, alarm i pomiary działają także bez WiFi (również od startu)
- **Diagnostyka** — liczniki błędów czujników, status WiFi, heap monitoring

---

## 📦 Wymagania sprzętowe

| Komponent | Model | Ilość |
|-----------|-------|-------|
| Mikrokontroler | ESP8266 (NodeMCU / Wemos D1 Mini) | 1 |
| Czujnik temperatury | DS18B20 (wodoodporna wersja zalecana) | 3 |
| Wyświetlacz | HD44780 I2C 2×16 | 1 |
| Rezystor pull-up | 4.7kΩ | 1 |
| Buzzer | Aktywny 5V | 1 |
| Zasilacz | 5V / 1A | 1 |

---

## 🔌 Schemat podłączenia

```
ESP8266
┌──────────────┐
│              │
│ D1 (SCL) ────┼──── SCL  ┐
│ D2 (SDA) ────┼──── SDA  ├── HD44780 I2C
│ VIN (5V) ────┼──── VCC  │
│ GND ─────────┼──── GND  ┘
│              │
│ D5 ──────────┼──── Data ┐
│ 3.3V ───┬────┼──── VDD  ├── DS18B20 (x3, magistrala wspólna)
│         │    │──── GND  ┘
│         │    │
│         └── 4.7kΩ (pull-up na Data)
│              │
│ D6 ──────────┼──── (+) ──┐
│ GND ─────────┼──── (-) ──┴── Buzzer
│              │
│ D7 ──────────┼──── (+) ──┐
│ GND ─────────┼──── (-) ──┴── Przycisk podświetlenia LCD (NO, pull-up INPUT_PULLUP)
│              │
└──────────────┘
```

### Pinout

| Pin | GPIO | Funkcja |
|-----|------|---------|
| D1 | GPIO5 | I2C SCL (wyświetlacz) |
| D2 | GPIO4 | I2C SDA (wyświetlacz) |
| D5 | GPIO14 | 1-Wire (czujniki DS18B20) |
| D6 | GPIO12 | Buzzer |
| D7 | GPIO13 | Przycisk podświetlenia LCD |
| VIN (5V) | – | Zasilanie wyświetlacza |

> Wyświetlacz z konwerterem I2C zasilaj z 5 V (pin VIN przy zasilaniu ESP z USB); przy 3,3 V napisy są blade.
> Linie SDA/SCL mogą zostać na 3,3 V. Rezystor 4,7 kΩ między D5 a 3,3 V jest obowiązkowy – bez niego
> przy pracy WiFi i LCD odczyty 1-Wire zaczynają zwracać błędy.

---

## 📥 Instalacja

### 1. Wymagania programowe

- **Arduino IDE** 1.8.x lub nowsze (albo `arduino-cli`)
- **ESP8266 Board Package** 3.1.x (CI kompiluje na `esp8266:esp8266@3.1.2`).
  Adres menedżera płytek: `https://arduino.esp8266.com/stable/package_esp8266com_index.json`

### 2. Biblioteki

```
Sketch → Include Library → Manage Libraries
```

| Biblioteka | Autor | Wersja w CI | Cel |
|-----------|-------|-------------|-----|
| OneWire | Paul Stoffregen | 2.3.8 | Komunikacja z DS18B20 |
| DallasTemperature | Miles Burton | 4.1.0 | Odczyt temperatur |
| LiquidCrystal I2C | Frank de Brabander | 1.1.2 | Wyświetlacz HD44780 I2C |

### 3. Konfiguracja

Dane WiFi są w osobnym pliku `secrets.h`, który nie trafia do repozytorium (jest w `.gitignore`).
Skopiuj szablon `secrets.h.example` jako `secrets.h` (w katalogu ze szkicem) i wpisz swoje dane:

```cpp
#define WIFI_SSID     "TWOJA_SIEC_WIFI"
#define WIFI_PASSWORD "TWOJE_HASLO"
#define ALARM_PIN     "1234"   // PIN do wyciszania alarmu przez WWW (opcjonalny)
// #define CORS_ALLOW_ORIGIN "http://192.168.1.10:5173"  // opcjonalnie zamiast "*"
```

Bez pliku `secrets.h` kompilacja zatrzyma się z czytelnym komunikatem.
Jeśli w istniejącym `secrets.h` nie ma `ALARM_PIN`, wyciszenie działa bez PIN-u (ale tylko przez `POST`).

Adres IP ustawiasz w sekcji `1. KONFIGURACJA SIECI` w `TemperatureMonitor.ino`:

```cpp
IPAddress local_IP(192, 168, 1, 98);   // wolny IP w sieci
IPAddress gateway(192, 168, 1, 1);     // bramka routera
```

### 4. Adresy czujników

Każdy DS18B20 ma unikalny adres. Odczytaj je szkicem skanującym `scan_sensors.ino` (jego kod jest w sekcji [Szkice pomocnicze](#-szkice-pomocnicze) – skopiuj go do nowego szkicu w Arduino IDE), następnie zaktualizuj w kodzie:

```cpp
DeviceAddress T_PIEC      = { 0x28, 0x75, 0x02, 0x63, 0xB1, 0x22, 0x08, 0x73 };
DeviceAddress T_ZASILANIE = { 0x28, 0xA9, 0x21, 0x24, 0x61, 0x22, 0x06, 0x1C };
DeviceAddress T_POWROT    = { 0x28, 0x8A, 0x82, 0x4E, 0x81, 0x22, 0x0B, 0x3F };
```

### 5. Adres I2C wyświetlacza

Najczęściej `0x27` lub `0x3F`. Jeśli wyświetlacz nie działa, zmień:

```cpp
#define LCD_I2C_ADDR 0x3F
```

Możesz też skorzystać ze szkicu skanującego I2C `scan_i2c.ino` (kod w sekcji [Szkice pomocnicze](#-szkice-pomocnicze)).

### 6. Wgrywanie

1. Podłącz ESP8266 USB do komputera
2. W Arduino IDE wybierz:
   - **Board:** NodeMCU 1.0 (ESP-12E Module)
   - **Upload Speed:** 115200
   - **Port:** COM3 (lub odpowiedni)
3. Kliknij **Upload**
4. Otwórz przeglądarkę: `http://192.168.1.98`

---

## 📱 Interfejs webowy

Wbudowany dashboard jest serwowany przez ESP. Otwórz `http://[IP_ESP]` w przeglądarce w tej samej sieci:

```
┌─────────────────────────────────────────┐
│         🔥 Monitor Kotłowni             │
├─────────────────────────────────────────┤
│ WiFi: OK | IP: 192.168.1.98 | Uptime: … │
│ Heap | Records | Reconnects             │
│ Błędy czujników: Piec:0 Zas:0 Pow:0     │
├─────────────────────────────────────────┤
│   ⚠️ ALARM! …        [🔕 Wycisz (10 min)] │  (tylko gdy alarm aktywny)
├─────────────────────────────────────────┤
│  ┌─────────┐ ┌──────────┐ ┌──────────┐ │
│  │  Kocioł │ │Zasilanie │ │  Powrót  │ │
│  │  65°C   │ │  55°C    │ │  45°C    │ │
│  └─────────┘ └──────────┘ └──────────┘ │
├─────────────────────────────────────────┤
│  ┌─────────────────────────────────┐    │
│  │         Wykres 60 min           │    │
│  │  ─── Piec  ─── Zas  ─── Pow   │    │
│  └─────────────────────────────────┘    │
└─────────────────────────────────────────┘
```

- Status i temperatury odświeżają się co 5 s (`/api/status`), wykres co 60 s (`/api/data?n=60`).
- Stan alarmu (komunikat, przyczyna, czas wyciszenia) pochodzi z firmware.
- Przycisk **Wycisz** pojawia się tylko przy aktywnym alarmie; gdy ustawiony jest `ALARM_PIN`,
  strona pyta o PIN.
- Wykres jest rysowany własnym kodem na `<canvas>` – strona nie pobiera nic z internetu.

### Aplikacja React (`frontend/`)

Opcjonalny, rozbudowany dashboard (React 19 + Vite), który łączy się z API urządzenia.
Adres ESP ustawiasz w `frontend/.env.local`:

```bash
VITE_ESP_URL=http://192.168.1.98   # domyślna wartość
```

```bash
cd frontend
npm ci
npm run dev        # serwer deweloperski
npx vitest run     # testy
npm run build      # wersja produkcyjna w frontend/dist
```

---

## 📺 Wyświetlacz LCD

Aktualizacja co 2 sekundy. Podświetlenie włącza przycisk na D7 – gaśnie po 30 s od ostatniego naciśnięcia.

```
┌────────────────┐
│P:65°C↑ Z:55°C↓│   Linia 1: Piec + Zasilanie
│W:45°C  OK      │   Linia 2: Powrót + Status
└────────────────┘
```

### Symbole custom char

| Symbol | Znaczenie |
|--------|-----------|
| `↑` | Temperatura rośnie (odczyt > średnia z ostatnich 60 s + 0,4°C) |
| `↓` | Temperatura maleje (odczyt < średnia z ostatnich 60 s − 0,4°C) |
| `⚠` | Alarm aktywny |
| `°` | Stopień temperatury |

### Stany statusu (prawa strona linii 2)

| Status | Znaczenie |
|--------|-----------|
| `OK` | Wszystko działa normalnie |
| `⚠ALARM!` | Przegrzanie lub awaria czujnika pieca |
| `MUTED` | Alarm wyciszony (max 10 min) |
| `NoWiFi` | Brak połączenia sieciowego |

Czujnik bez danych (ponad 10 błędnych odczytów z rzędu) wyświetla się jako `P:ERR`, `Z:ERR` lub `W:ERR`.

---

## 🔌 API Reference

Baza URL: `http://192.168.1.98`

Wszystkie endpointy wspierają CORS (`Access-Control-Allow-Origin`, domyślnie `*`, zmiana przez `CORS_ALLOW_ORIGIN` w `secrets.h`).

### GET `/api/data?n=60`

Pobiera ostatnie N rekordów historii.

| Parametr | Typ | Default | Max | Opis |
|----------|-----|---------|-----|------|
| `n` | int | 60 | 1440 | Liczba rekordów; jeśli n > liczby dostępnych rekordów, zwraca tyle ile jest (clamp do histCount) |

**Response** `200 application/json`:
```json
[
  {
    "ts": 1736611200,
    "piec": 65,
    "zasilanie": 55,
    "powrot": 45
  },
  {
    "ts": 1736611260,
    "piec": 66,
    "zasilanie": null,
    "powrot": 44
  }
]
```

> Pola `piec`, `zasilanie`, `powrot` mają wartość `null`, gdy dany czujnik był niedostępny w momencie zapisu rekordu.

---

### GET `/api/status`

Zwraca pełny status systemu.

**Response** `200 application/json`:
```json
{
  "wifi": "OK",
  "ip": "192.168.1.98",
  "uptime": "5h 23m 45s",
  "heap": 28456,
  "records": 324,
  "reconnects": 0,
  "silenced": false,
  "sensorErrors": {
    "piec": 0,
    "zasilanie": 0,
    "powrot": 0
  },
  "temps": {
    "piec": 65.25,
    "zasilanie": 55.5,
    "powrot": null
  },
  "alarm": {
    "active": false,
    "reason": null,
    "silenced": false,
    "silenceLeft": 0,
    "threshold": 75
  },
  "pinRequired": true
}
```

- `temps` – bieżące odczyty (odświeżane co 2 s), `null` = brak danych z czujnika.
- `alarm` – stan alarmu liczony przez firmware (ten sam, który steruje buzzerem i LCD).
  `reason`: `"overheat"` (przegrzanie pieca), `"sensor"` (awaria czujnika pieca) lub `null`.
  `silenceLeft` – ile sekund zostało do końca wyciszenia.
- `pinRequired` – czy wyciszenie wymaga PIN-u (`ALARM_PIN` w `secrets.h`).

| Pole `wifi` | Znaczenie |
|-------------|-----------|
| `OK` | Połączono |
| `RECONNECT` | Próba reconnect |
| `WAIT (Xs)` | Odliczanie do restartu |

---

### POST `/api/alarm/silence`

Wycisza aktywny alarm na 10 minut. Wyciszenie kasuje się wcześniej, gdy alarm ustąpi.
Gdy alarmu nie ma, nic nie jest wyciszane (brak „wyciszenia na zapas”).

Wymaga metody `POST` i nagłówka `X-Alarm-Pin` z PIN-em ustawionym w `secrets.h`
(`#define ALARM_PIN "1234"`). Przy pustym `ALARM_PIN` PIN nie jest sprawdzany.
`GET` zwraca `405`, więc alarmu nie wyciszy zwykły link, obrazek `<img>` na obcej
stronie ani podgląd linku w komunikatorze.

```bash
curl -X POST -H "X-Alarm-Pin: 1234" http://192.168.1.98/api/alarm/silence
```

**Response** `200 application/json`:
```json
{
  "msg": "Alarm wyciszony na 10 minut",
  "silenced": true
}
```

Bez aktywnego alarmu: `{"msg": "Brak aktywnego alarmu - nie ma czego wyciszac", "silenced": false}`.

| Kod | Znaczenie |
|-----|-----------|
| `403` | Błędny PIN |
| `429` | 5 błędnych PIN-ów z rzędu – blokada na 60 s |
| `405` | Użyto `GET` zamiast `POST` |

Opcjonalnie `#define CORS_ALLOW_ORIGIN "http://adres-frontendu:5173"` w `secrets.h`
ogranicza CORS do jednego adresu (domyślnie `*`).

---

### OPTIONS `/api/*`

CORS preflight — dostępne dla wszystkich endpointów API.

**Response:** `204 No Content`

---

## ⚙️ Architektura

### Timing

| Zadanie | Interwał | Funkcja |
|---------|----------|---------|
| Odczyt czujników + Alarm + LCD | 2s | `updateAlarm()` (w tym `readTemperatures()`) + `updateLcd()` |
| Zapis do historii | 60s | `saveToHistory()` |
| Sprawdzenie WiFi | 15s | `checkWiFi()` |
| Timeout podświetlenia LCD | 30s | `checkLcdBacklight()` |
| Odświeżanie dashboardu: status / wykres | 5s / 60s | JavaScript `setInterval()` |

### Ring Buffer

- **Rozmiar:** 1440 rekordów × 7 bajtów = ~10 KB
- **Pojemność:** 24 godziny (1 rekord/minutę)
- **Struktura:** `packed struct` — timestamp (4B) + 3 temperatury (1B każda)
- **API zawsze zwraca ostatnie N rekordów** (nie pierwsze)

### WiFi Reconnect Strategy

Obsługa WiFi jest nieblokująca: `WiFi.begin()` wywoływane jest raz, a `loop()` tylko sprawdza
`WiFi.status()`. Pomiary, buzzer, LCD i przycisk działają cały czas, także podczas łączenia.

```
Start bez WiFi (20s oczekiwania, pomiary i alarm działają) ──► praca offline ("No WiFi!")
                                                                       │
Rozłączenie wykryte (sprawdzanie co 15s) ◄─────────────────────────────┘
        │
        ▼
  Próby 1-3: WiFi.begin(), timeout 20s każda (bez blokowania pętli)
        │ FAILED
        ▼
  Kolejna próba co 5 min + wbudowany auto-reconnect ESP8266
        │ 30 minut bez WiFi i brak aktywnego alarmu
        ▼
  ESP.restart()
```

### Alarm Logic

```
alarmActive = (sensorErrorsPiec > 10)          // awaria czujnika (także od startu)
           || overheatActive                   // przegrzanie z histerezą

overheatActive włącza się po 2 kolejnych odczytach >= 75°C (~2 s)
               wyłącza się dopiero przy temp < 72°C (histereza 3°C)
```

- Po ponad 10 kolejnych błędach odczytu (~22s) → `lastTempPiec = NAN` → alarm (`reason: "sensor"`)
- Próg 10 błędów chroni przed fałszywym alarmem przy starcie i pojedynczych błędach odczytu;
  czujnik uszkodzony od włączenia też wywoła alarm (~22s po starcie)
- Wyciszenie działa dla obu typów alarmu, auto-reset po 10 minutach lub gdy alarm ustąpi
- Ten sam licznik błędów działa dla wszystkich trzech czujników: po >10 błędach Zasilanie/Powrót pokazują `ERR` na LCD i `null` w API (bez alarmu)
- Odczyt dokładnie 85,0°C (wartość DS18B20 po resecie zasilania) jest odrzucany jako błąd, jeśli nie ma wcześniejszego odczytu albo temperatura skoczyła o >10°C

### Czujniki DS18B20

- **Rozdzielczość:** 10-bit (±0.25°C)
- **Tryb:** synchroniczny (`setWaitForConversion(true)`)
- **Walidacja:** każdy czujnik osobno — awaria jednego nie blokuje pozostałych
- **Zakres walidacji:** -40°C do 120°C

---

## 🛠️ Troubleshooting

| Problem | Możliwa przyczyna | Rozwiązanie |
|---------|-------------------|-------------|
| LCD: `NoWiFi`, brak dashboardu | Brak WiFi | Sprawdź SSID, hasło, zasięg (2.4GHz!). Alarm działa dalej |
| Czujnik pokazuje `ERR` (LCD) / `null` (API) | Brak odczytu (`DEVICE_DISCONNECTED`) | Sprawdź okablowanie, pull-up 4.7kΩ, adres |
| Wyświetlacz ciemny | Błędny adres I2C | Zmień `LCD_I2C_ADDR` na `0x3F` |
| Wyświetlacz bez tekstu | Źle ustawiony kontrast | Wyreguluj potencjometr na module I2C |
| Alarm ~20s po starcie | Czujnik pieca nie odpowiada | Sprawdź okablowanie i adres czujnika pieca |
| Wyciszenie zwraca `403` / `429` | Błędny PIN / blokada po 5 próbach | Sprawdź `ALARM_PIN` w `secrets.h`, odczekaj 60 s |
| Wyświetlacz zgasł | Timeout podświetlenia (30 s) | Naciśnij przycisk na D7 |
| Pusty wykres („Brak danych”) | Historia jeszcze pusta | Pierwszy punkt zapisuje się 60 s po starcie – odczekaj minutę |
| Heap < 20KB | Memory leak | Sprawdź uptime — może wymagać restartu |

---

## 📁 Struktura projektu

```
TemperatureMonitor/
├── TemperatureMonitor.ino    # Firmware ESP8266 (czujniki, alarm, LCD, API, wbudowany dashboard)
├── secrets.h.example         # Szablon danych WiFi i PIN-u – skopiuj jako secrets.h (poza repo)
├── frontend/                 # Dashboard React/Vite (opcjonalny, łączy się z API urządzenia)
├── .github/workflows/ci.yml  # CI: lint/testy/build frontendu + kompilacja firmware
├── docs/AUDIT.md             # Audyt projektu
├── PROJECT.md, ANALYSIS.md   # Dokumentacja projektu i analiza firmware
├── AGENTS.md, CLAUDE.md      # Wytyczne dla agentów AI
└── README.md                 # Ten plik
```

## 🧰 Szkice pomocnicze

Poniższe szkice nie są osobnymi plikami w repozytorium. Aby ich użyć, utwórz nowy szkic w Arduino IDE, wklej kod i wgraj go na ESP8266, a wynik odczytaj w Monitorze portu szeregowego (115200 bodów). Potem wgraj z powrotem `TemperatureMonitor.ino`.

### scan_sensors.ino

```cpp
#include <OneWire.h>
#include <DallasTemperature.h>

OneWire oneWire(D5);
DallasTemperature sensors(&oneWire);

void setup() {
  Serial.begin(115200);
  sensors.begin();

  Serial.print("Znaleziono czujników: ");
  Serial.println(sensors.getDeviceCount());

  DeviceAddress addr;
  for (int i = 0; i < sensors.getDeviceCount(); i++) {
    if (sensors.getAddress(addr, i)) {
      Serial.print("Czujnik #"); Serial.print(i); Serial.print(": { ");
      for (uint8_t j = 0; j < 8; j++) {
        Serial.print("0x");
        if (addr[j] < 16) Serial.print("0");
        Serial.print(addr[j], HEX);
        if (j < 7) Serial.print(", ");
      }
      Serial.println(" }");

      sensors.requestTemperatures();
      Serial.print("  Temperatura: ");
      Serial.print(sensors.getTempC(addr));
      Serial.println("°C\n");
    }
  }
}
void loop() {}
```

### scan_i2c.ino

```cpp
#include <Wire.h>

void setup() {
  Wire.begin();
  Serial.begin(115200);
  Serial.println("Skanowanie I2C...");

  for (uint8_t addr = 0x01; addr < 0x7F; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print("Znaleziono urządzenie na: 0x");
      Serial.println(addr, HEX);
    }
  }
  Serial.println("Gotowe.");
}
void loop() {}
```

---

## 📄 Licencja

MIT — użyj dowolnie, na własną odpowiedzialność.
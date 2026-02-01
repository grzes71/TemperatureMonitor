# 🔥 Monitor Kotłowni - Dokumentacja Techniczna

## Spis treści
1. [Opis projektu](#opis-projektu)
2. [Specyfikacja sprzętowa](#specyfikacja-sprzętowa)
3. [Architektura systemu](#architektura-systemu)
4. [Instalacja i konfiguracja](#instalacja-i-konfiguracja)
5. [API Reference](#api-reference)
6. [Algorytmy i logika](#algorytmy-i-logika)
7. [Bezpieczeństwo](#bezpieczeństwo)
8. [Troubleshooting](#troubleshooting)
9. [Changelog](#changelog)

---

## Opis projektu

System monitoringu temperatury kotłowni centralnego ogrzewania oparty na mikrokontrolerze ESP8266. Zapewnia:
- **Monitoring w czasie rzeczywistym** trzech punktów pomiarowych
- **System alarmowy** przy przekroczeniu progu temperatury lub awarii czujnika
- **Interfejs webowy** z wizualizacją danych
- **Historię pomiarów** do 24 godzin (1440 rekordów)
- **API RESTful** z obsługą CORS

### Główne funkcje
- ✅ Pomiar temperatury co 2 sekundy
- ✅ Alarm dźwiękowy (buzzer) przy temp ≥ 75°C lub awarii czujnika
- ✅ Wyciszanie alarmu na 10 minut
- ✅ Automatyczny reconnect WiFi (3 próby przed restartem)
- ✅ Ring buffer dla historii 24h
- ✅ Responsywny interfejs webowy
- ✅ Diagnostyka błędów czujników

---

## Specyfikacja sprzętowa

### Wymagane komponenty

| Komponent | Model | Ilość | Uwagi |
|-----------|-------|-------|-------|
| Mikrokontroler | ESP8266 (NodeMCU, Wemos D1 Mini) | 1 | Min. 4MB Flash |
| Czujnik temperatury | DS18B20 | 3 | Wodoodporne wersje zalecane |
| Rezystor pull-up | 4.7kΩ | 1 | Dla magistrali 1-Wire |
| Buzzer | Aktywny 5V | 1 | Lub pasywny z generatorem |
| Zasilacz | 5V/1A USB | 1 | Stabilne zasilanie |

### Schemat podłączenia

```
ESP8266          DS18B20 (x3)
┌─────────┐      ┌──────────┐
│         │      │          │
│ D5 ─────┼──────┤ Data     │
│         │  │   │          │
│ 3.3V ───┼──┼───┤ VDD      │
│         │  │   │          │
│ GND ────┼──┼───┤ GND      │
│         │  │   └──────────┘
│         │  │
│         │  └── 4.7kΩ (pull-up)
│         │
│ D6 ─────┼───── Buzzer (+)
│         │
│ GND ────┼───── Buzzer (-)
│         │
└─────────┘
```

### Pinout

| Pin ESP8266 | Funkcja | Opis |
|-------------|---------|------|
| D5 (GPIO14) | ONE_WIRE_BUS | Magistrala 1-Wire dla DS18B20 |
| D6 (GPIO12) | BUZZER_PIN | Wyjście sterujące buzzerem |
| 3.3V | VCC | Zasilanie czujników (może być 5V dla DS18B20) |
| GND | Ground | Masa wspólna |

### Adresy czujników DS18B20

```cpp
T_PIEC      = 0x28, 0x75, 0x02, 0x63, 0xB1, 0x22, 0x08, 0x73
T_ZASILANIE = 0x28, 0xA9, 0x21, 0x24, 0x61, 0x22, 0x06, 0x1C
T_POWROT    = 0x28, 0x8A, 0x82, 0x4E, 0x81, 0x22, 0x0B, 0x3F
```

> **Uwaga:** Adresy należy zmienić na właściwe dla Twoich czujników! Użyj skryptu skanującego magistralę 1-Wire.

---

## Architektura systemu

### Diagram bloków

```
┌──────────────────────────────────────────────────────┐
│                    ESP8266 GŁÓWNY                     │
├──────────────────────────────────────────────────────┤
│                                                       │
│  ┌─────────────┐  ┌──────────────┐  ┌────────────┐  │
│  │   WiFi      │  │   Czujniki   │  │   Alarm    │  │
│  │ Management  │  │   DS18B20    │  │   Buzzer   │  │
│  │             │  │   (3x)       │  │            │  │
│  │ - Reconnect │  │ - 10-bit res │  │ - Temp≥75  │  │
│  │ - 3 próby   │  │ - 200ms conv │  │ - Awaria   │  │
│  │ - Restart   │  │ - Co 2s      │  │ - Wycisz   │  │
│  └─────────────┘  └──────────────┘  └────────────┘  │
│                                                       │
│  ┌─────────────┐  ┌──────────────┐  ┌────────────┐  │
│  │ Ring Buffer │  │  Web Server  │  │    NTP     │  │
│  │ 1440 records│  │   Port 80    │  │  Sync CET  │  │
│  │ ~24h @1min  │  │   + CORS     │  │            │  │
│  └─────────────┘  └──────────────┘  └────────────┘  │
│                                                       │
└──────────────────────────────────────────────────────┘
                         │
                         ▼
              ┌──────────────────────┐
              │   Interfejs WWW      │
              │ - Chart.js wykresy   │
              │ - Real-time update   │
              │ - Diagnostyka        │
              └──────────────────────┘
```

### Przepływ danych

```
┌─────────────────────────────────────────────────────────┐
│                    LOOP (główna pętla)                   │
└─────────────────────────────────────────────────────────┘
                         │
    ┌────────────────────┼────────────────────┐
    │                    │                    │
    ▼                    ▼                    ▼
┌─────────┐      ┌──────────────┐     ┌─────────────┐
│  WiFi   │      │ Odczyt+Alarm │     │   Historia  │
│  Check  │      │   (co 2s)    │     │  (co 60s)   │
│(co 15s) │      └──────────────┘     └─────────────┘
└─────────┘              │                    │
                         ▼                    ▼
              ┌──────────────────┐   ┌──────────────┐
              │ readTemperatures │   │ saveToHistory│
              │  - DS18B20 read  │   │ - Ring buffer│
              │  - Validation    │   │ - Timestamp  │
              │  - Cache update  │   │              │
              └──────────────────┘   └──────────────┘
                         │
                         ▼
              ┌──────────────────┐
              │  Alarm Logic     │
              │  - Temp ≥ 75°C   │
              │  - Sensor fail   │
              │  - Silenced?     │
              └──────────────────┘
                         │
                         ▼
              ┌──────────────────┐
              │  Buzzer Control  │
              │  digitalWrite()  │
              └──────────────────┘
```

---

## Instalacja i konfiguracja

### 1. Wymagania programowe

- **Arduino IDE** 1.8.x lub nowsze
- **ESP8266 Board Package** 3.0.0+
- **Biblioteki:**
  - ESP8266WiFi (wbudowana)
  - ESP8266WebServer (wbudowana)
  - OneWire
  - DallasTemperature

### 2. Instalacja bibliotek

W Arduino IDE:
```
Sketch → Include Library → Manage Libraries
```

Zainstaluj:
- `OneWire` by Paul Stoffregen
- `DallasTemperature` by Miles Burton

### 3. Konfiguracja sieci

Edytuj w kodzie:

```cpp
// ====== 1. KONFIGURACJA SIECI ======
const char* ssid = "TWOJA_SIEC_WIFI";
const char* password = "TWOJE_HASLO";

IPAddress local_IP(192, 168, 1, 99);    // Zmień na wolny IP
IPAddress gateway(192, 168, 1, 1);       // Bramka routera
IPAddress subnet(255, 255, 255, 0);
IPAddress dns(8, 8, 8, 8);
```

### 4. Konfiguracja czujników

**Skanowanie adresów DS18B20:**

```cpp
// Sketch testowy do znalezienia adresów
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
  for(int i=0; i<sensors.getDeviceCount(); i++) {
    if(sensors.getAddress(addr, i)) {
      Serial.print("Czujnik ");
      Serial.print(i);
      Serial.print(": ");
      for(uint8_t j=0; j<8; j++) {
        Serial.print("0x");
        if(addr[j] < 16) Serial.print("0");
        Serial.print(addr[j], HEX);
        if(j < 7) Serial.print(", ");
      }
      Serial.println();
    }
  }
}

void loop() {}
```

### 5. Wgrywanie firmware

1. Podłącz ESP8266 do komputera (USB)
2. Wybierz w Arduino IDE:
   - **Board:** "NodeMCU 1.0 (ESP-12E Module)" lub odpowiedni
   - **Upload Speed:** 115200
   - **CPU Frequency:** 80 MHz
   - **Flash Size:** 4MB (FS:2MB OTA:~1019KB)
   - **Port:** COM3 (lub odpowiedni)
3. Kliknij **Upload**
4. Poczekaj na "Hard resetting via RTS pin..."

### 6. Pierwsze uruchomienie

1. Otwórz Serial Monitor (115200 baud)
2. Sprawdź logi:
   ```
   === Monitor Kotłowni - Start ===
   WiFi: Połączono! IP: 192.168.1.99
   HTTP server started
   === Gotowy do pracy ===
   ```
3. Otwórz przeglądarkę: `http://192.168.1.99`

---

## API Reference

Wszystkie endpointy wspierają **CORS** (`Access-Control-Allow-Origin: *`)

### GET `/`

Zwraca interfejs webowy (HTML).

**Response:** `text/html`

---

### GET `/api/data?n=60`

Pobiera historię pomiarów.

**Parametry:**
- `n` (opcjonalny) - liczba rekordów do pobrania (domyślnie: 60, max: 1440)

**Response:** `application/json`

```json
[
  {
    "ts": 1736611200,      // Unix timestamp
    "piec": 65,            // Temperatura pieca [°C]
    "zasilanie": 55,       // Temperatura zasilania [°C]
    "powrot": 45           // Temperatura powrotu [°C]
  },
  // ... więcej rekordów
]
```

**Przykład:**
```bash
curl http://192.168.1.99/api/data?n=10
```

---

### GET `/api/status`

Zwraca status systemu.

**Response:** `application/json`

```json
{
  "wifi": "OK",                    // "OK" | "RECONNECT" | "WAIT (47s)"
  "ip": "192.168.1.99",
  "uptime": "5h 23m 45s",
  "heap": 28456,                   // Wolna pamięć RAM [bajty]
  "records": 324,                  // Liczba rekordów w historii
  "reconnects": 0,                 // Liczba prób reconnect WiFi
  "silenced": false,               // Czy alarm wyciszony
  "sensorErrors": {
    "piec": 0,                     // Liczba błędów czujnika pieca
    "zasilanie": 0,
    "powrot": 0
  }
}
```

**Przykład:**
```bash
curl http://192.168.1.99/api/status
```

---

### GET `/api/alarm/silence`

Wycisza alarm na 10 minut.

**Response:** `application/json`

```json
{
  "msg": "Alarm wyciszony na 10 minut"
}
```

**Przykład:**
```bash
curl http://192.168.1.99/api/alarm/silence
```

**Uwaga:** Po 10 minutach alarm zostanie automatycznie włączony.

---

### OPTIONS `/api/*`

CORS preflight dla wszystkich endpointów API.

**Response:** `204 No Content`

**Headers:**
```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, OPTIONS
Access-Control-Allow-Headers: Content-Type
```

---

## Algorytmy i logika

### 1. Ring Buffer (Historia pomiarów)

**Struktura danych:**
```cpp
struct Entry {
  time_t ts;      // 4 bajty - Unix timestamp
  int8_t tPiec;   // 1 bajt  - Temperatura pieca [-128..127°C]
  int8_t tZas;    // 1 bajt  - Temperatura zasilania
  int8_t tPow;    // 1 bajt  - Temperatura powrotu
};                // Razem: 7 bajtów (packed)

Entry history[1440];  // 1440 × 7B = 10,080 bajtów (~10KB)
```

**Algorytm zapisu:**
```
IF histCount < MAX_HISTORY:
    history[histCount++] = newEntry
ELSE:
    history[histStart] = newEntry
    histStart = (histStart + 1) % MAX_HISTORY
    histCount = MAX_HISTORY
```

**Algorytm odczytu ostatnich N rekordów:**
```
startOffset = histCount - n

FOR i = 0 TO n-1:
    IF histCount < MAX_HISTORY:
        idx = startOffset + i
    ELSE:
        idx = (histStart + MAX_HISTORY - n + i) % MAX_HISTORY
    
    return history[idx]
```

**Przykład (pełny bufor):**
```
histStart = 500 (najstarszy rekord)
MAX_HISTORY = 1440
n = 60 (chcemy ostatnie 60)

Ostatnie 60 to indeksy: 440, 441, ..., 499
Wzór: (500 + 1440 - 60 + i) % 1440 = (1880 + i) % 1440
```

---

### 2. WiFi Reconnect Strategy

**Strategia wielopoziomowa:**

```
┌─────────────────────────────────────────────┐
│ Poziom 1: Normalna praca (WiFi OK)          │
│ - Sprawdzanie co 15s                        │
└─────────────────────────────────────────────┘
                  │
                  ▼ (Rozłączenie wykryte)
┌─────────────────────────────────────────────┐
│ Poziom 2: Próby reconnect                   │
│ - 3 próby × 20s timeout                     │
│ - Total: max 60s                            │
│ - System DZIAŁA (pomiary, alarm aktywny)    │
└─────────────────────────────────────────────┘
                  │
                  ▼ (Wszystkie próby failed)
┌─────────────────────────────────────────────┐
│ Poziom 3: Tryb przetrwania                  │
│ - Czekanie 2 minuty                         │
│ - System DZIAŁA (pomiary, alarm aktywny)    │
│ - Licznik odliczania w interfejsie          │
└─────────────────────────────────────────────┘
                  │
                  ▼ (Brak reconnect po 2 min)
┌─────────────────────────────────────────────┐
│ Poziom 4: Restart ESP                       │
│ - ESP.restart()                             │
│ - Powrót do Poziomu 1                       │
└─────────────────────────────────────────────┘
```

**Parametry (konfigurowalne):**
```cpp
WIFI_CHECK_INTERVAL = 15000;      // 15s
WIFI_RECONNECT_TIMEOUT = 20000;   // 20s
WIFI_RESTART_TIMEOUT = 120000;    // 2 min
MAX_RECONNECT_ATTEMPTS = 3;
```

---

### 3. Alarm Logic

**Warunki włączenia alarmu:**

```cpp
alarmActive = (firstReadDone && isnan(t)) || (!isnan(t) && t >= 75);
//             └──────────────────────┘     └─────────────────────┘
//              AWARIA CZUJNIKA              PRZEGRZANIE
```

**Tabela prawdy:**

| firstReadDone | isnan(t) | t ≥ 75°C | Alarm | Powód |
|---------------|----------|----------|-------|-------|
| false | true | - | ❌ | Start systemu (brak fałszywego alarmu) |
| true | true | - | ✅ | Awaria czujnika (kabelek, uszkodzenie) |
| true | false | false | ❌ | Temperatura OK |
| true | false | true | ✅ | Przegrzanie kotła |

**Detekcja awarii czujnika:**

```
Przy każdym odczycie:
  IF czujnik OK:
      sensorErrors = 0
      firstReadDone = true
  ELSE:
      sensorErrors++
      IF sensorErrors > 10:
          lastTemp = NAN  // Po 20s błędów (10 × 2s)
```

**Wyciszanie alarmu:**

```
Przy kliknięciu "Wycisz":
  alarmSilenced = true
  alarmSilenceStart = millis()

Co 2 sekundy sprawdź:
  IF alarmSilenced AND (millis() - alarmSilenceStart > 600000):
      alarmSilenced = false  // 10 minut minęło
```

---

### 4. Timing czujników DS18B20

**Rozdzielczość vs Czas konwersji:**

| Rozdzielczość | Dokładność | Czas | delay() |
|---------------|------------|------|---------|
| 9-bit | ±0.5°C | 93.75 ms | 100 ms |
| **10-bit** | **±0.25°C** | **187.5 ms** | **200 ms** ✅ |
| 11-bit | ±0.125°C | 375 ms | 400 ms |
| 12-bit | ±0.0625°C | 750 ms | 800 ms |

**Wybór: 10-bit (±0.25°C)**
- Wystarczająca dokładność dla CO
- Szybki odczyt (200ms)
- Nie blokuje loop() na długo

**Sekwencja odczytu:**
```
1. requestTemperatures()  // Rozpocznij konwersję
2. delay(200)             // Czekaj na zakończenie
3. getTempC()             // Odczytaj wartość
```

---

## Bezpieczeństwo

### 1. Watchdog Timer

System używa Hardware Watchdog Timer ESP8266:

```cpp
ESP.wdtEnable(8000);  // 8 sekund timeout
```

**Feedowanie watchdoga:**
- W każdej iteracji `loop()`
- Podczas WiFi reconnect
- Podczas długich operacji (np. streaming API)

**Efekt:** Automatyczny restart przy zawieszeniu systemu.

---

### 2. Walidacja danych czujników

**Zakres temperatur:**
```cpp
if (temp >= -40 && temp <= 120) {
    // OK
} else {
    // Błąd - poza zakresem
}
```

**Sprawdzanie disconnected:**
```cpp
if (temp == DEVICE_DISCONNECTED_C) {
    // Czujnik odłączony
}
```

**Ochrona przed overflow:**
```cpp
if (sensorErrors < 1000000) sensorErrors++;
```

---

### 3. Ochrona pamięci

**Ring buffer bounds check:**
```cpp
if (histCount > MAX_HISTORY) histCount = MAX_HISTORY;
```

**String reserve:**
```cpp
String h;
if (!h.reserve(9500)) {
    return "<html><body>Brak pamieci</body></html>";
}
```

---

### 4. CORS Security

**Wszystkie endpointy wspierają CORS:**
```
Access-Control-Allow-Origin: *
```

⚠️ **Uwaga:** W produkcji rozważ ograniczenie do konkretnych domen:
```cpp
server.sendHeader("Access-Control-Allow-Origin", "http://twoja-domena.pl");
```

---

## Troubleshooting

### Problem: ESP nie łączy się z WiFi

**Objawy:**
- Serial Monitor: brak IP
- Restart co ~20 sekund

**Rozwiązania:**
1. Sprawdź SSID i hasło w kodzie
2. Sprawdź czy router ma wolne IP (192.168.1.99)
3. Sprawdź zasięg WiFi (esp. 2.4GHz only!)
4. Wyłącz filtrowanie MAC w routerze (tymczasowo)

**Debug:**
```cpp
Serial.begin(115200);
Serial.println(WiFi.status());
// WL_CONNECTED = 3
// WL_NO_SSID_AVAIL = 1
// WL_CONNECT_FAILED = 4
```

---

### Problem: Czujniki pokazują -127°C

**Przyczyna:** `DEVICE_DISCONNECTED_C`

**Możliwe powody:**
1. Złe podłączenie (sprawdź okablowanie)
2. Brak rezystora pull-up 4.7kΩ
3. Nieprawidłowy adres czujnika w kodzie
4. Uszkodzony czujnik

**Rozwiązanie:**
```cpp
// Użyj skryptu skanującego magistralę:
sensors.begin();
Serial.print("Znaleziono: ");
Serial.println(sensors.getDeviceCount());
```

---

### Problem: Alarm uruchamia się przy starcie

**Przyczyna:** `lastTempPiec = NAN` przed pierwszym odczytem

**Rozwiązanie:** Już naprawione w kodzie:
```cpp
bool firstReadDone = false;  // Flaga pierwszego odczytu
```

Alarm włącza się tylko gdy:
- `firstReadDone == true` (już był odczyt)
- I czujnik zwraca NAN (awaria)

---

### Problem: Wykres nie aktualizuje się

**Możliwe przyczyny:**

1. **Brak połączenia z internetem** → Chart.js nie załadował się
   - Rozwiązanie: Użyj lokalnej kopii Chart.js

2. **CORS error** w konsoli
   - Rozwiązanie: Już naprawione (OPTIONS handler)

3. **Przeglądarka cache'uje stronę**
   - Rozwiązanie: Ctrl+F5 (hard refresh)

**Debug w konsoli przeglądarki:**
```javascript
fetch('/api/data?n=10')
  .then(r => r.json())
  .then(d => console.log(d));
```

---

### Problem: Duże zużycie pamięci (heap)

**Normalne wartości:**
- Po starcie: ~30-35 KB wolnej pamięci
- Po godzinie pracy: ~28-32 KB

**Jeśli < 20 KB:**
1. Memory leak w String operations
2. Zbyt duży HTML (>9500 bajtów)

**Monitoring:**
```cpp
Serial.print("Free heap: ");
Serial.println(ESP.getFreeHeap());
```

---

### Problem: Watchdog reset

**Objawy:**
```
Soft WDT reset
Exception (0):
```

**Przyczyny:**
1. `delay()` > 8000 ms bez `ESP.wdtFeed()`
2. Nieskończona pętla w kodzie
3. Zbyt długa operacja blokująca

**Rozwiązanie:**
- Dodaj `yield()` w długich pętlach
- Dodaj `ESP.wdtFeed()` co max 5 sekund

---

## Changelog

### v1.0.0 (2025-01-11) - Wersja finalna

**✨ Nowe funkcje:**
- Monitor temperatury 3 czujników DS18B20
- Alarm przy temp ≥ 75°C lub awarii czujnika
- Wyciszanie alarmu na 10 minut
- Interfejs webowy z wykresami (Chart.js)
- API RESTful z pełnym CORS
- Historia 24h (1440 rekordów)
- WiFi reconnect (3 próby przed restartem)

**🔧 Optymalizacje:**
- Ring buffer dla efektywnej pamięci
- Zunifikowany timer (odczyt + alarm co 2s)
- Walidacja każdego czujnika osobno
- Ochrona przed fałszywym alarmem przy starcie
- Prawidłowy timing DS18B20 (200ms dla 10-bit)

**🐛 Naprawione błędy:**
- Błędne indeksowanie ring buffera (pobieranie pierwszych zamiast ostatnich N)
- Duplikacja handlera `/api/status`
- Brak CORS OPTIONS dla `/api/alarm/silence`
- Zbyt krótki delay dla konwersji 10-bit (było 100ms → 200ms)
- Awaria jednego czujnika blokowała wszystkie

**📚 Dokumentacja:**
- Pełna dokumentacja techniczna
- Schematy połączeń
- API reference
- Troubleshooting guide

---

## Licencja

MIT License - użyj dowolnie, na własną odpowiedzialność.

---

## Autor

Projekt wykonany dla systemu monitoringu kotłowni CO.

**Kontakt:** [Twój email/GitHub]

---

## Załączniki

### Przykładowy kod skanowania czujników

```cpp
#include <OneWire.h>
#include <DallasTemperature.h>

#define ONE_WIRE_BUS D5

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);

void setup() {
  Serial.begin(115200);
  sensors.begin();
  
  Serial.println("\n=== Skanowanie magistrali 1-Wire ===");
  Serial.print("Znaleziono czujników: ");
  Serial.println(sensors.getDeviceCount());
  Serial.println();
  
  DeviceAddress addr;
  for(int i = 0; i < sensors.getDeviceCount(); i++) {
    if(sensors.getAddress(addr, i)) {
      Serial.print("Czujnik #");
      Serial.print(i);
      Serial.print(": { ");
      
      for(uint8_t j = 0; j < 8; j++) {
        Serial.print("0x");
        if(addr[j] < 16) Serial.print("0");
        Serial.print(addr[j], HEX);
        if(j < 7) Serial.print(", ");
      }
      Serial.println(" }");
      
      // Test odczytu
      sensors.requestTemperatures();
      float temp = sensors.getTempC(addr);
      Serial.print("  Temperatura: ");
      Serial.print(temp);
      Serial.println("°C");
      Serial.println();
    }
  }
}

void loop() {}
```

### Przykład integracji z Home Assistant

```yaml
# configuration.yaml
sensor:
  - platform: rest
    name: "Kotłownia - Piec"
    resource: "http://192.168.1.99/api/data?n=1"
    value_template: "{{ value_json[0].piec }}"
    unit_of_measurement: "°C"
    scan_interval: 30
    
  - platform: rest
    name: "Kotłownia - Zasilanie"
    resource: "http://192.168.1.99/api/data?n=1"
    value_template: "{{ value_json[0].
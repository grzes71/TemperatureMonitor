---

## Algorytmy i logika

### 1. Ring Buffer (Historia pomiarów)

**Struktura danych:**
```cpp
struct __attribute__((packed)) Entry {
  uint32_t ts;    // 4 bajty - Unix timestamp (nie time_t: w core 3.x ma 8 B)
  int8_t tPiec;   // 1 bajt  - Temperatura pieca [-128..127°C]
  int8_t tZas;    // 1 bajt  - Temperatura zasilania
  int8_t tPow;    // 1 bajt  - Temperatura powrotu
};                // Razem: 7 bajtów

Entry history[1440];  // 1440 × 7B = 10,080 bajtów (~10KB)
int histStart = 0;    // Indeks najstarszego
int histCount = 0;    // Liczba rekordów (max 1440)
```

**Algorytm zapisu:**

Rekordy są zapisywane zawsze — także gdy jeden lub dwa czujniki są niedostępne.
Brakujące wartości są oznaczane sentinelem `INT8_MIN` (-128) i zwracane przez API jako `null`.

```
newEntry.tX = isnan(lastTempX) ? INT8_MIN : round(lastTempX)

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

---

### 2. WiFi Reconnect Strategy

```
┌─────────────────────────────────────────┐
│ Rozłączenie wykryte (co 15s check)     │
└────────────┬────────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────┐
│ Próba 1/3 (timeout 20s)                 │
│ WiFi.disconnect() + WiFi.begin()        │
└────────────┬────────────────────────────┘
             │ FAILED
             ▼
┌─────────────────────────────────────────┐
│ Próba 2/3 (timeout 20s)                 │
└────────────┬────────────────────────────┘
             │ FAILED
             ▼
┌─────────────────────────────────────────┐
│ Próba 3/3 (timeout 20s)                 │
└────────────┬────────────────────────────┘
             │ FAILED
             ▼
┌─────────────────────────────────────────┐
│ Tryb przetrwania (2 minuty)             │
│ System DZIAŁA (pomiary, alarm, LCD!)    │
└────────────┬────────────────────────────┘
             │ Brak reconnect
             ▼
┌─────────────────────────────────────────┐
│ ESP.restart()                           │
└─────────────────────────────────────────┘
```

**Parametry:**
```cpp
WIFI_CHECK_INTERVAL = 15000;       // 15s
WIFI_RECONNECT_TIMEOUT = 20000;    // 20s
WIFI_RESTART_TIMEOUT = 120000;     // 2 min
MAX_RECONNECT_ATTEMPTS = 3;
```

---

### 3. Alarm Logic

**Warunki włączenia alarmu:**
```cpp
alarmActive = (firstReadDone && isnan(temp))   // awaria czujnika
           || (!isnan(temp) && temp >= 75°C)   // przegrzanie
```

**Tabela prawdy:**

| firstReadDone | isnan(temp) | temp ≥ 75°C | Alarm | Powód |
|---------------|-------------|-------------|-------|-------|
| false | true | - | ❌ | Start - brak fałszywego alarmu |
| true | true | - | ✅ | Awaria czujnika (po 10 błędach) |
| true | false | false | ❌ | Temperatura OK |
| true | false | true | ✅ | Przegrzanie kotła |

**Detekcja awarii czujnika:**
```
Przy każdym odczycie (co 2s):
  IF czujnik OK:
      sensorErrors = 0
      firstReadDone = true
  ELSE:
      sensorErrors++
      IF sensorErrors > 10:
          lastTemp = NAN  // Po 20s błędów (10 × 2s)
```

---

### 4. LCD Backlight Management

**Stany podświetlenia:**
```
┌─────────────────────────────────┐
│ OFF (domyślny)                  │
│ - Oszczędność energii (~75mA)   │
└────────────┬────────────────────┘
             │ Przycisk wciśnięty
             ▼
┌─────────────────────────────────┐
│ ON (przez 30 sekund)            │
│ - lcd.backlight()               │
│ - Timer start                   │
└────────────┬────────────────────┘
             │ Timeout 30s
             ▼
┌─────────────────────────────────┐
│ OFF (automatycznie)             │
│ - lcd.noBacklight()             │
└─────────────────────────────────┘

Każde wciśnięcie → reset timera do 30s
```

**Kod:**
```cpp
#define LCD_BACKLIGHT_TIMEOUT 30000  // 30 sekund

void activateLcdBacklight() {
  if (!lcdBacklightOn) lcd.backlight();
  lcdBacklightOn = true;
  lcdBacklightStart = millis();  // Reset timera
}

void checkLcdBacklight() {
  if (lcdBacklightOn && 
      (millis() - lcdBacklightStart > LCD_BACKLIGHT_TIMEOUT)) {
    lcd.noBacklight();
    lcdBacklightOn = false;
  }
}
```

---

### 5. Button Debounce (nieblokujący)

**Problem drgań styków:**
```
Rzeczywiste kliknięcie:
    ┌──────────────────────┐
────┘                      └──── Idealnie
    
Z drganiami:
    ┌┐┌┐┌──────────────┐┌┐┌┐
────┘└┘└┘              └┘└┘└──── Rzeczywistość
     ^^^^^^^^
     Drgania (bounce)
```

**Algorytm debounce (3 zmienne):**
```cpp
bool lastButtonState = HIGH;      // Ostatni RAW odczyt
bool stableButtonState = HIGH;    // Stabilny stan (po debounce)
unsigned long lastDebounceTime = 0;
const unsigned long DEBOUNCE_DELAY = 50;  // 50ms

// W loop():
bool reading = digitalRead(BUTTON_PIN);

// 1. Wykryj JAKĄKOLWIEK zmianę
if (reading != lastButtonState) {
  lastDebounceTime = millis();  // Reset timera
}

// 2. Sprawdź stabilność (50ms bez zmian)
if (millis() - lastDebounceTime > DEBOUNCE_DELAY) {
  // 3. Porównaj z poprzednim stabilnym stanem
  if (reading != stableButtonState) {
    stableButtonState = reading;  // Nowy stabilny stan
    
    // 4. Detekcja naciśnięcia (HIGH → LOW)
    if (stableButtonState == LOW) {
      activateLcdBacklight();  // Akcja
    }
  }
}

// 5. Zapisz RAW dla następnej iteracji
lastButtonState = reading;
```

**Dlaczego 3 zmienne?**
- `reading` - aktualny RAW odczyt (local)
- `lastButtonState` - poprzedni RAW (do wykrywania zmian)
- `stableButtonState` - potwierdzony stan (do detekcji akcji)

**Nieblokujący = brak `delay()`**
- Loop() działa płynnie
- WiFi, alarm, watchdog nie są zakłócane
- Profesjonalny standard

---

### 6. Czujniki DS18B20 (synchroniczny odczyt)

**Rozdzielczość vs Czas:**

| Rozdzielczość | Dokładność | Czas konwersji |
|---------------|------------|----------------|
| 9-bit | ±0.5°C | 93.75 ms |
| **10-bit** | **±0.25°C** | **187.5 ms** ⭐ |
| 11-bit | ±0.125°C | 375 ms |
| 12-bit | ±0.0625°C | 750 ms |

**Wybór: 10-bit** - złoty środek (wystarczająca dokładność, szybki odczyt)

**Tryb synchroniczny:**
```cpp
sensors.setWaitForConversion(true);  // Biblioteka czeka na konwersję

// W readTemperatures():
sensors.requestTemperatures();  // Blokuje się na ~187.5ms
// Teraz GWARANTOWANE że konwersja się skończyła ✅

float temp = sensors.getTempC(address);  // Poprawne dane
```

**Dlaczego NIE async?**
```cpp
// ❌ ŹLE:
sensors.setWaitForConversion(false);
sensors.requestTemperatures();
delay(200);  // Zgadywanie, może nie wystarczyć!

// ✅ DOBRZE:
sensors.setWaitForConversion(true);
sensors.requestTemperatures();  // Czeka dokładnie ile trzeba
// Brak delay(), brak zgadywania
```

---

## Bezpieczeństwo

### 1. Watchdog Timer

```cpp
ESP.wdtEnable(0);  // argument jest ignorowany przez ESP8266 Arduino core
```

Czasów watchdoga nie da się ustawić: programowy WDT resetuje po ~3,2 s bez
`ESP.wdtFeed()`/`yield()`/`delay()`, a sprzętowy po ~8 s.

**Feedowanie:**
- W każdej iteracji `loop()`
- Podczas WiFi reconnect
- Podczas długich operacji API

**Efekt:** Automatyczny restart przy zawieszeniu

---

### 2. Walidacja czujników

**Niezależna walidacja:**
```cpp
// Każdy czujnik OSOBNO - awaria jednego nie blokuje innych

if (temp != DEVICE_DISCONNECTED_C && temp >= -40 && temp <= 120) {
  lastTemp = temp;
  sensorErrors = 0;
} else {
  sensorErrors++;
  if (sensorErrors > 10) lastTemp = NAN;  // Po 20s błędów
}
```

**Zakres:** -40°C do 120°C (rozsądny dla CO)

---

### 3. Ochrona pamięci

**Bounds checking:**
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

**Wszystkie endpointy:**
```
Access-Control-Allow-Origin: *
```

⚠️ **Produkcja:** Rozważ ograniczenie:
```cpp
server.sendHeader("Access-Control-Allow-Origin", "http://twoja-domena.pl");
```

---

### 5. Kondensatory filtrujące

**Ochrona przed skokami napięcia:**
```
C1 (1000µF) - magazyn energii (skoki WiFi)
C2 (100nF)  - filtr wysokich częstotliwości
```

**Efekt:**
- Stabilne zasilanie podczas WiFi TX
- Brak resetów watchdoga
- Dłuższa żywotność ESP

---

## Troubleshooting

### Problem: ESP nie łączy się z WiFi

**Objawy:** Brak IP, restart co ~20s

**Rozwiązania:**
1. Sprawdź SSID i hasło
2. Sprawdź czy IP 192.168.1.98 jest wolne
3. Sprawdź zasięg WiFi (tylko 2.4GHz!)
4. Wyłącz filtrowanie MAC w routerze

**Debug:**
```cpp
Serial.println(WiFi.status());
// WL_CONNECTED = 3
// WL_NO_SSID_AVAIL = 1
```

---

### Problem: Czujniki pokazują -127°C

**Przyczyna:** `DEVICE_DISCONNECTED_C`

**Możliwe powody:**
1. Złe podłączenie (sprawdź okablowanie)
2. Brak rezystora 4.7kΩ pull-up
3. Nieprawidłowy adres czujnika w kodzie
4. Uszkodzony czujnik

**Rozwiązanie:** Użyj skryptu skanującego magistralę

---

### Problem: LCD bez podświetlenia (ciemny)

**Możliwe przyczyny:**
1. ✅ To normalne - domyślnie OFF
2. Wciśnij przycisk (D7)
3. Sprawdź czy przycisk podłączony do GND
4. Sprawdź adres I2C (0x27 vs 0x3F)

---

### Problem: LCD bez tekstu (ale podświetlone)

**Rozwiązanie:**
- Dostosuj kontrast (potencjometr na module I2C)
- Obróć śrubkę aż zobaczysz znaki

---

### Problem: Przycisk nie działa

**Sprawdź:**
1. Połączenie D7 ↔ przycisk ↔ GND
2. Przycisk **chwilowy**, nie przełącznik
3. Serial Monitor - dodaj debug:
   ```cpp
   Serial.print("Button: ");
   Serial.println(digitalRead(BUTTON_PIN));
   ```

---

### Problem: Alarm przy starcie

**Przyczyna:** Bug w kodzie (powinien być naprawiony)

**Sprawdź:**
```cpp
bool firstReadDone = false;  // Flaga pierwszego odczytu
```

Alarm włącza się tylko gdy `firstReadDone == true` I czujnik zwraca NAN

---

### Problem: Losowe NAN na czujnikach

**Przyczyna:** Bug w kodzie (powinien być naprawiony)

**Sprawdź:**
```cpp
sensors.setWaitForConversion(true);  // Synchroniczny!
// NIE async + delay()
```

---

### Problem: Heap < 20KB

**Normalne wartości:**
- Po starcie: ~30-35 KB
- Po godzinie: ~28-32 KB

**Jeśli < 20 KB:**
- Możliwy memory leak
- Zbyt duży HTML (>9500 bajtów)

**Monitoring:**
```cpp
Serial.println(ESP.getFreeHeap());
```

---

## Changelog

### v2.0.0 (2025-01-12) - Aktualna wersja

**✨ Nowe funkcje:**
- **LCD podświetlenie on-demand** — domyślnie OFF, włącza się przyciskiem na 30s
- **Przycisk sterowania LCD** — podłączony do D7, nieblokujący debounce
- **Kondensatory filtrujące** — 1000µF + 100nF dla stabilnego zasilania
- Zaktualizowana dokumentacja z kompletnymi schematami

**🔧 Optymalizacje:**
- **Nieblokujący debounce przycisku** — profesjonalny algorytm (3 zmienne)
- **Synchroniczny odczyt DS18B20** — `setWaitForConversion(true)` zamiast async+delay
- Poprawiona logika ring buffera (ostatnie N rekordów, nie pierwsze)
- Rozdzielone role zmiennych w debounce (lastButtonState vs stableButtonState)

**🐛 Naprawione błędy:**
- Błędne indeksowanie ring buffera
- Duplikacja handlera `/api/status`
- Brak CORS OPTIONS dla `/api/alarm/silence`
- Zbyt krótki delay dla konwersji 10-bit (100ms → usunięty, sync mode)
- Mieszanie ról zmiennych w debounce (podwójne/brak wykrycia kliknięć)

**📚 Dokumentacja:**
- Kompletne schematy połączeń (ASCII + tabele)
- Szczegółowy pinout NodeMCU v3
- Algorytmy i timing
- Rozszerzony troubleshooting
- Specyfikacja zasilania i poboru prądu

---

### v1.0.0 (2025-01-11) - Pierwsza wersja

**✨ Funkcje podstawowe:**
- Monitor temperatury 3 czujników DS18B20
- Alarm przy temp ≥ 75°C lub awarii czujnika
- Wyciszanie alarmu na 10 minut
- Interfejs webowy z wykresami (Chart.js)
- API RESTful z CORS
- Historia 24h (1440 rekordów)
- WiFi reconnect (3 próby przed restartem)
- LCD HD44780 I2C 2×16 (podświetlenie zawsze ON)

---

## Licencja

MIT License - użyj dowolnie, na własną odpowiedzialność.

---

## Autor

Projekt: Monitor Kotłowni CO  
Wersja: 2.0.0  
Data: 2025-01-12

**Kontakt:** [Twój email/GitHub]

---

## Załączniki

### Lista zakupów (BOM)

| # | Komponent | Specyfikacja | Ilość | Cena (~PLN) |
|---|-----------|--------------|-------|-------------|
| 1 | NodeMCU v3 | ESP8266 ESP-12E | 1 | 15 |
| 2 | DS18B20 | Wodoodporny, 1m kabel | 3 | 15 (3×5) |
| 3 | LCD HD44780 | I2C, 2×16, niebieski | 1 | 12 |
| 4 | Buzzer | Aktywny 5V | 1 | 2 |
| 5 | Przycisk | Tact Switch 6×6mm | 1 | 1 |
| 6 | Rezystor | 4.7kΩ 1/4W | 1 | 0.20 |
| 7 | Kondensator | 1000µF 16V elektrolityczny | 1 | 1.50 |
| 8 | Kondensator | 100nF ceramiczny | 1 | 0.50 |
| 9 | Zasilacz | 5V 1A USB | 1 | 10 |
| 10 | Kabel USB | USB-A to Micro-B | 1 | 5 |
| 11 | Przewody | Dupont żeńskie (20 szt) | 1 zestaw | 5 |
| 12 | Płytka proto | 5×7 cm (opcjonalna) | 1 | 3 |
| | | | **RAZEM:** | **~71 zł** |

---

### Integracja z Home Assistant

```yaml
# configuration.yaml
sensor:
  - platform: rest
    name: "Kotłownia - Piec"
    resource: "http://192.168.1.98/api/data?n=1"
    value_template: "{{ value_json[0].piec }}"
    unit_of_measurement: "°C"
    scan_interval: 30
    
  - platform: rest
    name: "Kotłownia - Zasilanie"
    resource: "http://192.168.1.98/api/data?n=1"
    value_template: "{{ value_json[0].zasilanie }}"
    unit_of_measurement: "°C"
    scan_interval: 30
    
  - platform: rest
    name: "Kotłownia - Powrót"
    resource: "http://192.168.1.98/api/data?n=1"
    value_template: "{{ value_json[0].powrot }}"
    unit_of_measurement: "°C"
    scan_interval: 30

binary_sensor:
  - platform: rest
    name: "Kotłownia - Alarm"
    resource: "http://192.168.1.98/api/status"
    value_template: "{{ value_json.silenced == false }}"
    device_class: problem

automation:
  - alias: "Kotłownia - Alarm Push"
    trigger:
      - platform: state
        entity_id: binary_sensor.kotlownia_alarm
        to: 'on'
    action:
      - service: notify.mobile_app
        data:
          title: "⚠️ ALARM KOTŁOWNIA"
          message: "Wysoka temperatura lub awaria czujnika!"
```

---

**Koniec dokumentacji v2.0.0** 🔥# 🔥 Monitor Kotłowni - Dokumentacja Techniczna v2.0

## Spis treści
1. [Opis projektu](#opis-projektu)
2. [Specyfikacja sprzętowa](#specyfikacja-sprzętowa)
3. [Schemat połączeń](#schemat-połączeń)
4. [Architektura systemu](#architektura-systemu)
5. [Instalacja i konfiguracja](#instalacja-i-konfiguracja)
6. [API Reference](#api-reference)
7. [Algorytmy i logika](#algorytmy-i-logika)
8. [Bezpieczeństwo](#bezpieczeństwo)
9. [Troubleshooting](#troubleshooting)
10. [Changelog](#changelog)

---

## Opis projektu

System monitoringu temperatury kotłowni centralnego ogrzewania oparty na mikrokontrolerze ESP8266 (NodeMCU v3). Zapewnia:

- **Monitoring w czasie rzeczywistym** trzech punktów pomiarowych (co 2 sekundy)
- **Wyświetlacz LCD I2C** 2×16 z podświetleniem sterowanym przyciskiem
- **System alarmowy** przy przekroczeniu progu temperatury lub awarii czujnika
- **Interfejs webowy** z wizualizacją danych (wykres rysowany lokalnie na `<canvas>`, bez CDN)
- **Historię pomiarów** do 24 godzin (1440 rekordów)
- **API RESTful** z pełną obsługą CORS

### Główne funkcje v2.0
- ✅ Pomiar temperatury co 2 sekundy (DS18B20, 10-bit, synchroniczny)
- ✅ Alarm dźwiękowy (buzzer) przy temp ≥ 75°C lub awarii czujnika
- ✅ Wyciszanie alarmu na 10 minut
- ✅ **LCD z podświetleniem na żądanie (30s timeout)**
- ✅ **Przycisk sterowania podświetleniem (nieblokujący debounce)**
- ✅ Automatyczny reconnect WiFi (3 próby przed restartem)
- ✅ Ring buffer dla historii 24h
- ✅ Responsywny interfejs webowy
- ✅ Diagnostyka błędów czujników
- ✅ Kondensatory filtrujące zasilanie

---

## Specyfikacja sprzętowa

### Wymagane komponenty

| Komponent | Model | Ilość | Uwagi |
|-----------|-------|-------|-------|
| Mikrokontroler | **NodeMCU v3** (ESP8266 ESP-12E) | 1 | 4MB Flash, WiFi 2.4GHz |
| Czujnik temperatury | DS18B20 | 3 | Wodoodporne wersje zalecane |
| Wyświetlacz | HD44780 I2C 2×16 | 1 | Adres 0x27 lub 0x3F |
| Przycisk | Tact Switch lub montażowy | 1 | Chwilowy (momentary) |
| Rezystor pull-up | 4.7kΩ 1/4W | 1 | Dla magistrali 1-Wire |
| Buzzer | Aktywny 5V | 1 | Lub pasywny z generatorem |
| Kondensator | 1000µF 16V elektrolityczny | 1 | Filtracja bulk |
| Kondensator | 100nF ceramiczny | 1 | Filtracja HF |
| Zasilacz | 5V / 0.3-1A USB | 1 | Stabilne zasilanie |
| Przewody | Dupont żeńskie | 15-20 | Połączenia |

### Pobór prądu

| Stan | Typowy | Maksymalny | Uwagi |
|------|--------|------------|-------|
| **Normalny (LCD OFF)** | ~100 mA | ~170 mA | WiFi + czujniki |
| **LCD ON** | ~120 mA | ~250 mA | + podświetlenie |
| **Alarm + LCD** | ~150 mA | ~285 mA | + buzzer |
| **WiFi reconnect** | ~180 mA | ~300 mA | Krótkie szczyty |

**Rekomendowany zasilacz:** 5V / 1A (1000 mA) ⭐

---

## Schemat połączeń

### Kompletny schemat ASCII

```
                    ZASILACZ 5V / 0.3-1A
                           │
                    ┌──────┴──────┐
                    │  [+5V] [GND]│
                    │    │    │   │
                    │   [C1] [C2] │  Kondensatory
                    │ 1000µF 100nF│
                    │    │    │   │
                    └────┼────┼───┘
                         │    │
            ┌────────────┴────┴──────────────┐
            │                                 │
            ▼ VU                         GND ▼
┌───────────────────────────────────────────────────┐
│                  NodeMCU v3                       │
│              ESP8266 (ESP-12E)                    │
│                                                   │
│  LEWA STRONA          │        PRAWA STRONA      │
│  ┌────┐              │             ┌────┐        │
│  │VU  │◄─── 5V       │             │ D0 │        │
│  │GND │◄─── GND      │             │ D1 │──SCL──┐│
│  │3V3 │──┐           │             │ D2 │──SDA─┐││
│  │    │  │           │             │ D3 │      │││
│  │    │  │           │             │ D4 │      │││
│  │    │  │           │             │ D5 │──────┼┼┼──┐
│  │    │  │           │             │ D6 │──────┼┼┼─┐│
│  │    │  │           │             │ D7 │──────┼┼┼─┼┼──┐
│  │    │  │           │             │ D8 │      │││ ││  │
│  └────┘  │           │             └────┘      │││ ││  │
└──────────┼───────────┴─────────────────────────┼┼┼─┼┼──┼─┘
           │                                     │││ ││  │
           │ 3.3V                                │││ ││  │
           │                                     │││ ││  │
           │                                     │││ ││  │
  ┌────────┴─────┐     ┌────────────────────────┘││ ││  │
  │              │     │ I2C (LCD)                ││ ││  │
  │    4.7kΩ     │     │                          ││ ││  │
  │   Pull-up    │     │                          ││ ││  │
  │      │       │     │                          ││ ││  │
  └──────┼───────┘     │                          ││ ││  │
         │             │                          ││ ││  │
         │             │    ┌─────────────────────┘│ ││  │
         │             │    │ 1-Wire                │ ││  │
         │             │    │                       │ ││  │
         │             │    │    ┌──────────────────┘ ││  │
         │             │    │    │ Buzzer             ││  │
         │             │    │    │                    ││  │
         │             │    │    │    ┌───────────────┘│  │
         │             │    │    │    │ Przycisk        │  │
         │             │    │    │    │                 │  │
         ▼             ▼    ▼    ▼    ▼                 ▼  ▼
    ┌────────────────────────────────────────────────────────┐
    │                     PERYFERIA                          │
    └────────────────────────────────────────────────────────┘
```

---

### 1. Zasilanie + Kondensatory

```
Zasilacz 5V/1A
    │
    ├──────┬──────────┐
    │      │          │
   [+]   [C1]       [C2]
    │   1000µF      100nF
    │  elektro-    ceramiczny
    │  lityczny
    │   [+] [-]     [=]
    │    │   │       │
    └────┼───┴───────┴─→ VU (NodeMCU pin 2 lewa)
         │
         └───────────────→ GND (NodeMCU pin 1 lewa)

⚠️ C1 POLARYZOWANY! + (dłuższa nóżka) do VU
✅ C2 niepolaryzowany (dowolna strona)
```

**Tabela połączeń zasilania:**

| Element | Pin/Strona | → | NodeMCU | Kolor przewodu |
|---------|------------|---|---------|----------------|
| Zasilacz +5V | + | → | VU (pin 2 lewa) | Czerwony |
| C1 (+) | anoda | → | VU | Czerwony |
| C2 | dowolna | → | VU | Czerwony |
| Zasilacz GND | - | → | GND (pin 1 lewa) | Czarny |
| C1 (-) | katoda | → | GND | Czarny |
| C2 | dowolna | → | GND | Czarny |

---

### 2. Wyświetlacz LCD HD44780 I2C

```
┌─────────────────────────────┐
│      HD44780 I2C 2×16       │
│  ┌─────────────────────┐    │
│  │ P:65°C↑ Z:55°C↓    │    │  Wyświetlacz
│  │ W:45°C  OK          │    │
│  └─────────────────────┘    │
│                             │
│  Złącze I2C (4 piny):       │
│   ┌───┬───┬───┬───┐         │
│   │GND│VCC│SDA│SCL│         │
│   └─┬─┴─┬─┴─┬─┴─┬─┘         │
└─────┼───┼───┼───┼───────────┘
      │   │   │   │
      │   │   │   └──────────────┐
      │   │   │                  │
      │   │   └──────────┐       │
      │   │              │       │
      │   └────────┐     │       │
      │            │     │       │
      ▼            ▼     ▼       ▼
    GND          VU    D2      D1
                (5V)  (SDA)   (SCL)
                      GPIO4   GPIO5
```

**Tabela połączeń LCD:**

| LCD Pin | Nazwa | → | NodeMCU Pin | GPIO | Kolor |
|---------|-------|---|-------------|------|-------|
| 1 | GND | → | GND | - | Czarny |
| 2 | VCC | → | VU (5V) | - | Czerwony |
| 3 | SDA | → | D2 | GPIO4 | Niebieski/Zielony |
| 4 | SCL | → | D1 | GPIO5 | Żółty/Biały |

---

### 3. Czujniki DS18B20 (×3)

```
┌──────────────────────────────────────────────────┐
│            MAGISTRALA 1-WIRE                     │
│                                                  │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐      │
│  │ DS18B20  │  │ DS18B20  │  │ DS18B20  │      │
│  │  #1      │  │  #2      │  │  #3      │      │
│  │  PIEC    │  │ZASILANIE │  │  POWRÓT  │      │
│  │          │  │          │  │          │      │
│  └─┬──┬──┬──┘  └─┬──┬──┬──┘  └─┬──┬──┬──┘      │
│    │  │  │       │  │  │       │  │  │         │
│   GND │ VDD     GND │ VDD     GND │ VDD        │
│    │ DATA │       │ DATA │       │ DATA │      │
│    │  │  │       │  │  │       │  │  │         │
└────┼──┼──┼───────┼──┼──┼───────┼──┼──┼─────────┘
     │  │  │       │  │  │       │  │  │
     │  │  └───────┼──┼──┼───────┼──┼──┘  DATA (wspólna)
     │  │          │  │  │       │  │
     │  └──────────┼──┼──┼───────┼──┘     VDD (wspólna)
     │             │  │  │       │
     └─────────────┴──┴──┴───────┘        GND (wspólna)
                   │     │
                   │     │   ┌─────┐
                   │     │   │4.7kΩ│  Rezystor pull-up
                   │     │   └──┬──┘
                   │     └──────┤
                   │            │
                 NodeMCU      NodeMCU
                  GND          3V3
                               │
                    NodeMCU ───┤
                      D5       │
                    (GPIO14) ──┴── DATA (wszystkie czujniki)
```

**Schemat uproszczony:**

```
NodeMCU 3V3 ────┬──────── 4.7kΩ ────┬──── DATA (D5)
                │                    │
                ├──── DS18B20 #1 VDD ├──── DS18B20 #1 DATA
                ├──── DS18B20 #2 VDD ├──── DS18B20 #2 DATA
                └──── DS18B20 #3 VDD └──── DS18B20 #3 DATA

NodeMCU GND ────┬──── DS18B20 #1 GND
                ├──── DS18B20 #2 GND
                └──── DS18B20 #3 GND
```

**Tabela połączeń DS18B20:**

| DS18B20 Pin | Kolor (standard) | → | NodeMCU | Uwagi |
|-------------|------------------|---|---------|-------|
| 1 - GND | **Czarny** | → | GND | Wspólna masa (wszystkie 3) |
| 2 - DATA | **Żółty** | → | D5 (GPIO14) | Wspólna magistrala + rezystor 4.7kΩ do 3V3 |
| 3 - VDD | **Czerwony** | → | 3V3 | Zasilanie 3.3V (wszystkie 3) |

**⚠️ KRYTYCZNE:**
- Rezystor 4.7kΩ między DATA (D5) a 3.3V jest **OBOWIĄZKOWY**
- Wszystkie 3 czujniki na wspólnej magistrali (równolegle)

**Pinout DS18B20 (widok od dołu, płaska strona do siebie):**

```
    ┌─────────────┐
    │   DS18B20   │
    │             │
    └──┬───┬───┬──┘
       1   2   3
       │   │   │
      GND DATA VDD
    (czarny)(żółty)(czerwony)
```

---

### 4. Buzzer (Alarm)

```
┌────────────────────────┐
│   BUZZER AKTYWNY 5V    │
│                        │
│     ┌──────────┐       │
│     │  ♪♪♪♪♪   │       │
│     └────┬─────┘       │
│          │             │
│       [+]  [−]         │
│        │    │          │
└────────┼────┼──────────┘
         │    │
         │    └────────────┐
         │                 │
         ▼                 ▼
    NodeMCU D6          NodeMCU GND
     (GPIO12)
```

**Tabela połączeń Buzzer:**

| Buzzer Pin | → | NodeMCU Pin | GPIO | Kolor |
|------------|---|-------------|------|-------|
| **+** | → | D6 | GPIO12 | Czerwony |
| **−** | → | GND | - | Czarny |

**Opcjonalnie - Rezystor dla cichszego alarmu:**
```
NodeMCU D6 ────[220Ω]──── Buzzer (+)
```

---

### 5. Przycisk podświetlenia LCD

```
┌────────────────────────────┐
│   PRZYCISK CHWILOWY        │
│   (Tact Switch)            │
│                            │
│      ┌──────────┐          │
│      │    •     │          │
│      └─┬──────┬─┘          │
│        │      │            │
│       [1]    [2]           │
│        │      │            │
└────────┼──────┼────────────┘
         │      │
         │      └──────────────┐
         │                     │
         ▼                     ▼
    NodeMCU D7            NodeMCU GND
     (GPIO13)
    (pull-up wewnętrzny)
```

**Tabela połączeń Przycisk:**

| Przycisk | → | NodeMCU | GPIO | Kolor | Uwagi |
|----------|---|---------|------|-------|-------|
| Pin 1 | → | D7 | GPIO13 | Zielony/Biały | Sygnał |
| Pin 2 | → | GND | - | Czarny | Masa |

**⚠️ WAŻNE:**
- Przycisk **chwilowy** (momentary), NIE przełącznik!
- Pin D7 ma wewnętrzny pull-up → **NIE potrzeba rezystora**
- Przycisk zwiera D7 do GND (logika: normalnie HIGH, po wciśnięciu LOW)

---

### Kompletna tabela pinout NodeMCU v3

#### Strona LEWA (od góry):

| Pin # | Oznaczenie | Połączenie | Funkcja |
|-------|------------|------------|---------|
| 1 | **GND** | Masa wspólna | Wszystkie GND tutaj |
| 2 | **VU** | +5V (z kondensatorów) | Zasilanie główne |
| 3 | 3V3 | DS18B20 VDD (×3) | Wyjście 3.3V |
| 4-9 | EN, RST, etc. | - | Niewykorzystane |

#### Strona PRAWA (od góry):

| Pin # | Oznaczenie | GPIO | Połączenie | Funkcja |
|-------|------------|------|------------|---------|
| ... | D0 | GPIO16 | - | - |
| ... | **D1** | **GPIO5** | **LCD SCL** | I2C Clock |
| ... | **D2** | **GPIO4** | **LCD SDA** | I2C Data |
| ... | D3 | GPIO0 | - | - |
| ... | D4 | GPIO2 | - | - |
| ... | **D5** | **GPIO14** | **DS18B20 DATA** | 1-Wire |
| ... | **D6** | **GPIO12** | **Buzzer (+)** | Alarm |
| ... | **D7** | **GPIO13** | **Przycisk** | LCD backlight |
| ... | D8 | GPIO15 | - | - |

---

## Architektura systemu

### Diagram bloków

```
┌──────────────────────────────────────────────────────────┐
│                  ESP8266 NodeMCU v3                       │
├──────────────────────────────────────────────────────────┤
│                                                           │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────┐  │
│  │   WiFi   │  │ Czujniki │  │   LCD    │  │  Alarm  │  │
│  │Management│  │ DS18B20  │  │HD44780   │  │ Buzzer  │  │
│  │          │  │   (3×)   │  │  I2C     │  │         │  │
│  │- 3 próby │  │- 10-bit  │  │- 2×16    │  │- Temp≥75│  │
│  │- Restart │  │- 200ms   │  │- Button  │  │- Awaria │  │
│  │  120s    │  │- Co 2s   │  │- 30s TO  │  │- Wycisz │  │
│  └──────────┘  └──────────┘  └──────────┘  └─────────┘  │
│                                                           │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────┐  │
│  │  Ring    │  │   Web    │  │   NTP    │  │ Button  │  │
│  │  Buffer  │  │  Server  │  │   Sync   │  │Debounce │  │
│  │1440 rec. │  │  Port 80 │  │CET-1CEST │  │  50ms   │  │
│  │~24h @1min│  │  + CORS  │  │          │  │Nonblock │  │
│  └──────────┘  └──────────┘  └──────────┘  └─────────┘  │
│                                                           │
└───────────────────────────────────────────────────────────┘
```

### Timing (wszystkie zadania)

| Zadanie | Interwał | Funkcja | Priorytet |
|---------|----------|---------|-----------|
| **Przycisk debounce** | Każda iteracja | Sprawdzenie stanu + timeout | Wysoki |
| **LCD backlight check** | Każda iteracja | Sprawdzenie timeout 30s | Wysoki |
| **Odczyt czujników** | 2 sekundy | `readTemperatures()` | Krytyczny |
| **Alarm** | 2 sekundy | Sprawdzenie temp/awarii | Krytyczny |
| **LCD update** | 2 sekundy | `updateLcd()` | Wysoki |
| **Zapis historii** | 60 sekund | `saveToHistory()` | Średni |
| **WiFi check** | 15 sekund | `checkWiFi()` | Średni |
| **Web server** | Każda iteracja | `server.handleClient()` | Wysoki |
| **Watchdog feed** | Każda iteracja | `ESP.wdtFeed()` | Krytyczny |

---

## Instalacja i konfiguracja

### 1. Wymagania programowe

- **Arduino IDE** 1.8.x lub nowsze
- **ESP8266 Board Package** 3.0.0+
- **Biblioteki:**
  - ESP8266WiFi (wbudowana)
  - ESP8266WebServer (wbudowana)
  - OneWire (Paul Stoffregen)
  - DallasTemperature (Miles Burton)
  - LiquidCrystal_I2C (Frank de Brabander)

### 2. Instalacja bibliotek

W Arduino IDE:
```
Sketch → Include Library → Manage Libraries
```

| Biblioteka | Autor | Wersja |
|-----------|-------|--------|
| OneWire | Paul Stoffregen | Najnowsza |
| DallasTemperature | Miles Burton | Najnowsza |
| LiquidCrystal_I2C | Frank de Brabander | 1.1.2+ |

### 3. Konfiguracja WiFi

```cpp
const char* ssid = "TWOJA_SIEC_WIFI";
const char* password = "TWOJE_HASLO";

IPAddress local_IP(192, 168, 1, 98);    // Zmień na wolny IP
IPAddress gateway(192, 168, 1, 1);       // Bramka routera
IPAddress subnet(255, 255, 255, 0);
IPAddress dns(8, 8, 8, 8);
```

### 4. Skanowanie adresów DS18B20

Użyj tego skryptu do znalezienia adresów czujników:

```cpp
#include <OneWire.h>
#include <DallasTemperature.h>

#define ONE_WIRE_BUS D5

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);

void setup() {
  Serial.begin(115200);
  sensors.begin();
  
  Serial.println("\n=== Skanowanie DS18B20 ===");
  Serial.print("Znaleziono: ");
  Serial.println(sensors.getDeviceCount());
  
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
      
      sensors.requestTemperatures();
      Serial.print("  Temp: ");
      Serial.print(sensors.getTempC(addr));
      Serial.println("°C\n");
    }
  }
}

void loop() {}
```

### 5. Skanowanie adresu I2C (LCD)

```cpp
#include <Wire.h>

void setup() {
  Wire.begin();
  Serial.begin(115200);
  Serial.println("Skanowanie I2C...");
  
  for(uint8_t addr = 0x01; addr < 0x7F; addr++) {
    Wire.beginTransmission(addr);
    if(Wire.endTransmission() == 0) {
      Serial.print("Znaleziono: 0x");
      Serial.println(addr, HEX);
    }
  }
}

void loop() {}
```

Typowe adresy LCD: `0x27` lub `0x3F`

### 6. Wgrywanie firmware

1. Podłącz NodeMCU do komputera (USB)
2. W Arduino IDE wybierz:
   - **Board:** "NodeMCU 1.0 (ESP-12E Module)"
   - **Upload Speed:** 115200
   - **CPU Frequency:** 80 MHz
   - **Flash Size:** 4MB (FS:2MB OTA:~1019KB)
   - **Port:** COM3 (lub odpowiedni)
3. Kliknij **Upload**
4. Po wgraniu otwórz: `http://192.168.1.98`

---

## API Reference

### Baza URL
```
http://192.168.1.98
```

Wszystkie endpointy wspierają **CORS** (`Access-Control-Allow-Origin: *`)

---

### GET `/`

Zwraca interfejs webowy (HTML).

**Response:** `200 text/html`

---

### GET `/api/data?n=60`

Pobiera ostatnie N rekordów historii (z ring buffera).

**Parametry:**
| Nazwa | Typ | Default | Max | Opis |
|-------|-----|---------|-----|------|
| `n` | int | 60 | 1440 | Liczba rekordów |

**Response:** `200 application/json`
```json
[
  {
    "ts": 1736611200,
    "piec": 65,
    "zasilanie": 55,
    "powrot": 45
  },
  ...
]
```

**Przykład:**
```bash
curl http://192.168.1.98/api/data?n=10
```

---

### GET `/api/status`

Zwraca pełny status systemu.

**Response:** `200 application/json`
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

CORS preflight - dostępne dla wszystkich endpointów.

**Response:** `204 No Content`

**Headers:**
```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, OPTIONS
Access-Control-Allow-Headers: Content-Type
```

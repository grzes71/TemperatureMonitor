/*
1. Zasilanie wyświetlacza LCD
Wyświetlacze 16x2 z konwerterem I2C zazwyczaj najlepiej działają przy napięciu 5V (napisy są wtedy wyraźne, a podświetlenie mocne). Jeśli zasilasz ESP przez USB, podłącz pin VCC wyświetlacza do pinu VIN (lub 5V) w NodeMCU, a nie do 3V3. Sygnały SDA/SCL (D1/D2) mogą pozostać na poziomie 3.3V – większość konwerterów I2C to akceptuje.

2. Adres I2C
W kodzie masz #define LCD_I2C_ADDR 0x27. Jeśli po wgraniu ekran nie zaświeci, najczęstszym adresem alternatywnym jest 0x3F.

3. Rezystor Pull-up
Skoro masz już 3 czujniki na jednej linii, przypominam o rezystorze 4.7kΩ między D5 a 3.3V. Bez niego, przy obsłudze LCD i WiFi jednocześnie, OneWire może zacząć sypać błędami (DEVICE_DISCONNECTED_C).
*/
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <LiquidCrystal_I2C.h>
#include <time.h>

// ====== 1. KONFIGURACJA SIECI ======
// Nazwa i hasło sieci WiFi są w pliku secrets.h (nie trafia do repozytorium,
// patrz .gitignore). Skopiuj secrets.h.example jako secrets.h i wpisz swoje dane.
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Brak pliku secrets.h - skopiuj secrets.h.example jako secrets.h i wpisz SSID oraz haslo WiFi"
#endif
const char* ssid = WIFI_SSID;
const char* password = WIFI_PASSWORD;

// PIN wymagany do wyciszenia alarmu przez WWW/API (nagłówek X-Alarm-Pin).
// Ustaw go w secrets.h: #define ALARM_PIN "1234". Pusty PIN = bez sprawdzania
// (wyciszenie nadal wymaga POST, więc nie wywoła go zwykły link ani <img>).
#ifndef ALARM_PIN
#define ALARM_PIN ""
#endif
// Origin dozwolony w CORS (np. "http://192.168.1.10:5173"). Domyślnie "*".
#ifndef CORS_ALLOW_ORIGIN
#define CORS_ALLOW_ORIGIN "*"
#endif

IPAddress local_IP(192, 168, 1, 98);
IPAddress gateway(192, 168, 1, 1);
IPAddress subnet(255, 255, 255, 0);
IPAddress dns(8, 8, 8, 8);

// ====== 2. PINY / PROGI ======
#define ONE_WIRE_BUS D5
#define BUZZER_PIN   D6
#define BUTTON_PIN   D7           // Przycisk podświetlenia LCD
#define TEMP_ALARM_THRESHOLD 75     // Włączenie alarmu przegrzania: t >= 75 °C
#define TEMP_ALARM_HYSTERESIS 3     // Wyłączenie dopiero przy t < 75 - 3 = 72 °C
#define OVERHEAT_CONFIRM_READINGS 2 // Ile kolejnych odczytów >= progu włącza alarm (co 2 s)

// I2C - HD44780
// SDA = D2 (GPIO4)
// SCL = D1 (GPIO5)
// Adres I2C wyświetlacza (najczęściej 0x27, może być 0x3F)
#define LCD_I2C_ADDR 0x27
#define LCD_COLS 16
#define LCD_ROWS 2

// Timeout podświetlenia LCD
#define LCD_BACKLIGHT_TIMEOUT 30000  // 30 sekund

LiquidCrystal_I2C lcd(LCD_I2C_ADDR, LCD_COLS, LCD_ROWS); 

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);

// ADRESY CZUJNIKÓW
DeviceAddress T_POWROT    = { 0x28, 0x8A, 0x82, 0x4E, 0x81, 0x22, 0x0B, 0x3F };
DeviceAddress T_ZASILANIE = { 0x28, 0xA9, 0x21, 0x24, 0x61, 0x22, 0x06, 0x1C };
DeviceAddress T_PIEC      = { 0x28, 0x75, 0x02, 0x63, 0xB1, 0x22, 0x08, 0x73 };

ESP8266WebServer server(80);

// ====== 3. HISTORIA – RING BUFFER ======
// ts jako uint32_t (a nie time_t, który w ESP8266 core 3.x ma 64 bity):
// 7 B na wpis zamiast 11 B (1440 wpisów = ~10 KB RAM) i zapas do 2106 r.
struct __attribute__((packed)) Entry {
  uint32_t ts;
  int8_t tPiec;
  int8_t tZas;
  int8_t tPow;
};

static_assert(sizeof(Entry) == 7, "Entry powinien miec 7 B");

const int MAX_HISTORY = 1440;
Entry history[MAX_HISTORY];
int histStart = 0;
int histCount = 0;

// Typ zdefiniowany przed pierwszą funkcją: Arduino IDE wstawia tam
// automatyczne prototypy, które go używają.
// Trend temperatury (strzałki na LCD): bieżący odczyt porównujemy ze średnią
// z ostatnich TREND_WINDOW odczytów (~60 s przy pomiarze co 2 s). Próg
// TREND_THRESHOLD jest większy niż szum/krok czujnika (0,25 °C), więc
// strzałki nie migają losowo. Trend pokazujemy dopiero przy pełnym oknie.
const int TREND_WINDOW = 30;
const float TREND_THRESHOLD = 0.4f;

struct TrendBuffer {
  float values[TREND_WINDOW];
  int next = 0;
  int count = 0;
};

TrendBuffer trendPiec, trendZas, trendPow;

// ====== 4. STATUS / ALARM ======
// Stan przegrzania z histerezą – aktualizowany w updateAlarm() po każdym pomiarze
bool overheatActive = false;
int overheatReadings = 0;          // Kolejne odczyty >= TEMP_ALARM_THRESHOLD
bool alarmSilenced = false;
unsigned long alarmSilenceStart = 0;
const unsigned long ALARM_SILENCE_TIME = 10UL * 60UL * 1000UL;

// Ochrona PIN-u przed zgadywaniem: po PIN_MAX_FAILURES błędnych próbach
// kolejne są odrzucane przez PIN_LOCKOUT_TIME.
const int PIN_MAX_FAILURES = 5;
const unsigned long PIN_LOCKOUT_TIME = 60UL * 1000UL;
int pinFailures = 0;
unsigned long pinLockoutStart = 0;
bool pinLockedOut = false;

// Cache temperatur
float lastTempPiec = NAN;
float lastTempZas  = NAN;
float lastTempPow  = NAN;

// Liczniki błędów czujników
// Awaria czujnika pieca = więcej niż SENSOR_FAIL_THRESHOLD kolejnych błędnych odczytów
// (także gdy czujnik jest uszkodzony od startu – brak poprawnego odczytu nie blokuje alarmu)
const int SENSOR_FAIL_THRESHOLD = 10;
int sensorErrorsPiec = 0;
int sensorErrorsZas  = 0;
int sensorErrorsPow  = 0;

// ====== LCD Backlight Management ======
bool lcdBacklightOn = false;
unsigned long lcdBacklightStart = 0;

// ====== Button Debounce (nieblokujący) ======
bool lastButtonState = HIGH;           // Ostatni RAW odczyt
bool stableButtonState = HIGH;         // Stabilny stan (po debounce)
unsigned long lastDebounceTime = 0;
const unsigned long DEBOUNCE_DELAY = 50;  // 50ms

// ====== 5. WIFI STATUS TRACKING ======
// Obsługa WiFi jest w pełni nieblokująca: WiFi.begin() wywoływane jest raz,
// a kolejne iteracje loop() tylko sprawdzają WiFi.status(). Pomiary, buzzer,
// LCD i przycisk działają bez przerwy, także gdy sieci nie ma wcale.
struct WiFiStatus {
  unsigned long lastCheck = 0;
  unsigned long disconnectTime = 0;    // Kiedy zaczął się brak połączenia (ważne gdy disconnected)
  unsigned long attemptStart = 0;      // Start bieżącej próby połączenia
  int reconnectAttempts = 0;
  bool wasConnected = false;
  bool disconnected = false;           // Trwa okres bez połączenia
  bool attemptInProgress = false;      // Trwa próba WiFi.begin()
} wifiStatus;

const unsigned long WIFI_CHECK_INTERVAL = 15000;
const unsigned long WIFI_RECONNECT_TIMEOUT = 20000;
// Restart po długim braku WiFi (tylko gdy nie ma aktywnego alarmu).
// Wcześniej 2 min; wydłużone, bo restart kasuje historię w RAM, a alarm działa bez sieci.
const unsigned long WIFI_RESTART_TIMEOUT = 30UL * 60UL * 1000UL;
const int MAX_RECONNECT_ATTEMPTS = 3;
const unsigned long WIFI_SLOW_RETRY_INTERVAL = 5UL * 60UL * 1000UL;

// ====== 6. WATCHDOG + NTP ======
// Uwaga: w ESP8266 Arduino argument ESP.wdtEnable() jest IGNOROWANY – czasów
// watchdoga nie da się ustawić. Działają dwa stałe watchdogi:
//  - programowy (software WDT): ~3,2 s bez ESP.wdtFeed()/yield()/delay(),
//  - sprzętowy (hardware WDT): ~8 s, gdy programowy też nie zadziała.
// Dlatego żadna operacja w loop() nie może blokować dłużej niż ~3 s bez
// karmienia watchdoga (yield()/delay() też go karmią).
void enableWatchdog() {
  ESP.wdtEnable(0);  // wartość bez znaczenia (patrz komentarz wyżej)
}

// Znaki specjalne dla wyświetlacza LCD
void createLcdSymbols() {
  // Stopień (°)
  uint8_t degree[8] = {
    0b00000110,
    0b00001001,
    0b00001001,
    0b00000110,
    0b00000000,
    0b00000000,
    0b00000000,
    0b00000000
  };
  // Strzałka w górę (↑) - temperatura rośnie
  // HD44780 używa tylko 5 najmłodszych bitów wiersza (znak 5x8).
  uint8_t arrowUp[8] = {
    0b00000100,
    0b00001110,
    0b00010101,
    0b00000100,
    0b00000100,
    0b00000100,
    0b00000100,
    0b00000000
  };
  // Strzałka w dół (↓) - temperatura maleje
  uint8_t arrowDown[8] = {
    0b00000000,
    0b00000100,
    0b00000100,
    0b00000100,
    0b00000100,
    0b00010101,
    0b00001110,
    0b00000100
  };
  // Trójkąt ostrzegawczy z wykrzyknikiem (⚠) - alarm / awaria czujnika
  uint8_t warning[8] = {
    0b00000100,
    0b00001110,
    0b00011011,
    0b00011011,
    0b00011111,
    0b00011011,
    0b00011111,
    0b00000000
  };

  // Slot 0 celowo pusty: znak o kodzie 0 kończyłby napis w String/char*.
  lcd.createChar(1, arrowUp);
  lcd.createChar(2, arrowDown);
  lcd.createChar(3, warning);
  lcd.createChar(4, degree);
}

bool initTime() {
  setenv("TZ", "CET-1CEST,M3.5.0/2,M10.5.0/3", 1);
  tzset();
  // Nieblokujące: SNTP synchronizuje czas w tle, gdy tylko pojawi się WiFi.
  // Do tego czasu wpisy historii mają ts=0 (obsługiwane w saveToHistory()).
  configTime("CET-1CEST,M3.5.0/2,M10.5.0/3", "pool.ntp.org");
  return time(nullptr) >= 100000;
}

// ====== 7. WIFI HANDLING ======
bool isAlarmActive();

void startWiFiAttempt() {
  WiFi.disconnect();
  WiFi.config(local_IP, gateway, subnet, dns);
  WiFi.begin(ssid, password);
  wifiStatus.attemptStart = millis();
  wifiStatus.attemptInProgress = true;
}

void markWiFiConnected() {
  wifiStatus.wasConnected = true;
  wifiStatus.disconnected = false;
  wifiStatus.attemptInProgress = false;
  wifiStatus.reconnectAttempts = 0;
  wifiStatus.disconnectTime = 0;
}

void checkWiFi() {
  unsigned long now = millis();
  bool connected = (WiFi.status() == WL_CONNECTED);

  // Szybka ścieżka: trwająca próba połączenia – sprawdzana w każdej iteracji,
  // bez czekania w pętli while (nie blokuje pomiarów ani buzzera).
  if (wifiStatus.attemptInProgress) {
    if (connected) {
      markWiFiConnected();
      return;
    }
    if (now - wifiStatus.attemptStart < WIFI_RECONNECT_TIMEOUT) return;
    // Próba nieudana – zakończ ją, kolejna najwcześniej przy następnym sprawdzeniu
    wifiStatus.attemptInProgress = false;
    wifiStatus.reconnectAttempts++;
    wifiStatus.lastCheck = now;
    return;
  }

  if (now - wifiStatus.lastCheck < WIFI_CHECK_INTERVAL) return;
  wifiStatus.lastCheck = now;

  if (connected) {
    if (!wifiStatus.wasConnected || wifiStatus.disconnected) {
      markWiFiConnected();
    }
    return;
  }

  if (!wifiStatus.disconnected) {
    wifiStatus.disconnectTime = now;
    wifiStatus.disconnected = true;
    wifiStatus.wasConnected = false;
    wifiStatus.reconnectAttempts = 0;
  }

  unsigned long disconnectedFor = now - wifiStatus.disconnectTime;

  // Restart tylko po bardzo długim braku sieci i nigdy w trakcie alarmu
  if (disconnectedFor > WIFI_RESTART_TIMEOUT && !isAlarmActive()) {
    ESP.restart();
  }

  // Pierwsze MAX_RECONNECT_ATTEMPTS prób co WIFI_CHECK_INTERVAL, potem rzadziej
  // (co WIFI_SLOW_RETRY_INTERVAL); pomiędzy działa wbudowany auto-reconnect ESP8266.
  if (wifiStatus.reconnectAttempts < MAX_RECONNECT_ATTEMPTS ||
      now - wifiStatus.attemptStart >= WIFI_SLOW_RETRY_INTERVAL) {
    startWiFiAttempt();
  }
}

String getWiFiStatusString() {
  if (WiFi.status() == WL_CONNECTED) return "OK";

  if (!wifiStatus.disconnected) return "RECONNECT";

  unsigned long disconnectedFor = millis() - wifiStatus.disconnectTime;

  if (wifiStatus.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    long rem = (long)WIFI_RESTART_TIMEOUT - (long)disconnectedFor;
    int secToRestart = rem > 0 ? (int)(rem / 1000) : 0;
    return "WAIT (" + String(secToRestart) + "s)";
  }
  return "RECONNECT";
}

// ====== 8. POMIARY ======

// Dodaje odczyt do okna; brak danych (NAN) zeruje okno, żeby po awarii
// czujnika trend nie był liczony ze starych wartości.
void trendAdd(TrendBuffer &b, float t) {
  if (isnan(t)) {
    b.count = 0;
    b.next = 0;
    return;
  }
  b.values[b.next] = t;
  b.next = (b.next + 1) % TREND_WINDOW;
  if (b.count < TREND_WINDOW) b.count++;
}

// Średnia z okna albo NAN, gdy okno nie jest jeszcze pełne
float trendAverage(const TrendBuffer &b) {
  if (b.count < TREND_WINDOW) return NAN;
  float sum = 0;
  for (int i = 0; i < TREND_WINDOW; i++) sum += b.values[i];
  return sum / TREND_WINDOW;
}

// DS18B20 zwraca dokładnie 85,0 °C po zaniku zasilania czujnika lub przy
// niedokończonej konwersji. Taki odczyt uznajemy za błędny, jeśli nie mamy
// wcześniejszej poprawnej wartości albo temperatura "skoczyła" o więcej niż
// SUSPICIOUS_JUMP. Rzeczywisty, stopniowy wzrost do 85 °C przechodzi normalnie.
const float DS18B20_POWER_ON_VALUE = 85.0f;
const float SUSPICIOUS_JUMP = 10.0f;

bool isValidReading(float t, float last) {
  if (t == DEVICE_DISCONNECTED_C || t < -40 || t > 120) return false;
  if (t == DS18B20_POWER_ON_VALUE &&
      (isnan(last) || fabsf(t - last) > SUSPICIOUS_JUMP)) return false;
  return true;
}

// Wspólna walidacja dla wszystkich trzech czujników. Po więcej niż
// SENSOR_FAIL_THRESHOLD kolejnych błędach wartość przechodzi w NAN
// ("brak danych": ERR na LCD, null w API i historii).
void processReading(float t, float &last, int &errors) {
  if (isValidReading(t, last)) {
    last = t;
    errors = 0;
  } else {
    if (errors < 1000000) errors++;
    if (errors > SENSOR_FAIL_THRESHOLD) last = NAN;
  }
}

void readTemperatures() {
  sensors.requestTemperatures();  // Synchroniczny - czeka na konwersję (187.5ms @ 10-bit)

  processReading(sensors.getTempC(T_PIEC),      lastTempPiec, sensorErrorsPiec);
  processReading(sensors.getTempC(T_ZASILANIE), lastTempZas,  sensorErrorsZas);
  processReading(sensors.getTempC(T_POWROT),    lastTempPow,  sensorErrorsPow);

  trendAdd(trendPiec, lastTempPiec);
  trendAdd(trendZas,  lastTempZas);
  trendAdd(trendPow,  lastTempPow);
}

// Aktualizacja stanu przegrzania (histereza + potwierdzenie kolejnymi odczytami).
// Włączenie: OVERHEAT_CONFIRM_READINGS kolejnych odczytów >= TEMP_ALARM_THRESHOLD.
// Wyłączenie: dopiero gdy t < TEMP_ALARM_THRESHOLD - TEMP_ALARM_HYSTERESIS.
// Brak danych (NAN) nie zmienia stanu – awarię czujnika obsługuje osobny warunek.
void updateOverheatState() {
  float t = lastTempPiec;
  if (isnan(t)) return;

  if (t >= TEMP_ALARM_THRESHOLD) {
    if (overheatReadings < OVERHEAT_CONFIRM_READINGS) overheatReadings++;
    if (overheatReadings >= OVERHEAT_CONFIRM_READINGS) overheatActive = true;
  } else {
    overheatReadings = 0;
    if (t < TEMP_ALARM_THRESHOLD - TEMP_ALARM_HYSTERESIS) overheatActive = false;
  }
}

// ALARM jeśli:
// 1. Przegrzanie pieca (overheatActive – patrz updateOverheatState())
// 2. Czujnik pieca niesprawny: > SENSOR_FAIL_THRESHOLD kolejnych błędnych odczytów.
//    Dotyczy też czujnika uszkodzonego od startu. Próg chroni przed fałszywym
//    alarmem przy pojedynczych błędach i w pierwszych sekundach po starcie.
bool isAlarmActive() {
  bool sensorFailed = sensorErrorsPiec > SENSOR_FAIL_THRESHOLD;
  return sensorFailed || overheatActive;
}

// Pomiar + sterowanie buzzerem (bez LCD). Wywoływane co 2 s z loop()
// oraz z setup() podczas oczekiwania na WiFi, żeby alarm działał zawsze.
void updateAlarm() {
  readTemperatures();  // Odczyt czujników (aktualizuje lastTempPiec!)
  updateOverheatState();

  bool active = isAlarmActive();
  // Wyciszenie dotyczy tylko bieżącego alarmu: kasuje się po 10 min
  // albo gdy alarm ustąpi (kolejny alarm znowu włączy buzzer).
  if (alarmSilenced && (!active || millis() - alarmSilenceStart > ALARM_SILENCE_TIME)) {
    alarmSilenced = false;
  }
  digitalWrite(BUZZER_PIN, (active && !alarmSilenced) ? HIGH : LOW);
}

void saveToHistory() {
  // Partial records allowed: INT8_MIN (-128) is sentinel for missing sensor data
  Entry e;
  time_t now = time(nullptr);
  e.ts    = (now >= 100000) ? (uint32_t)now : 0;
  e.tPiec = isnan(lastTempPiec) ? INT8_MIN : (int8_t)round(lastTempPiec);
  e.tZas  = isnan(lastTempZas)  ? INT8_MIN : (int8_t)round(lastTempZas);
  e.tPow  = isnan(lastTempPow)  ? INT8_MIN : (int8_t)round(lastTempPow);

  if (histCount < MAX_HISTORY) {
    history[histCount++] = e;
  } else {
    history[histStart] = e;
    histStart = (histStart + 1) % MAX_HISTORY;
    histCount = MAX_HISTORY;
  }
}

// ====== 9. WYŚWIETLACZ LCD ======

// Włącz podświetlenie na 30 sekund
void activateLcdBacklight() {
  if (!lcdBacklightOn) {
    lcd.backlight();
    lcdBacklightOn = true;
  }
  lcdBacklightStart = millis();  // Reset timera przy każdym wciśnięciu
}

// Sprawdź timeout podświetlenia
void checkLcdBacklight() {
  if (lcdBacklightOn && (millis() - lcdBacklightStart > LCD_BACKLIGHT_TIMEOUT)) {
    lcd.noBacklight();
    lcdBacklightOn = false;
  }
}

// Uzupełnia string spaceami do długości N (unika "śmieci" po poprzednim wyświetleniu)
String padRight(String s, int len) {
  while ((int)s.length() < len) s += ' ';
  return s;
}

// Zwraca symbol trendu (↑ ↓ lub spacja) względem średniej z ostatnich ~60 s
char getTrendSymbol(float current, const TrendBuffer &b) {
  float avg = trendAverage(b);
  if (isnan(current) || isnan(avg)) return ' ';
  if (current > avg + TREND_THRESHOLD) return (char)1;   // ↑ (custom char)
  if (current < avg - TREND_THRESHOLD) return (char)2;   // ↓ (custom char)
  return ' ';                                             // bez zmiany
}

void updateLcd() {
  float p = lastTempPiec;
  float z = lastTempZas;
  float w = lastTempPow;

  // Linia 1: Piec + Zasilanie
  // Przykład: "P:65°C↑ Z:55°C↓"
  lcd.setCursor(0, 0);

  String line1 = "";
  if (!isnan(p)) {
    line1 += "P:";
    line1 += (int)round(p);
    line1 += (char)4;   // custom char: stopień °
    line1 += "C";
    line1 += getTrendSymbol(p, trendPiec);
  } else {
    line1 += "P:ERR";
    line1 += ' ';
  }

  // Wypełnij do 8 znaków aby wyrównać drugą kolumnę
  while ((int)line1.length() < 8) line1 += ' ';

  if (!isnan(z)) {
    line1 += "Z:";
    line1 += (int)round(z);
    line1 += (char)4;   // custom char: stopień °
    line1 += "C";
    line1 += getTrendSymbol(z, trendZas);
  } else {
    line1 += "Z:ERR";
  }

  lcd.print(padRight(line1, LCD_COLS));

  // Linia 2: Powrót + Status alarmu
  // Przykład: "W:45°C↑ [ALARM!]"  lub  "W:45°C  WiFi:OK"
  lcd.setCursor(0, 1);

  String line2 = "";
  if (!isnan(w)) {
    line2 += "W:";
    line2 += (int)round(w);
    line2 += (char)4;   // custom char: stopień °
    line2 += "C";
    line2 += getTrendSymbol(w, trendPow);
  } else {
    line2 += "W:ERR";
    line2 += ' ';
  }

  while ((int)line2.length() < 8) line2 += ' ';

  // Status po prawej stronie
  bool alarmActive = isAlarmActive();
  if (alarmActive && !alarmSilenced) {
    line2 += (char)3;    // custom char: warning ⚠
    line2 += "ALARM!";
  } else if (alarmActive && alarmSilenced) {
    line2 += "MUTED ";
  } else if (WiFi.status() != WL_CONNECTED) {
    line2 += "NoWiFi";
  } else {
    line2 += "OK    ";
  }

  lcd.print(padRight(line2, LCD_COLS));
}

void showLcdStatus(String line1, String line2) {
  lcd.setCursor(0, 0);
  lcd.print(padRight(line1, LCD_COLS));
  lcd.setCursor(0, 1);
  lcd.print(padRight(line2, LCD_COLS));
}
void handleApi() {
  if (histCount > MAX_HISTORY) histCount = MAX_HISTORY;

  int n = server.hasArg("n") ? server.arg("n").toInt() : 60;
  if (n > histCount) n = histCount;

  sendCorsHeaders();
  server.setContentLength(CONTENT_LENGTH_UNKNOWN);
  server.send(200, "application/json", "");
  server.sendContent("[");

  for (int i = 0; i < n; i++) {
    int idx;
    if (histCount < MAX_HISTORY) {
      idx = histCount - n + i;
    } else {
      idx = (histStart + (MAX_HISTORY - n) + i) % MAX_HISTORY;
    }

    char buf[256];
    char sPiec[8], sZas[8], sPow[8];
    if (history[idx].tPiec == INT8_MIN) strcpy(sPiec, "null"); else snprintf(sPiec, sizeof(sPiec), "%d", history[idx].tPiec);
    if (history[idx].tZas  == INT8_MIN) strcpy(sZas,  "null"); else snprintf(sZas,  sizeof(sZas),  "%d", history[idx].tZas);
    if (history[idx].tPow  == INT8_MIN) strcpy(sPow,  "null"); else snprintf(sPow,  sizeof(sPow),  "%d", history[idx].tPow);
    snprintf(buf, sizeof(buf),
      "{\"ts\":%lu,\"piec\":%s,\"zasilanie\":%s,\"powrot\":%s}%s",
      (unsigned long)history[idx].ts,
      sPiec, sZas, sPow,
      (i < n - 1 ? "," : "")
    );
    server.sendContent(buf);

    if (i % 50 == 0) ESP.wdtFeed();
    yield();
  }
  server.sendContent("]");
}

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", CORS_ALLOW_ORIGIN);
}

// Liczba JSON albo null (brak danych z czujnika)
String jsonTemp(float t) {
  if (isnan(t)) return "null";
  return String(t, 2);
}

// Przyczyna alarmu: "sensor" (awaria czujnika pieca), "overheat" lub null
const char* alarmReason() {
  if (sensorErrorsPiec > SENSOR_FAIL_THRESHOLD) return "\"sensor\"";
  if (overheatActive) return "\"overheat\"";
  return "null";
}

void handleStatus() {
  unsigned long s = millis() / 1000;
  char uptime[32];
  snprintf(uptime, sizeof(uptime), "%luh %lum %lus", s/3600, (s%3600)/60, s%60);

  String json = "{";
  json += "\"wifi\":\"" + getWiFiStatusString() + "\",";
  json += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  json += "\"uptime\":\"" + String(uptime) + "\",";
  json += "\"heap\":" + String(ESP.getFreeHeap()) + ",";
  json += "\"records\":" + String(histCount) + ",";
  json += "\"reconnects\":" + String(wifiStatus.reconnectAttempts) + ",";
  json += "\"silenced\":" + String(alarmSilenced?"true":"false") + ",";
  json += "\"sensorErrors\":{";
  json += "\"piec\":" + String(sensorErrorsPiec) + ",";
  json += "\"zasilanie\":" + String(sensorErrorsZas) + ",";
  json += "\"powrot\":" + String(sensorErrorsPow);
  json += "},";
  // Bieżące odczyty (co 2 s), a nie ostatni wpis historii (co 60 s)
  json += "\"temps\":{";
  json += "\"piec\":" + jsonTemp(lastTempPiec) + ",";
  json += "\"zasilanie\":" + jsonTemp(lastTempZas) + ",";
  json += "\"powrot\":" + jsonTemp(lastTempPow);
  json += "},";
  // Stan alarmu liczony przez firmware – jedyne źródło prawdy dla stron WWW
  bool active = isAlarmActive();
  unsigned long silenceLeft = 0;
  if (alarmSilenced) {
    unsigned long elapsed = millis() - alarmSilenceStart;
    if (elapsed < ALARM_SILENCE_TIME) silenceLeft = (ALARM_SILENCE_TIME - elapsed) / 1000;
  }
  json += "\"alarm\":{";
  json += "\"active\":" + String(active ? "true" : "false") + ",";
  json += "\"reason\":" + String(alarmReason()) + ",";
  json += "\"silenced\":" + String(alarmSilenced ? "true" : "false") + ",";
  json += "\"silenceLeft\":" + String(silenceLeft) + ",";
  json += "\"threshold\":" + String(TEMP_ALARM_THRESHOLD);
  json += "},";
  json += "\"pinRequired\":" + String(strlen(ALARM_PIN) > 0 ? "true" : "false");
  json += "}";
  sendCorsHeaders();
  server.send(200,"application/json",json);
}

void sendPreflight(const char* methods) {
  sendCorsHeaders();
  server.sendHeader("Access-Control-Allow-Methods", methods);
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type, X-Alarm-Pin");
  server.send(204);
}

void handleSilence() {
  sendCorsHeaders();

  if (pinLockedOut && millis() - pinLockoutStart < PIN_LOCKOUT_TIME) {
    server.send(429,"application/json","{\"msg\":\"Za duzo blednych prob PIN - sprobuj za minute\",\"silenced\":false}");
    return;
  }
  pinLockedOut = false;

  if (strlen(ALARM_PIN) > 0 && server.header("X-Alarm-Pin") != ALARM_PIN) {
    if (++pinFailures >= PIN_MAX_FAILURES) {
      pinFailures = 0;
      pinLockedOut = true;
      pinLockoutStart = millis();
    }
    server.send(403,"application/json","{\"msg\":\"Bledny PIN\",\"silenced\":false}");
    return;
  }
  pinFailures = 0;

  // Wyciszenie tylko przy aktywnym alarmie (brak "wyciszenia na zapas")
  if (!isAlarmActive()) {
    server.send(200,"application/json","{\"msg\":\"Brak aktywnego alarmu - nie ma czego wyciszac\",\"silenced\":false}");
    return;
  }
  alarmSilenced = true;
  alarmSilenceStart = millis();
  digitalWrite(BUZZER_PIN, LOW);
  server.send(200,"application/json","{\"msg\":\"Alarm wyciszony na 10 minut\",\"silenced\":true}");
}

// ====== 10. HTML ======
String pageHTML() {
  String h;
  if (!h.reserve(6000)) return "<html><body>Brak pamieci</body></html>";

  h += "<!DOCTYPE html><html><head><meta charset='UTF-8'>";
  h += "<meta name='viewport' content='width=device-width,initial-scale=1'>";
  h += "<title>Monitor CO</title>";
  h += "<style>body{font-family:sans-serif;background:#0f172a;color:#e5e7eb;";
  h += "padding:15px;max-width:900px;margin:auto}";
  h += ".grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));margin-bottom:20px}";
  h += ".card{background:#1e293b;border-radius:15px;padding:15px;text-align:center}";
  h += ".temp{font-size:36px;font-weight:bold}";
  h += ".label{color:#94a3b8;font-size:12px;text-transform:uppercase}";
  h += "#alarm-msg{display:none;color:#ff4d4d;text-align:center;font-weight:bold;margin-bottom:15px;animation:blink 1s infinite}";
  h += "#alarm-msg.muted{color:#a8a29e;animation:none}";
  h += ".stat-bar{background:#1e293b;border-radius:10px;padding:10px;margin-bottom:15px;font-size:13px;color:#94a3b8}";
  h += "button{padding:10px 20px;border-radius:8px;border:none;background:#334155;color:white;cursor:pointer}";
  h += ".wifi-ok{color:#4ade80}.wifi-warn{color:#fb923c}.wifi-err{color:#f87171}";
  h += "@keyframes blink{0%{opacity:1}50%{opacity:0}100%{opacity:1}}</style></head><body>";

  h += "<h2 style='text-align:center;color:#38bdf8'>🔥 Monitor Kotłowni</h2>";
  h += "<div class='stat-bar'>WiFi: <span id='s_wifi'>-</span> | IP: <span id='s_ip'>-</span> | ";
  h += "Uptime: <span id='s_up'>-</span> | Heap: <span id='s_hp'>-</span> | ";
  h += "Records: <span id='s_rec'>-</span> | Reconnects: <span id='s_reconn'>-</span><br>";
  h += "Błędy czujników: Piec:<span id='s_err_p'>0</span> ";
  h += "Zas:<span id='s_err_z'>0</span> Pow:<span id='s_err_w'>0</span></div>";

  h += "<div id='alarm-msg'>⚠️ ALARM! WYSOKA TEMPERATURA KOTŁA!</div>";
  h += "<div style='text-align:center;margin-bottom:20px'>";
  h += "<button onclick='silence()' id='btnS' style='display:none'>🔕 Wycisz (10 min)</button></div>";

  h += "<div class='grid'>";
  h += "<div class='card'><div class='label'>Kocioł</div><div class='temp' style='color:#f87171' id='v_piec'>--</div></div>";
  h += "<div class='card'><div class='label'>Zasilanie</div><div class='temp' style='color:#fb923c' id='v_zas'>--</div></div>";
  h += "<div class='card'><div class='label'>Powrót</div><div class='temp' style='color:#38bdf8' id='v_pow'>--</div></div>";
  h += "</div>";

  h += "<div style='background:#1e293b;border-radius:15px;padding:15px;height:350px'><canvas id='c' style='width:100%;height:100%'></canvas></div>";

  h += "<script>";
  // Wykres rysowany własnym kodem na <canvas> (bez Chart.js z CDN), więc
  // działa także bez dostępu do internetu.
  h += "let pinReq=false,H=[],S=[['piec','#f87171','Piec'],['zasilanie','#fb923c','Zasilanie'],['powrot','#38bdf8','Powrót']];";
  h += "function fT(ts){if(!ts||ts<1600000000)return '';let d=new Date(ts*1000);";
  h += "return d.getHours()+':'+('0'+d.getMinutes()).slice(-2);}";
  // null (brak danych z czujnika) wyświetlamy jako "--", a nie "null°C"
  h += "function fC(v){return v==null?'--':Math.round(v)+'°C';}";

  // Historia (wykres) – zapisywana co 60 s
  h += "function upData(){";
  h += "fetch('/api/data?n=60').then(r=>r.json()).then(d=>{";
  h += "H=d;draw();}).catch(()=>{});}";

  // Rysowanie wykresu: siatka co 5/10/.. °C, etykiety czasu, linie z przerwami
  // w miejscach bez danych (null), legenda u góry.
  h += "function draw(){let c=document.getElementById('c'),p=devicePixelRatio||1,w=c.clientWidth,h=c.clientHeight;";
  h += "c.width=w*p;c.height=h*p;let x=c.getContext('2d');x.scale(p,p);x.font='11px sans-serif';";
  h += "let lx=36;S.forEach(s=>{x.fillStyle=s[1];x.fillRect(lx,5,14,3);x.fillStyle='#94a3b8';";
  h += "x.fillText(s[2],lx+18,11);lx+=x.measureText(s[2]).width+34;});";
  h += "let v=[];H.forEach(e=>S.forEach(s=>{if(e[s[0]]!=null)v.push(e[s[0]]);}));";
  h += "if(!v.length){x.fillText('Brak danych',w/2-30,h/2);return;}";
  h += "let lo=Math.floor(Math.min(...v)/5)*5,hi=Math.ceil(Math.max(...v)/5)*5;if(hi==lo)hi+=5;";
  h += "let st=Math.ceil((hi-lo)/25)*5,L=34,T=22,R=w-8,B=h-18,n=H.length,";
  h += "X=i=>L+(n>1?i*(R-L)/(n-1):(R-L)/2),Y=t=>B-(t-lo)*(B-T)/(hi-lo);";
  h += "x.strokeStyle='#334155';x.lineWidth=1;x.textAlign='right';";
  h += "for(let t=lo;t<=hi;t+=st){x.beginPath();x.moveTo(L,Y(t));x.lineTo(R,Y(t));x.stroke();x.fillText(t,L-4,Y(t)+4);}";
  h += "x.textAlign='center';let k=Math.max(1,Math.ceil(n/6));";
  h += "for(let i=0;i<n;i+=k)x.fillText(fT(H[i].ts),X(i),h-4);";
  h += "x.lineWidth=2;S.forEach(s=>{x.strokeStyle=s[1];x.beginPath();let up=0;";
  h += "H.forEach((e,i)=>{let t=e[s[0]];if(t==null){up=0;return;}";
  h += "up?x.lineTo(X(i),Y(t)):x.moveTo(X(i),Y(t));up=1;});x.stroke();});}";

  // Status: bieżące temperatury i stan alarmu liczony przez firmware
  h += "function upStatus(){";
  h += "fetch('/api/status').then(r=>r.json()).then(s=>{";
  h += "let wifiEl=document.getElementById('s_wifi');";
  h += "wifiEl.innerText=s.wifi;";
  h += "wifiEl.className=s.wifi=='OK'?'wifi-ok':(s.wifi.includes('WAIT')?'wifi-err':'wifi-warn');";
  h += "s_ip.innerText=s.ip;";
  h += "s_up.innerText=s.uptime;";
  h += "s_hp.innerText=s.heap;";
  h += "s_rec.innerText=s.records;";
  h += "s_reconn.innerText=s.reconnects;";
  h += "s_err_p.innerText=s.sensorErrors.piec;";
  h += "s_err_z.innerText=s.sensorErrors.zasilanie;";
  h += "s_err_w.innerText=s.sensorErrors.powrot;";
  h += "v_piec.innerText=fC(s.temps.piec);";
  h += "v_zas.innerText=fC(s.temps.zasilanie);";
  h += "v_pow.innerText=fC(s.temps.powrot);";
  h += "pinReq=s.pinRequired;";
  h += "let a=s.alarm,m=document.getElementById('alarm-msg');";
  h += "m.style.display=a.active?'block':'none';";
  h += "m.className=a.silenced?'muted':'';";
  h += "m.innerText=(a.silenced?'🔕 Wyciszony ('+Math.ceil(a.silenceLeft/60)+' min): ':'⚠️ ALARM! ')";
  h += "+(a.reason=='sensor'?'AWARIA CZUJNIKA PIECA!':'WYSOKA TEMPERATURA KOTŁA!');";
  h += "btnS.style.display=(a.active&&!a.silenced)?'inline-block':'none';";
  h += "}).catch(()=>{s_wifi.innerText='brak połączenia';s_wifi.className='wifi-err';});}";

  // Wyciszenie: POST + PIN (zapamiętany w przeglądarce po poprawnym użyciu)
  h += "function silence(){let p='';";
  h += "if(pinReq){p=localStorage.getItem('alarmPin')||prompt('PIN do wyciszenia alarmu:');if(p==null)return;}";
  h += "fetch('/api/alarm/silence',{method:'POST',headers:{'X-Alarm-Pin':p}}).then(r=>{";
  h += "if(r.status==403)localStorage.removeItem('alarmPin');else if(r.ok&&p)localStorage.setItem('alarmPin',p);";
  h += "return r.json();}).then(j=>{alert(j.msg);upStatus();}).catch(()=>alert('Błąd połączenia'));}";

  h += "onresize=draw;upData();upStatus();setInterval(upData,60000);setInterval(upStatus,5000);</script></body></html>";
  return h;
}

// ====== 12. SETUP ======
void setup() {
  Wire.begin(SDA, SCL);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  
  // Przycisk podświetlenia LCD
  pinMode(BUTTON_PIN, INPUT_PULLUP);  // Pull-up wewnętrzny, przycisk do GND

  // --- LCD Init ---
  lcd.begin(LCD_COLS, LCD_ROWS);

  lcd.noBacklight();  // Domyślnie wyłączone
  createLcdSymbols();
  showLcdStatus("CO Monitoring", "Initializing...");
  activateLcdBacklight();  // Włącz na start (30s)

  // --- Czujniki (przed WiFi: alarm musi działać także bez sieci) ---
  sensors.begin();
  sensors.setResolution(10);  // 10-bit: ±0.25°C, 187.5ms conversion time
  sensors.setWaitForConversion(true);

  delay(100);
  updateAlarm();

  // --- NTP (nieblokujące, zsynchronizuje się po połączeniu z WiFi) ---
  initTime();

  // --- WiFi (nie restartujemy przy braku sieci – praca offline) ---
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.config(local_IP, gateway, subnet, dns);
  WiFi.begin(ssid, password);

  showLcdStatus("Connect WiFi...", ssid);

  // Czekamy max 20 s, ale w tym czasie co 2 s mierzymy i sterujemy buzzerem
  unsigned long start = millis();
  unsigned long lastAlarmCheck = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    if (millis() - lastAlarmCheck > 2000) {
      lastAlarmCheck = millis();
      updateAlarm();
    }
    delay(100);
    yield();
  }
  if (WiFi.status() == WL_CONNECTED) {
    markWiFiConnected();
    showLcdStatus("WiFi: OK", WiFi.localIP().toString());
  } else {
    // Brak sieci: pracujemy offline, checkWiFi() będzie łączyć w tle
    wifiStatus.wasConnected = false;
    wifiStatus.disconnected = true;
    wifiStatus.disconnectTime = millis();
    wifiStatus.lastCheck = millis();
    showLcdStatus("No WiFi!", "Offline mode");
  }
  delay(1500);

  updateAlarm();
  updateLcd();

  // ---- ROUTES ----
  server.on("/", [](){ server.send(200,"text/html",pageHTML()); });
  
  // API endpoints - GET
  server.on("/api/data", HTTP_GET, handleApi);
  server.on("/api/status", HTTP_GET, handleStatus);
  // Wyciszenie: tylko POST z nagłówkiem X-Alarm-Pin (F-09). GET jest odrzucany,
  // żeby nie wyciszał alarmu link, <img>, prefetch ani podgląd linku.
  server.on("/api/alarm/silence", HTTP_POST, handleSilence);
  server.on("/api/alarm/silence", HTTP_GET, [](){
    sendCorsHeaders();
    server.sendHeader("Allow", "POST, OPTIONS");
    server.send(405,"application/json","{\"msg\":\"Uzyj POST\",\"silenced\":false}");
  });
  server.collectHeaders("X-Alarm-Pin");  // potrzebne, żeby server.header() widział PIN

  // CORS preflight - OPTIONS
  server.on("/api/data", HTTP_OPTIONS, [](){ sendPreflight("GET, OPTIONS"); });
  server.on("/api/status", HTTP_OPTIONS, [](){ sendPreflight("GET, OPTIONS"); });
  server.on("/api/alarm/silence", HTTP_OPTIONS, [](){ sendPreflight("POST, OPTIONS"); });

  server.begin();
  enableWatchdog();
}

// ====== 13. LOOP ======
void loop() {
  ESP.wdtFeed();
  server.handleClient();
  checkWiFi();
  checkLcdBacklight();  // Sprawdź timeout podświetlenia
  yield();

  // ---- PRZYCISK LCD (nieblokujący debounce) ----
  bool reading = digitalRead(BUTTON_PIN);
  
  // Wykryj zmianę w RAW odczycie
  if (reading != lastButtonState) {
    lastDebounceTime = millis();  // Reset timera debounce
  }
  
  // Sprawdź czy stan jest stabilny przez DEBOUNCE_DELAY
  if (millis() - lastDebounceTime > DEBOUNCE_DELAY) {
    // Stan jest stabilny - sprawdź czy się zmienił
    if (reading != stableButtonState) {
      stableButtonState = reading;  // Aktualizuj stabilny stan
      
      // Wykryj naciśnięcie (przejście HIGH → LOW)
      if (stableButtonState == LOW) {
        activateLcdBacklight();  // Włącz/przedłuż na 30s
      }
    }
  }
  
  lastButtonState = reading;  // Zapisz RAW odczyt dla następnej iteracji

  // ---- ODCZYT + ALARM + LCD (co 2 s) ----
  static unsigned long lastCheck = 0;
  if (millis() - lastCheck > 2000) {
    lastCheck = millis();
    
    // Odczyt + natychmiastowa reakcja alarmu na świeże dane
    updateAlarm();

    // Aktualizacja wyświetlacza
    updateLcd();
  }

  // ---- ZAPIS DO HISTORII (co 60 s) ----
  static unsigned long lastHistorySave = 0;
  if (millis() - lastHistorySave > 60000) {
    lastHistorySave = millis();
    saveToHistory();
  }
}

# Audyt projektu TemperatureMonitor

**Data audytu:** 2026-12-13
**Zakres:** `TemperatureMonitor.ino` (firmware ESP8266), `frontend/` (React + Vite), dokumentacja (`README.md`, `PROJECT.md`, `ANALYSIS.md`, `GEMINI.md`).
**Stan repozytorium:** commit `b94f0b1` (gałąź `main`).

### Jak przeprowadzono audyt

- Ręczny przegląd całego kodu firmware i frontendu.
- Frontend: `npm ci`, `npx vitest run`, `npx eslint .`, `npm run build`, `npm audit --omit=dev`.
- Firmware **nie był kompilowany** (brak `arduino-cli` i toolchainu ESP8266 w środowisku audytu), więc uwagi o firmware wynikają z analizy kodu.

### Podsumowanie

System robi to, co obiecuje w warunkach normalnych, a kod jest czytelny i dobrze skomentowany. Najpoważniejsze problemy dotyczą **niezawodności alarmu w sytuacjach awaryjnych**: przy niedostępnym WiFi urządzenie wpada w pętlę restartów i **w ogóle nie mierzy temperatury ani nie włącza buzzera**, a awaria czujnika pieca od momentu startu nigdy nie wywoła alarmu. Dla urządzenia, którego główną funkcją jest bezpieczeństwo kotłowni, te dwa punkty warto poprawić w pierwszej kolejności.

| Priorytet | Liczba pozycji |
|-----------|----------------|
| 🔴 Krytyczny | 3 |
| 🟠 Wysoki | 6 |
| 🟡 Średni | 8 |
| 🟢 Niski | 8 |

---

## 1. Rzeczy do naprawy

Priorytety: 🔴 krytyczny (wpływa na bezpieczeństwo / działanie alarmu), 🟠 wysoki, 🟡 średni, 🟢 niski.

### 1.1 Niezawodność alarmu (firmware)

#### 🔴 F-01. Brak WiFi przy starcie = pętla restartów bez pomiarów i bez alarmu
**Lokalizacja:** `TemperatureMonitor.ino:605-614`, `TemperatureMonitor.ino:219-222`

`setup()` czeka 20 s na WiFi, a jeśli się nie uda, wywołuje `ESP.restart()`. Czujniki są inicjalizowane dopiero po udanym połączeniu (`:625`). Skutek: gdy router jest wyłączony, uszkodzony lub restartuje się po zaniku prądu (co często zbiega się z problemami w kotłowni), urządzenie restartuje się co ~22 s **i nigdy nie odczytuje temperatur ani nie włącza buzzera**. Dodatkowo `checkWiFi()` po 2 minutach bez sieci też robi `ESP.restart()`, więc każda dłuższa awaria WiFi w trakcie pracy kończy się tą samą pętlą.

**Naprawa:** zainicjalizować czujniki, LCD i alarm **przed** WiFi; w `setup()` nie restartować przy braku sieci, tylko przejść do pracy offline i łączyć się w tle (`WiFi.setAutoReconnect(true)` lub nieblokujący automat stanów). Restart przy braku WiFi albo usunąć, albo wydłużyć (np. 30 min) i wykonywać tylko, gdy nie ma aktywnego alarmu.

#### 🔴 F-02. Awaria czujnika pieca od startu nigdy nie wywoła alarmu
**Lokalizacja:** `TemperatureMonitor.ino:278-285`, `:410`, `:714`

`firstReadDone` ustawiane jest wyłącznie przy poprawnym odczycie czujnika **pieca**. Jeśli ten czujnik jest odłączony, uszkodzony lub ma zły adres od momentu włączenia, flaga zostaje `false` na zawsze, a warunek `firstReadDone && isnan(t)` nigdy nie jest spełniony. Urządzenie pokazuje `P:ERR`, ale buzzer milczy. Problem jest opisany w `ANALYSIS.md`, ale nie został naprawiony.

**Naprawa:** zamiast flagi „pierwszy poprawny odczyt” użyć licznika prób od startu, np. alarm awarii czujnika, gdy `sensorErrorsPiec > 10` (niezależnie od tego, czy kiedykolwiek był poprawny odczyt). Sam start i tak jest chroniony progiem 10 błędów.

#### 🔴 F-03. Blokujący reconnect WiFi zamraża pomiary i buzzer nawet na ~60 s
**Lokalizacja:** `TemperatureMonitor.ino:224-245`

Każda próba reconnectu to pętla `while` do 20 s. W tym czasie `loop()` nie wywołuje `readTemperatures()` ani nie aktualizuje buzzera, LCD i serwera HTTP. Przy trzech nieudanych próbach to ~60 s „ślepoty” na 2 minuty przed restartem. Jeśli temperatura przekroczy próg w tym oknie, alarm się nie włączy.

**Naprawa:** nieblokujący reconnect: wywołać `WiFi.begin()` raz i w kolejnych iteracjach `loop()` tylko sprawdzać `WiFi.status()` z timeoutem liczonym przez `millis()`. ESP8266 ma też wbudowany auto-reconnect, który wystarczy w większości przypadków.

#### 🟠 F-04. Czujniki Zasilanie i Powrót nigdy nie przechodzą w stan „brak danych”
**Lokalizacja:** `TemperatureMonitor.ino:287-301`

Dla pieca po 10 błędach `lastTempPiec = NAN`. Dla zasilania i powrotu tej logiki brakuje, więc po odłączeniu czujnika LCD, historia i API **w nieskończoność pokazują ostatnią poprawną temperaturę**. Dokumentacja (`README.md`, sekcja API) obiecuje `null` dla niedostępnego czujnika, co dla tych dwóch czujników nigdy nie nastąpi. Użytkownik widzi „zamrożoną”, wiarygodnie wyglądającą wartość.

**Naprawa:** dodać `if (sensorErrorsZas > 10) lastTempZas = NAN;` i analogicznie dla powrotu (najlepiej wydzielić wspólną funkcję walidacji dla trzech czujników).

#### 🟠 F-05. Odczyt 85 °C (wartość po resecie DS18B20) wywoła fałszywy alarm
**Lokalizacja:** `TemperatureMonitor.ino:278`

DS18B20 zwraca dokładnie 85,0 °C, gdy odczyt nastąpi po zaniku zasilania czujnika lub przy niedokończonej konwersji (typowe przy długich przewodach i zakłóceniach). Ta wartość mieści się w zakresie walidacji (-40…120) i jest powyżej progu 75 °C, więc jeden taki odczyt natychmiast włącza buzzer.

**Naprawa:** traktować dokładnie `85.0` jako podejrzaną wartość, jeśli poprzedni odczyt był znacznie niższy (np. różnica > 10 °C), albo wymagać 2–3 kolejnych odczytów powyżej progu przed włączeniem alarmu.

#### 🟠 F-06. Brak histerezy alarmu
**Lokalizacja:** `TemperatureMonitor.ino:714`, `:719`

Alarm włącza się przy `t >= 75` i wyłącza przy `t < 75`. Przy rozdzielczości 0,25 °C temperatura oscylująca wokół progu spowoduje przełączanie buzzera co 2 s (74,75 / 75,0 / 74,75 …).

**Naprawa:** włączanie przy `>= 75`, wyłączanie dopiero przy `< 72` (próg i histereza jako `#define`).

#### 🟠 F-07. Wyciszenie działa także, gdy alarmu nie ma („wyciszenie na zapas”)
**Lokalizacja:** `TemperatureMonitor.ino:639-644`, `:716-718`

`/api/alarm/silence` ustawia `alarmSilenced = true` bez względu na stan alarmu. Jeśli ktoś przypadkiem wywoła endpoint (patrz F-09), alarm, który pojawi się w ciągu następnych 10 minut, będzie od razu wyciszony. Wyciszenie nie kasuje się też, gdy alarm ustąpi i pojawi się ponownie.

**Naprawa:** przyjmować wyciszenie tylko przy aktywnym alarmie i zerować `alarmSilenced`, gdy alarm zniknie.

### 1.2 Bezpieczeństwo

#### 🟠 F-08. Hasło WiFi zapisane w kodzie i w historii git
**Lokalizacja:** `TemperatureMonitor.ino:19-20`

SSID i hasło sieci są w kodzie źródłowym i we wszystkich commitach. Repozytorium jest obecnie prywatne, ale wystarczy je udostępnić, zrobić fork lub wkleić kod na forum/do AI, żeby dane wyciekły.

**Naprawa:** przenieść dane do pliku `secrets.h` dodanego do `.gitignore` (z szablonem `secrets.h.example`) albo do konfiguracji przez WiFiManager. **Zmienić hasło WiFi**, bo obecne pozostaje w historii git (usunięcie z historii wymaga `git filter-repo`).

#### 🟡 F-09. Wyciszenie alarmu przez nieuwierzytelniony GET z `CORS: *`
**Lokalizacja:** `TemperatureMonitor.ino:639-644`

Każde urządzenie w sieci lokalnej, a także dowolna strona internetowa otwarta w przeglądarce domownika (np. przez `<img src="http://192.168.1.98/api/alarm/silence">`), może wyciszyć alarm. GET bywa też wywoływany przez prefetch przeglądarki czy podgląd linków w komunikatorach.

**Naprawa:** zmienić na `POST`, dodać prosty token/PIN (nagłówek), ograniczyć `Access-Control-Allow-Origin` do adresu frontendu.

#### 🟢 F-10. Dashboard zależny od CDN
**Lokalizacja:** `TemperatureMonitor.ino:504`

Chart.js ładowany jest z `cdn.jsdelivr.net` bez wersji i bez `integrity` (SRI). Bez internetu wykres nie działa, a niewersjonowany URL może kiedyś przynieść niekompatybilną wersję.

**Naprawa:** przypiąć wersję (`chart.js@4.x.y`) z atrybutem `integrity`, a docelowo serwować pliki z LittleFS (patrz S-05).

### 1.3 Pozostałe błędy firmware

#### 🟡 F-11. Wbudowany dashboard pokazuje `null°C` i nie sygnalizuje awarii czujnika
**Lokalizacja:** `TemperatureMonitor.ino:545-548`

Przy braku danych karta pokazuje tekst `null°C`. Baner alarmu reaguje tylko na `piec >= 75` z historii, więc nie pokazuje awarii czujnika ani stanu wyciszenia, a dane są opóźnione do 60 s (zapis historii) + 30 s (odświeżanie).

**Naprawa:** zwracać bieżący stan alarmu z firmware (patrz S-02) i wyświetlać `--` dla `null`.

#### 🟡 F-12. Rozmiar wpisu historii prawdopodobnie inny niż w dokumentacji
**Lokalizacja:** `TemperatureMonitor.ino:57-65`

W ESP8266 Arduino core 3.x `time_t` jest 64-bitowy, więc `Entry` ma 11 B, a bufor ~15,8 KB, a nie 10 KB jak w dokumentacji. Przy ~80 KB DRAM ma to znaczenie. (Do potwierdzenia przez `Serial.println(sizeof(Entry))`.)

**Naprawa:** przechowywać `uint32_t ts` (wystarczy do 2106 r.), co da 7 B na wpis i rozwiąże też problem roku 2038 opisany w `ANALYSIS.md`.

#### 🟡 F-13. Watchdog: parametr 8000 ms jest ignorowany
**Lokalizacja:** `TemperatureMonitor.ino:111-113`

W ESP8266 Arduino `ESP.wdtEnable(timeout)` ignoruje argument (software WDT ~3,2 s, hardware ~8 s). Komentarze i dokumentacja sugerują konfigurowalny timeout 8 s. Funkcjonalnie działa, ale wprowadza w błąd przy analizie czasów blokad.

**Naprawa:** poprawić komentarz/dokumentację; przy przejściu na nieblokujący kod (F-03) problem traci znaczenie.

#### 🟡 F-14. Trend temperatury praktycznie nie działa
**Lokalizacja:** `TemperatureMonitor.ino:348-353`, `:424-427`

Trend porównuje odczyt z odczytem sprzed 2 s z progiem 0,3 °C. Woda w CO rzadko zmienia się o 0,3 °C w 2 s, a przy kroku 0,25 °C strzałki będą losowo migać od szumu.

**Naprawa:** liczyć trend względem średniej z ostatnich ~60 s (lub z ostatniego wpisu historii).

#### 🟢 F-15. Błędne bitmapy znaków LCD
**Lokalizacja:** `TemperatureMonitor.ino:128-171`

HD44780 używa 5 bitów na wiersz. Znaki `heart` i `warning` ustawiają 6. bit (`0b00111111`, `0b00100010`), a strzałki mają wiersz `0b00011101` zamiast symetrycznego `0b00010101`. Ikony wyświetlają się zniekształcone. Znak `heart` (slot 0) nie jest używany.

#### 🟢 F-16. Literówka na ekranie startowym
**Lokalizacja:** `TemperatureMonitor.ino:596` – `"Initization..."` → `"Initializing..."`.

#### 🟢 F-17. Niepotrzebne `volatile`
**Lokalizacja:** `TemperatureMonitor.ino:75-77` – zmienne nie są używane w przerwaniach; `volatile` jest zbędne (i nie daje atomowości).

### 1.4 Frontend (React)

#### 🟠 F-18. Frontend łączy się pod zły adres IP
**Lokalizacja:** `frontend/src/api/espApi.js:1`, `frontend/src/App.jsx:59`

Frontend używa `192.168.1.99`, a firmware ustawia `192.168.1.98` (`TemperatureMonitor.ino:22`, zmienione w commicie `985616e`). W obecnym stanie frontend nie połączy się z urządzeniem.

**Naprawa:** adres w zmiennej środowiskowej Vite (`VITE_ESP_URL` w `.env.local`) zamiast w kodzie; poprawić też tekst w nagłówku.

#### 🟡 F-19. 2 testy nie przechodzą
**Lokalizacja:** `frontend/src/components/HistoryChart.test.jsx:7-9`, `:33`, `:46`

Mock `Line` renderuje `<canvas>` bez `role="img"`, a testy szukają `getByRole('img')`. Wynik: `2 failed | 60 passed`. Dodatkowo test „passes correct number of data points” nie sprawdza liczby punktów (atrybut `data-points` nie jest weryfikowany).

#### 🟡 F-20. ESLint zgłasza 191 błędów
**Lokalizacja:** `frontend/eslint.config.js`

189 to `no-undef` dla `describe/it/expect/vi` w plikach testów (brak `globals.vitest` dla `*.test.*`). Pozostałe 2: nieużywany import `act` (`App.test.jsx:1`) i reguła `react-hooks/set-state-in-effect` w `usePolling.js:28`.

**Naprawa:** dodać blok konfiguracji dla testów z `globals: { ...globals.browser, ...globals.vitest }` (lub `globals.node` + vitest), usunąć nieużywany import.

#### 🟡 F-21. Logika alarmu we frontendzie różni się od firmware
**Lokalizacja:** `frontend/src/App.jsx:43-48`

Frontend pokazuje alarm, gdy **dowolny** czujnik ≥ 75 °C lub `sensorErrors > 10` dla dowolnego czujnika. Firmware (buzzer, LCD) reaguje tylko na piec. Użytkownik może zobaczyć alarm w przeglądarce przy cichym buzzerze i odwrotnie (F-02). Przycisk „Wycisz” pojawia się też wtedy, gdy buzzer w ogóle nie gra.

**Naprawa:** jedno źródło prawdy, czyli firmware zwraca `alarm: {active, reason, silenced}` w `/api/status` (S-02).

#### 🟢 F-22. `usePolling` może nakładać zapytania
**Lokalizacja:** `frontend/src/hooks/usePolling.js:27`

`setInterval` uruchamia kolejne zapytanie nawet, gdy poprzednie jeszcze trwa (ESP8266WebServer obsługuje jedno połączenie naraz). Brakuje też `AbortController` przy odmontowaniu. Lepiej użyć `setTimeout` planowanego po zakończeniu zapytania.

#### 🟢 F-23. Pozostałości szablonu Vite
`frontend/index.html` (`<title>frontend</title>`, `lang="en"`), `frontend/src/App.css`, `src/assets/hero.png`, `react.svg`, `vite.svg`, `public/icons.svg` nie są używane.

### 1.5 Dokumentacja

#### 🟢 F-24. Niespójności w dokumentacji
- `README.md:103,135,197`, `PROJECT.md:362,553` – IP `.99`, a w kodzie `.98`.
- `README.md` – opis plików `scan_sensors.ino`, `scan_i2c.ino`, `monitor_kotlowni.ino`, których nie ma w repozytorium (kod jest tylko w README).
- `README.md` – zepsute znaki: „skanического”, „Stawy statusu (prawа strona…)”, „Bły adres”.
- `GEMINI.md` – „ARM Cortex-M3” (ESP8266 to Xtensa L106), „1000+ linii” (jest 731).
- `ANALYSIS.md` – „Ring buffer overflow edge case” jest nieprawdziwy: przy `histCount >= MAX_HISTORY` wykonuje się gałąź `else`, więc zapisu poza tablicą nie ma.
- Opis `↓` w README: „maleje (<0.3°C)” zamiast „spadek o >0,3 °C”.

#### 🟢 F-25. Brak CI
Testy i lint frontendu nie są uruchamiane automatycznie, stąd czerwone testy na `main` (F-19, F-20).

---

## 2. Sugestie do wdrożenia (bez psucia obecnej funkcjonalności)

Poniższe zmiany zachowują istniejące API i zachowanie dla użytkownika, ewentualnie tylko je rozszerzają.

| # | Sugestia | Korzyść | Nakład |
|---|----------|---------|--------|
| S-01 | **Wydzielić konfigurację** do `config.h` (progi, piny, IP) i `secrets.h` (WiFi, w `.gitignore`) | Bezpieczeństwo (F-08), łatwiejsza zmiana progów | Mały |
| S-02 | **Rozszerzyć `/api/status`** o pola `current: {piec, zasilanie, powrot}` i `alarm: {active, reason, silenced, silencedLeftSec}` (nowe pola, stare zostają) | Dashboardy pokazują stan „na żywo” zamiast z historii sprzed minuty; spójna logika alarmu (F-11, F-21) | Mały |
| S-03 | **Wspólna funkcja walidacji czujnika** (`validateSensor(raw, &last, &errors)`) | Usuwa zduplikowany kod i naprawia F-04 za jednym razem | Mały |
| S-04 | **Nieblokująca maszyna stanów WiFi** + start bez WiFi | Usuwa F-01 i F-03; alarm działa zawsze | Średni |
| S-05 | **Serwować frontend z LittleFS** (zbudowany `dist/` wgrany do flash) zamiast HTML w `String` | Jeden nowoczesny dashboard, brak 9,5 KB alokacji na każde żądanie `/`, działa bez internetu | Średni |
| S-06 | **mDNS** (`ESP8266mDNS`, np. `http://kotlownia.local`) | Nie trzeba pamiętać IP; frontend przestaje zależeć od twardego adresu | Mały |
| S-07 | **OTA** (`ArduinoOTA` lub `ESP8266HTTPUpdateServer` z hasłem) | Aktualizacja bez schodzenia do kotłowni z kablem USB | Mały |
| S-08 | **Rozdzielczość historii 0,5 °C** – `int8_t` jako `temp*2` (zakres -64…63,5 °C) albo `int16_t` w 0,1 °C | Wykres mniej „schodkowy”; przy 7–10 B/wpis wciąż mieści się w RAM | Mały |
| S-09 | **Test buzzera** przy starcie (krótki sygnał 100 ms) i długie przytrzymanie przycisku jako lokalne wyciszenie alarmu | Wiadomo, że buzzer działa; wyciszenie bez telefonu | Mały |
| S-10 | **Endpoint `/api/info`** z wersją firmware, datą kompilacji (`__DATE__`), progami alarmowymi | Frontend nie musi powielać `TEMP_ALARM_THRESHOLD = 75` (dziś w 3 miejscach) | Mały |
| S-11 | **CI w GitHub Actions**: `npm ci && npm run lint && npx vitest run` dla `frontend/` oraz `arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2` dla firmware | Wyłapuje regresje przed merge | Mały |
| S-12 | **Testy jednostkowe logiki firmware na PC** – wydzielić ring buffer, walidację i logikę alarmu do czystego C++ (bez Arduino) i testować np. przez PlatformIO `native` | Logika alarmu jest krytyczna, a dziś nie ma do niej testów | Średni |
| S-13 | **Przejście na PlatformIO** (opcjonalnie) z przypiętymi wersjami bibliotek | Powtarzalne buildy, łatwe CI, testy natywne | Średni |
| S-14 | **Logowanie przez `Serial`** zdarzeń (alarm, reconnect, błąd czujnika) za flagą `DEBUG` | Łatwiejsza diagnostyka w terenie | Mały |
| S-15 | **Zapamiętać przyczynę restartu** (`ESP.getResetReason()`) i licznik restartów w `/api/status` | Widać, czy urządzenie się restartuje (WDT, brownout, WiFi) | Mały |

---

## 3. Możliwości rozbudowy aplikacji

### 3.1 Powiadomienia zdalne (największa wartość)
Buzzer w kotłowni słychać tylko na miejscu. Warto dodać powiadomienia o alarmie i awarii czujnika:
- **ntfy.sh** lub **Pushover** – push na telefon jednym żądaniem HTTP z ESP,
- **Telegram Bot API** – powiadomienia plus komendy (`/status`, `/wycisz`),
- e-mail przez SMTP (np. biblioteka ESP Mail Client).

Ważne: powiadomienia przy przekroczeniu progu, awarii czujnika, braku odczytów i **powrocie do normy**.

### 3.2 Integracja z Home Assistant przez MQTT
`PROJECT.md` opisuje integrację przez REST (3 osobne zapytania co 30 s). Lepiej: **MQTT z autodiscovery** (biblioteka PubSubClient). HA automatycznie wykryje czujniki i alarm, dostanie historię w swojej bazie, a automatyzacje (np. powiadomienia, wyłączenie pompy) będą proste.

### 3.3 Trwała i dłuższa historia
- Zapis historii do **LittleFS** co np. 15 min (przetrwa restart/zanik prądu),
- Agregacja długoterminowa: średnie/min/max godzinowe za 30 dni,
- Eksport CSV z poziomu dashboardu,
- Alternatywnie wysyłka do **InfluxDB + Grafana** lub przez MQTT do HA.

### 3.4 Konfiguracja z poziomu przeglądarki
Strona ustawień zapisywana w LittleFS/EEPROM: progi alarmowe dla każdego czujnika, histereza, czas wyciszenia, nazwy czujników, interwały. Do tego **WiFiManager** (portal konfiguracyjny AP przy braku sieci), dzięki czemu nie trzeba wgrywać firmware przy zmianie hasła WiFi.

### 3.5 Rozszerzona logika alarmów
- Osobne progi dla zasilania i powrotu,
- **Alarm niskiej temperatury** (wygaszony piec, ryzyko zamarznięcia instalacji),
- **Alarm szybkiego wzrostu** (np. > 5 °C/min – wczesne ostrzeżenie przed przegrzaniem),
- **Alarm małej różnicy zasilanie–powrót** (Δt) – może wskazywać na awarię pompy obiegowej,
- Różne wzorce dźwięku buzzera zależnie od typu alarmu.

### 3.6 Analityka pracy kotła
- Wyliczanie **Δt (zasilanie – powrót)** i wyświetlanie na wykresie/LCD,
- Wykrywanie cykli pracy (rozpalenie, wygasanie), czas pracy na dobę,
- Szacunek zużycia opału na podstawie czasu pracy,
- Widok dzienny/tygodniowy z porównaniem dni.

### 3.7 Dodatkowe czujniki i wyjścia
- **Czujnik CO (czad)**, np. MQ-7, lub dym – realne zagrożenie w kotłowni,
- Czujnik temperatury w pomieszczeniu / zewnętrzny (pogodówka),
- Czujnik ciśnienia instalacji (przetwornik analogowy na A0),
- **Przekaźnik** do sterowania pompą obiegową lub zaworem (np. awaryjne włączenie pompy przy przegrzaniu),
- Automatyczne wykrywanie czujników DS18B20 i przypisywanie ról w ustawieniach zamiast twardych adresów.

### 3.8 Frontend
- **PWA** (instalacja na telefonie, ikona, tryb offline z ostatnimi danymi) + Web Push,
- Wybór zakresu wykresu (1 h / 6 h / 24 h – API już obsługuje `n` do 1440),
- Linia progu alarmu na wykresie, wskaźnik „dane sprzed X s”,
- Tryb jasny/ciemny, układ dla tabletu na ścianie.

### 3.9 Sprzęt
- Migracja na **ESP32** (więcej RAM, dwa rdzenie, pomiary i alarm niezależne od WiFi, Bluetooth),
- Wyświetlacz 20×4 lub OLED (więcej informacji: Δt, godzina, IP),
- Zasilanie awaryjne (moduł UPS 18650), żeby alarm działał podczas zaniku prądu,
- Obudowa z dławikami i ekranowany przewód dla 1-Wire (mniej błędów odczytu).

---

## Proponowana kolejność prac

1. **F-01, F-02, F-03** – alarm musi działać zawsze, niezależnie od WiFi i od tego, który czujnik padł (realnie: S-04 + poprawka `firstReadDone`).
2. **F-04, F-05, F-06, F-07** – wiarygodność odczytów i alarmu.
3. **F-08** – sekrety poza repozytorium, zmiana hasła WiFi.
4. **F-18, F-19, F-20 + S-11** – frontend łączy się z urządzeniem, testy i lint zielone, CI.
5. **S-02, S-06, S-07** – stan na żywo w API, mDNS, OTA.
6. Rozbudowa: powiadomienia (3.1) i MQTT/Home Assistant (3.2).

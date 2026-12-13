# Monitor Kotłowni — Frontend

Aplikacja React prezentująca dane z ESP8266 przez REST API.

## Wymagania

- **Node.js** ≥ 18
- ESP8266 z wgranym firmware `TemperatureMonitor.ino` dostępny w sieci lokalnej

## Konfiguracja

Domyślny adres urządzenia to `http://192.168.1.98` (taki sam jak w firmware).
Aby użyć innego adresu, skopiuj `.env.example` jako `.env.local` i ustaw:

```
VITE_ESP_URL=http://192.168.1.98
```

Po zmianie `.env.local` uruchom ponownie `npm run dev` lub zbuduj aplikację od nowa.

## Instalacja

```bash
cd frontend
npm install
```

## Uruchomienie (tryb deweloperski)

```bash
npm run dev
```

Otwórz [http://localhost:5173](http://localhost:5173) w przeglądarce.

> Upewnij się, że przeglądarka ma dostęp do adresu ESP8266 — oba urządzenia muszą być w tej samej sieci lokalnej.

## Budowanie (produkcja)

```bash
npm run build
```

Pliki wynikowe trafiają do folderu `dist/`. Można je serwować dowolnym statycznym serwerem HTTP.

### Serwowanie lokalnie

```bash
npm run preview
```

Otwiera gotowy build na [http://localhost:4173](http://localhost:4173).

### Serwowanie zewnętrznym serwerem

```bash
npx serve dist
```

Lub skopiuj zawartość `dist/` na dowolny serwer WWW (nginx, Apache, itp.).

## Funkcje

| Funkcja | Opis |
|---------|------|
| Karty temperatur | Kocioł, Zasilanie, Powrót — bieżące odczyty z `/api/status` (`temps`); starsze firmware: ostatni rekord historii |
| Alarm | Stan alarmu z firmware (`alarm` w `/api/status`): przegrzanie pieca lub awaria czujnika pieca, z informacją o wyciszeniu |
| Wyciszenie alarmu | `POST /api/alarm/silence` z nagłówkiem `X-Alarm-Pin`; pole PIN pojawia się, gdy firmware go wymaga (PIN zapamiętywany w przeglądarce) |
| Status systemu | WiFi, IP, uptime, wolna pamięć heap, liczba rekordów, błędy czujników |
| Wykres historyczny | Ostatnie 60 pomiarów (1h), linie dla każdego czujnika, null = przerwa |
| Auto-odświeżanie | `/api/status` co 10 s, `/api/data?n=60` co 60 s |
| Obsługa błędów | Spinner podczas ładowania, komunikat błędu z przyciskiem "Ponów" |

## Endpointy API (ESP8266)

| Endpoint | Metoda | Opis |
|----------|--------|------|
| `/api/data?n=60` | GET | Historia temperatur (ostatnie N rekordów, max 1440) |
| `/api/status` | GET | Status systemu: WiFi, uptime, heap, błędy, bieżące temperatury, stan alarmu |
| `/api/alarm/silence` | POST | Wyciszenie alarmu na 10 minut (nagłówek `X-Alarm-Pin`) |

Pola `piec`, `zasilanie`, `powrot` mogą mieć wartość `null` gdy czujnik był niedostępny.

## Struktura projektu

```
frontend/
├── src/
│   ├── api/
│   │   └── espApi.js           # fetch calls + ESP_BASE_URL
│   ├── hooks/
│   │   └── usePolling.js       # generic polling hook
│   ├── components/
│   │   ├── TemperatureCard.jsx # karta z temperaturą
│   │   ├── AlarmBanner.jsx     # baner alarmu + wyciszenie
│   │   ├── StatusBar.jsx       # pasek statusu systemu
│   │   ├── HistoryChart.jsx    # wykres react-chartjs-2
│   │   └── LoadingSpinner.jsx  # spinner + komunikat błędu
│   ├── App.jsx                 # root komponent, polling, logika
│   ├── App.module.css
│   └── index.css               # dark theme, reset
├── dist/                       # gotowy build (po npm run build)
├── package.json
└── README.md
```

# Changelog

Wszystkie istotne zmiany w aplikacji **Rodzinny Planer** (zarówno dla PWA na iOS/Web, jak i natywnej aplikacji Android) są dokumentowane w tym pliku.

Format oparty na [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), a wersjonowanie zgodne z [Semantic Versioning](https://semver.org/lang/pl/).

> **Jak kolejkować i wypuszczać nowe wersje:**
> 1. Nowe zmiany dopisuj w sekcji `## [Unreleased]` (pod `Dodano`, `Zmieniono` lub `Naprawiono`).
> 2. Gdy będziesz gotowy do wydania nowej wersji, uruchom:
>    - `npm run release:patch` (np. `3.5.0` → `3.5.1` – poprawki)
>    - `npm run release:minor` (np. `3.5.0` → `3.6.0` – nowe funkcje)
>    - `npm run release:major` (np. `3.5.0` → `4.0.0` – duże zmiany)
>    Skrypt automatycznie zaktualizuje `package.json`, `src/utils/constants.js`, `android/app/build.gradle` (`versionCode` i `versionName`) oraz przeniesie zmiany z `[Unreleased]` do nowej wersji w `CHANGELOG.md`.
> 3. Następnie zbuduj paczkę Androida: `npm run build:android` i wygeneruj APK/AAB w Android Studio.

---

## [Unreleased]

### Dodano
- **Natywne powiadomienia Android (`@capacitor/local-notifications`):** Obsługa uprawnień `POST_NOTIFICATIONS`, dedykowany kanał powiadomień `rodzinny_planer_default`, planowanie przypomnień wydarzeń i zadań w `AlarmManager` (działają także po ubiciu aplikacji) oraz przekierowanie do właściwej zakładki po kliknięciu powiadomienia.
- **Integracja natywna Android (`@capacitor/app`, `@capacitor/status-bar`, FCM):** Obsługa sprzętowego przycisku Wstecz (zamykanie okien/powrót do Dziś), ciemny pasek stanu `#121214`, `adjustResize` dla klawiatury, automatyczne wersjonowanie nazw plików APK (`rodzinny-planer-vX.Y.Z-debug.apk`) oraz bezpieczna rejestracja FCM (`@capacitor/push-notifications`) po dodaniu `google-services.json`.

### Zmieniono
- **Uproszczone i uniwersalne menu powiadomień:** Przebudowano sekcję powiadomień w Ustawieniach na jeden przejrzysty status, jeden przycisk włącz/wyłącz oraz uniwersalny przycisk testowy (usunięto przestarzałe komunikaty Supabase).

### Naprawiono
- Naprawiono wyświetlanie i testowanie powiadomień systemowych w natywnej aplikacji Android (z zachowaniem Web Push na iOS PWA).
- Naprawiono zapisywanie `family_id` w `push_subscriptions` po stronie backendu oraz dodano obsługę wysyłki Firebase FCM (`firebase-admin`) do urządzeń Android.

---

## [3.5.0] - 2026-12-05

### Dodano
- **Natywna aplikacja Android (Capacitor):** Przygotowano standardowy projekt Android (`android/`) oparty o Capacitor (`pl.rodzinnyplaner.app`), rezygnując z PWABuilder/TWA.
- **Ikony Android:** Rozszerzono `scripts/generate_icons.js` o automatyczne generowanie ikon launchera (`mipmap-mdpi` – `mipmap-xxxhdpi`) oraz tło adaptacyjne `#121214`.
- **Wspólne wersjonowanie i Changelog:** Dodano `CHANGELOG.md` oraz skrypt `scripts/release.js` synchronizujący wersję pomiędzy `package.json`, UI aplikacji (`APP_VERSION` w `src/utils/constants.js`) i `android/app/build.gradle` (`versionName` + `versionCode`).
- **Konfiguracja API dla Androida:** Dodano obsługę `.env.android` (`npm run build:android`) oraz opcjonalnego nadpisania adresu serwera w `localStorage` (`rp_api_url`).

### Zmieniono
- **Koegzystencja Android + iOS PWA:** Wyłączono rejestrację Service Workera (`/sw.js`) wewnątrz natywnej powłoki Capacitor na Androidzie, zachowując pełne działanie PWA (manifest, Service Worker, Web Push) na iOS oraz w przeglądarkach.
- Zsynchronizowano `APP_VERSION` z wersją projektu (`v3.5.0`).

---

## [3.4.0] - 2026-12-05

### Zmieniono
- Ostatnia wersja sprzed przejścia na natywną aplikację Android (poprawki safe-area PWA, refaktoryzacja modułu budżetu, poprawki uwierzytelniania i migracji bazy danych na własnym backendzie).

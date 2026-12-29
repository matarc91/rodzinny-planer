# Rodzinny Planer (v3.5.0) — Opis Aplikacji

**Rodzinny Planer** to wieloplatformowa aplikacja do codziennej organizacji życia rodzinnego — łącząca wspólny kalendarz, zadania, listę zakupów, notatki, tablicę wiadomości oraz domowy budżet i cele finansowe w jednym miejscu.

Aplikacja działa w czasie rzeczywistym (**WebSocket**), wspiera pracę bez dostępu do sieci (**Offline-First**: lokalny cache + kolejka Outbox) i jest dostępna zarówno jako **PWA** (iOS, Desktop, przeglądarki), jak i **natywna aplikacja Android** (Capacitor 9, identyfikator pakietu `pl.rodzinnyplaner.app`).

Całość utrzymana jest w spójnym, ciemnym motywie graficznym **Dark Obsidian** (tło `#121214`, powierzchnie `#1E1E22`, ciepły bursztynowy akcent `#E2B053` oraz zieleń `#4E9A58`), z typografią **Fraunces**, **Inter** oraz **IBM Plex Mono**.

---

## 1. Platformy i dostępność

- **Web / PWA (iOS, Desktop, przeglądarki internetowe)**
  - Możliwość instalacji na ekranie głównym dzięki `public/manifest.json` (tryb `standalone`, orientacja pionowa).
  - Skróty szybkiego dostępu z ikony aplikacji: *Wydarzenie*, *Zadanie*, *Lodówka*, *Zakupy*.
  - Obsługa Service Workera (`public/sw.js`) oraz powiadomień **Web Push (VAPID)**.
- **Natywna aplikacja Android (`android/`, Capacitor 9)**
  - Dedykowany proces budowania (`npm run build:android`) i osobna konfiguracja środowiska (`.env.android`, opcjonalne nadpisanie adresu API w `localStorage` pod kluczem `rp_api_url`).
  - Obsługa sprzętowego przycisku **Wstecz** (kolejno: zamykanie otwartych modali/arkusza, powrót do zakładki *Dziś*, minimalizacja aplikacji).
  - Ciemny pasek stanu (`@capacitor/status-bar`), `adjustResize` dla klawiatury ekranowej oraz automatyczna synchronizacja oczekujących zmian po powrocie aplikacji na pierwszy plan (`@capacitor/app`).
  - Service Worker jest wyłączony wewnątrz powłoki Capacitor na Androidzie, co zapewnia bezkonfliktową koegzystencję aplikacji natywnej z wersją PWA na iOS i przeglądarkach.

---

## 2. Nawigacja i interfejs użytkownika (Układ 4+1)

Interfejs został zoptymalizowany pod obsługę jedną ręką na urządzeniach mobilnych oraz czytelny podgląd na komputerach:

- **Nagłówek aplikacji:**
  - logo i nazwa rodziny,
  - wskaźnik aktywnego profilu domownika,
  - wskaźnik statusu synchronizacji (`synced` / `pending` / `offline`),
  - przycisk **Centrum Powiadomień** z licznikiem nieprzeczytanych powiadomień.
- **Dolny pasek nawigacji (4+1):**
  - 4 stałe moduły zawsze pod ręką: **Dziś**, **Kalendarz**, **Zadania**, **Notatki**,
  - przycisk **Więcej**, otwierający wysuwany arkusz (`MoreMenuSheet`) z modułami dodatkowymi:
    - **Lista Zakupów** (z licznikiem pozycji do kupienia),
    - **Tablica (Lodówka)** *(możliwość włączenia/wyłączenia w ustawieniach)*,
    - **Budżet Domowy** *(możliwość włączenia/wyłączenia w ustawieniach)*,
    - **Ustawienia i Profile**.
- **Pływający przycisk akcji (FAB `+`):** kontekstowe dodawanie nowych wpisów w aktualnie otwartym widoku.

---

## 3. Moduły funkcjonalne

### 3.1. Pulpit „Dziś” (`TodayView`)
- Dynamiczne powitanie dopasowane do pory dnia i imienia aktywnego domownika (*„Dzień dobry, …”*, *„Dobry wieczór, …”*).
- Przypięte wiadomości z Tablicy Rodzinnej (widoczne na górze ekranu, gdy moduł Tablicy jest aktywny).
- Sekcja **zaległych zadań** z wyróżnieniem wizualnym i szybkim odhaczaniem.
- Chronologiczna agenda dzisiejszych wydarzeń z kalendarza.
- Lista zadań zaplanowanych na dziś (w tym cyklicznych) z możliwością szybkiego oznaczenia jako wykonane.
- Klikalny widżet wspólnej listy zakupów z liczbą niekupionych produktów.

### 3.2. Kalendarz Rodzinny (`CalendarView`)
- Siatka miesięczna w układzie europejskim (tydzień rozpoczyna się od poniedziałku) z wygodnym przełączaniem miesięcy.
- Filtrowanie wydarzeń według wybranego domownika lub podgląd wspólny (*Wszyscy*).
- Obsługa wydarzeń jednorazowych, wielodniowych oraz cyklicznych: *Jednorazowo*, *Codziennie*, *Co tydzień*, *Co 2 tyg.*, *Co 4 tyg.*, wraz z obsługą wykluczonych dat (`excludedDates`).
- Kolorowe oznaczenia przypisanych osób oraz czytelne badge w siatce miesiąca.
- Konfigurowalne przypomnienia dla wydarzeń: *Brak*, *O czasie wydarzenia*, *1 godz. przed*, *2 godz. przed*, *1 dzień przed*.
- Podgląd i edycja szczegółów oraz notatki w opisie wydarzenia.

### 3.3. Zadania i Archiwum (`TasksView`)
- Przejrzysty podział w wybranym miesiącu: zadania na dziś (z wyróżnieniem zaległych), dalsze zadania w miesiącu oraz zadania zrealizowane.
- Nawigacja miesięczna (poprzedni / następny / powrót do bieżącego miesiąca) oraz filtrowanie po domownikach.
- Obsługa zadań jednorazowych i powtarzalnych (cyklicznych) oraz cofanie wykonania jednym kliknięciem.
- Bogate notatki (TipTap) w szczegółach zadania.
- Dedykowane **Archiwum zadań** grupujące wszystkie zrealizowane zadania według miesięcy ukończenia (wraz z licznikiem archiwalnych pozycji z poprzednich miesięcy).

### 3.4. Notatki Prywatne (`NotesView`)
- Wbudowany edytor tekstu sformatowanego **TipTap 3**: nagłówki, pogrubienie, kursywa, kod śródliniowy, cytaty, bloki kodu, linie oddzielające oraz interaktywne listy kontrolne (`taskList` / `taskItem`).
- Możliwość bezpośredniego odhaczania elementów listy kontrolnej na karcie notatki bez wchodzenia w tryb edycji.
- Menu kontekstowe na każdej karcie notatki: edycja, usuwanie oraz konwersja notatki na **zadanie**, **wydarzenie w kalendarzu** lub **wiadomość na tablicy**.

### 3.5. Wspólna Lista Zakupów (`ShoppingView`)
- Podział na **9 kategorii sklepowych**: *Warzywa i Owoce*, *Nabiał*, *Pieczywo*, *Mięso i Ryby*, *Sypkie i Przetwory*, *Napoje*, *Mrożonki*, *Chemia i Dom*, *Inne*.
- Automatyczne rozpoznawanie kategorii podczas wpisywania nazwy produktu na podstawie słów kluczowych (z możliwością ręcznego nadpisania).
- Opcjonalne pole ilości, pełna edycja pozycji oraz szybkie odhaczanie do koszyka.
- Filtrowanie po kategorii oraz statusie listy (*Do kupienia* / *W koszyku* / *Wszystkie*).
- Czyszczenie kupionych pozycji z koszyka.

### 3.6. Tablica Rodzinna / Lodówka (`WallView`)
- Kolorowe karteczki z wiadomościami dla domowników w układzie kafelkowym (masonry) z obsługą formatowania treści (`RichContentView`).
- Dodawanie, edycja i usuwanie wpisów wraz z oznaczeniem autora i daty dodania.
- Przypinanie ważnych ogłoszeń (`isPinned`) na górze tablicy oraz automatyczne wyświetlanie ich na pulpicie *Dziś*.
- Moduł można włączać i wyłączać w Ustawieniach.

### 3.7. Budżet Domowy (`BudgetView` i `ExpiringObligationsSection`)
- **Miesięczny budżet operacyjny** z nawigacją po miesiącach oraz inicjalizacją nowego miesiąca jednym kliknięciem (skopiowanie przychodów, kosztów stałych i limitów kategorii z poprzedniego miesiąca).
- **Bilans główny:** wyliczanie dostępnych wolnych środków według wzoru:  
  `Dostępne wolne środki = Przychody − Koszty stałe − Wydatki bieżące − Raty (opłacone)`.
- Klikalne kafelki składowe i kategorie otwierające modale szczegółów (`BudgetDetailsModal`) z możliwością podglądu, dodawania, edycji i usuwania pozycji.
- **Kategorie wydatków** z miesięcznymi limitami kwotowymi, paskami postępu, licznikiem operacji i ostrzeżeniami o przekroczeniu limitu.
- **Cele finansowe i inwestycyjne:**
  - obsługa celów **kwotowych** (np. *Poduszka finansowa*, *IKZE Mąż (JDG)*, *IKZE Żona (Etat)*, *Wakacje*) oraz **otwartych `∞` planów ciągłych** (np. *Portfel ETF*, *Nadpłata hipoteki*),
  - automatyczna kumulacja wpłat ze wszystkich miesięcy z uwzględnieniem stanu początkowego,
  - bezpośrednie dodawanie, edycja i usuwanie wpłat na wybrany cel oraz oznaczanie celu jako zrealizowanego.
- **Zobowiązania terminowe i raty 0%:** śledzenie liczby spłaconych rat, dat zakończenia oraz planowanie przekierowania uwolnionego kapitału na wybrany cel (np. nadpłatę hipoteki, poduszkę finansową, ETF lub IKZE).
- Moduł można włączać i wyłączać w Ustawieniach.

### 3.8. Centrum Powiadomień (`NotificationCenterModal`)
- Historia odebranych zdarzeń i przypomnień zapisywana lokalnie z czytelnym formatem czasu (*„Przed chwilą”*, *„X min temu”*, *„Wczoraj”* itd.).
- Oznaczanie pojedynczych lub wszystkich powiadomień jako przeczytane oraz czyszczenie historii.
- Kliknięcie powiadomienia przenosi bezpośrednio do powiązanej zakładki (np. *Zadania*, *Kalendarz*, *Lodówka*, *Zakupy*, *Budżet*).

### 3.9. Ustawienia, Profile i Diagnostyka (`SettingsView`, `AppLogsSection`)
- Podgląd i udostępnianie unikalnego **6-znakowego kodu zaproszenia** do rodziny.
- Zarządzanie profilami domowników: dodawanie, edycja i usuwanie (imię, kolor, awatar emoji).
- Przełączanie dostępności modułów opcjonalnych (Tablica, Budżet).
- Uproszczona sekcja powiadomień z jednym przejrzystym statusem, przyciskiem włącz/wyłącz oraz uniwersalnym przyciskiem testowym (dostosowanym do Web Push na PWA oraz natywnych powiadomień na Androidzie).
- Zmiana hasła, wylogowanie, podgląd **logów diagnostycznych** aplikacji oraz opcje opuszczenia rodziny, usunięcia rodziny lub usunięcia konta użytkownika.

---

## 4. Konta użytkowników, rodziny i bezpieczeństwo

- **Uwierzytelnianie:** rejestracja i logowanie za pomocą adresu e-mail i hasła (hashowanie `bcryptjs`, tokeny JWT ważne 30 dni), weryfikacja adresu e-mail i reset hasła (wysyłka wiadomości przez `nodemailer`).
- **Onboarding rodzinny:** po zalogowaniu użytkownik może utworzyć nową rodzinę lub dołączyć do istniejącej za pomocą unikalnego **6-znakowego kodu alfanumerycznego** (`families.join_code`, generowanego bez mylących znaków `0/O`, `1/I`), a następnie wybrać lub utworzyć swój profil domownika.
- **Izolacja danych:** każde żądanie REST oraz połączenie WebSocket weryfikuje ważność tokenu JWT i przynależność użytkownika do danej rodziny w tabeli `profiles`.

---

## 5. Synchronizacja w czasie rzeczywistym, Offline-First i Powiadomienia

### 5.1. Synchronizacja Realtime (WebSocket `/ws`)
- Serwer zarządza osobnymi pokojami dla każdej rodziny (`rooms`).
- Po zapisie zmian (`PUT /api/families/:id/state`) serwer rozsyła komunikat `state_update` do pozostałych aktywnych urządzeń w tej rodzinie.
- Mechanizm `ping/pong` (co 30 sekund) wykrywa i czyści zerwane połączenia.

### 5.2. Tryb Offline-First (`src/api.js`)
- Stan rodziny jest buforowany lokalnie w `localStorage`.
- Zmiany wprowadzone bez połączenia z siecią trafiają do kolejki **Outbox** i są automatycznie wysyłane po odzyskaniu dostępu do internetu (zdarzenie `online`) lub po przywróceniu aplikacji Android na pierwszy plan.
- Nagłówek aplikacji na bieżąco odzwierciedla aktualny stan synchronizacji (`synced` / `pending` / `offline`).

### 5.3. Wielowarstwowy system powiadomień
1. **Web Push (VAPID):** szyfrowane powiadomienia w tle dla przeglądarek i zainstalowanej aplikacji PWA na iOS (obsługiwane przez `web-push` i `public/sw.js`).
2. **Firebase Cloud Messaging (FCM):** obsługa powiadomień zdalnych dla natywnej aplikacji Android (`firebase-admin` po stronie backendu + `@capacitor/push-notifications` po stronie klienta po dostarczeniu `google-services.json`).
3. **Natywne powiadomienia lokalne Android (`@capacitor/local-notifications`):** kanał `rodzinny_planer_default`, uprawnienie `POST_NOTIFICATIONS` i planowanie przypomnień o wydarzeniach oraz zadaniach w systemowym `AlarmManager` (działają także po całkowitym zamknięciu aplikacji).
4. **Serwerowy harmonogram przypomnień (`reminderScheduler.js`):** uruchamiany co minutę w strefie czasowej `Europe/Warsaw`, sprawdzający terminy wydarzeń jednorazowych i cyklicznych oraz wysyłający powiadomienia do przypisanych urządzeń.

---

## 6. Architektura techniczna i stos technologiczny

| Warstwa | Wykorzystane technologie |
| :--- | :--- |
| **Frontend** | React 19, Vite 8, Tailwind CSS 3 (`@tailwindcss/typography`), Lucide React, TipTap 3, date-fns 4, Capacitor 9 (`android`, `app`, `local-notifications`, `push-notifications`, `status-bar`) |
| **Backend (`backend/api/`)** | Node.js (ESM), Express 4, WebSocket (`ws`), PostgreSQL 16 (`pg`), `jsonwebtoken`, `bcryptjs`, `web-push`, `firebase-admin`, `nodemailer`, `uuid` |
| **Infrastruktura** | Docker Compose (`postgres:16-alpine` + kontener `planer-api` wystawiający API, WebSocket `/ws` i zbudowane pliki statyczne SPA) |
| **Narzędzia i zasoby** | ESLint 10, `sharp` (generator ikon PWA oraz Android `mipmap-*` w `scripts/generate_icons.js`), skrypt wersjonowania `scripts/release.js` |

### Schemat bazy danych PostgreSQL (`backend/init.sql`)
- **`users`** — konta użytkowników (e-mail, hash hasła, status weryfikacji, tokeny weryfikacyjne i resetu hasła).
- **`families`** — grupy rodzinne (nazwa, unikalny `join_code`, właściciel).
- **`profiles`** — powiązanie konta użytkownika z rodziną, identyfikatorem domownika (`person_id`), nazwą wyświetlaną i rolą (`owner` / `member`).
- **`family_state`** — pełny stan danych rodziny przechowywany jako `JSONB` (domownicy, wydarzenia, zadania, notatki, tablica, zakupy, budżety miesięczne, cele finansowe, zobowiązania terminowe, ustawienia).
- **`push_subscriptions`** — aktywne subskrypcje Web Push / FCM powiązane z użytkownikiem i rodziną.

---

## 7. Podstawowe komendy

### Frontend i narzędzia (katalog główny)
```bash
# Instalacja zależności
npm install

# Uruchomienie serwera deweloperskiego (port 3000)
npm run dev

# Zbudowanie wersji produkcyjnej web / PWA
npm run build

# Sprawdzenie jakości kodu
npm run lint

# Generowanie ikon PWA i Android
npm run icons:generate
```

### Android (Capacitor)
```bash
# Build frontendu z konfiguracją .env.android i synchronizacja z projektem Android
npm run build:android

# Otwarcie projektu w Android Studio
npm run android:open
```

### Wersjonowanie i wydania
Skrypt `scripts/release.js` synchronizuje wersję pomiędzy `package.json`, `src/utils/constants.js` (`APP_VERSION`), `android/app/build.gradle` (`versionCode` i `versionName`) oraz `CHANGELOG.md`:
```bash
npm run release:patch   # np. 3.5.0 → 3.5.1
npm run release:minor   # np. 3.5.0 → 3.6.0
npm run release:major   # np. 3.5.0 → 4.0.0
```

### Backend i baza danych (katalog `backend/`)
```bash
# Uruchomienie PostgreSQL 16 oraz API/WebSocket w kontenerach Docker
docker compose up -d
```

---
*Opis wygenerowany na podstawie aktualnego stanu kodu projektu **Rodzinny Planer v3.5.0**.*

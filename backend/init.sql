-- ============================================================
-- Schemat bazy danych: Planer Rodzinny (cosmere PostgreSQL)
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Użytkownicy (zastępuje Supabase auth.users)
CREATE TABLE IF NOT EXISTS users (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email               TEXT UNIQUE NOT NULL,
  password_hash       TEXT NOT NULL,
  is_verified         BOOLEAN DEFAULT false,
  verification_token  TEXT,
  verification_expires TIMESTAMPTZ,
  reset_token         TEXT,
  reset_expires       TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Rodziny
CREATE TABLE IF NOT EXISTS families (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL,
  join_code           TEXT UNIQUE NOT NULL,
  owner_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Profile (powiązanie użytkownik ↔ rodzina ↔ osoba w planerze)
CREATE TABLE IF NOT EXISTS profiles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID REFERENCES users(id) ON DELETE CASCADE,
  family_id           UUID REFERENCES families(id) ON DELETE CASCADE,
  person_id           TEXT,
  display_name        TEXT,
  role                TEXT DEFAULT 'member',
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Stan danych rodziny (JSON blob ze stanem aplikacji)
CREATE TABLE IF NOT EXISTS family_state (
  family_id           UUID PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
  data                JSONB NOT NULL DEFAULT '{}',
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Subskrypcje Web Push (jedno urządzenie = jeden wiersz)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID REFERENCES users(id) ON DELETE CASCADE,
  family_id           UUID REFERENCES families(id) ON DELETE CASCADE,
  endpoint            TEXT UNIQUE NOT NULL,
  p256dh              TEXT,
  auth                TEXT,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Połączenia Google Calendar (OAuth 2.0 per użytkownik)
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  user_id             UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  family_id           UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  google_email        TEXT,
  access_token        TEXT NOT NULL,
  refresh_token       TEXT,
  expiry_date         BIGINT,
  calendar_id         TEXT,
  sync_enabled        BOOLEAN NOT NULL DEFAULT true,
  status              TEXT NOT NULL DEFAULT 'active',
  last_synced_at      TIMESTAMPTZ,
  last_error          TEXT,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Mapowanie lokalnych wpisów (events/tasks) na wydarzenia Google Calendar
CREATE TABLE IF NOT EXISTS google_sync_map (
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_id            TEXT NOT NULL,
  item_type           TEXT NOT NULL,
  google_event_id     TEXT NOT NULL,
  payload_hash        TEXT NOT NULL,
  updated_at          TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, item_type, local_id)
);

-- Indeksy przyspieszające
CREATE INDEX IF NOT EXISTS idx_profiles_family ON profiles(family_id);
CREATE INDEX IF NOT EXISTS idx_profiles_user ON profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_push_family ON push_subscriptions(family_id);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_gcal_conn_family ON google_calendar_connections(family_id);
CREATE INDEX IF NOT EXISTS idx_gcal_map_user ON google_sync_map(user_id);

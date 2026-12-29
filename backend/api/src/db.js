import pg from 'pg';

const { Pool } = pg;

// Bezpieczna konfiguracja połączenia – odporna na znaki specjalne (@, #, !, $, %, &) w haśle
const poolConfig = {
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
};

if (process.env.DB_PASSWORD) {
  poolConfig.host = process.env.DB_HOST || 'db';
  poolConfig.port = parseInt(process.env.DB_PORT || '5432', 10);
  poolConfig.database = process.env.DB_NAME || 'planer';
  poolConfig.user = process.env.DB_USER || 'planer';
  poolConfig.password = String(process.env.DB_PASSWORD);
} else if (process.env.DATABASE_URL) {
  poolConfig.connectionString = process.env.DATABASE_URL;
}

export const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('[DB] Nieoczekiwany błąd połączenia:', err.message);
});

export const query = (text, params) => pool.query(text, params);

/**
 * Automatyczna inicjalizacja / migracja schematu bazy danych
 */
export async function initSchema() {
  try {
    await query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        is_verified BOOLEAN DEFAULT false,
        verification_token TEXT,
        verification_expires TIMESTAMPTZ,
        reset_token TEXT,
        reset_expires TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_expires TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS families (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        join_code TEXT UNIQUE NOT NULL,
        owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      ALTER TABLE families ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL;

      CREATE TABLE IF NOT EXISTS profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(id) ON DELETE CASCADE,
        family_id UUID REFERENCES families(id) ON DELETE CASCADE,
        person_id TEXT,
        display_name TEXT,
        role TEXT DEFAULT 'member',
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      ALTER TABLE profiles ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE;
      ALTER TABLE profiles ADD COLUMN IF NOT EXISTS display_name TEXT;
      ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'member';
      UPDATE profiles SET user_id = id WHERE user_id IS NULL;

      CREATE TABLE IF NOT EXISTS family_state (
        family_id UUID PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
        data JSONB NOT NULL DEFAULT '{}',
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(id) ON DELETE CASCADE,
        family_id UUID REFERENCES families(id) ON DELETE CASCADE,
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT,
        auth TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

      CREATE INDEX IF NOT EXISTS idx_profiles_family ON profiles(family_id);
      CREATE INDEX IF NOT EXISTS idx_profiles_user ON profiles(user_id);
      CREATE INDEX IF NOT EXISTS idx_push_family ON push_subscriptions(family_id);
      CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);

      CREATE TABLE IF NOT EXISTS sent_reminders (
        reminder_key TEXT PRIMARY KEY,
        sent_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sent_reminders_sent_at ON sent_reminders(sent_at);

      CREATE TABLE IF NOT EXISTS google_calendar_connections (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        google_email TEXT,
        access_token TEXT NOT NULL,
        refresh_token TEXT,
        expiry_date BIGINT,
        calendar_id TEXT,
        sync_enabled BOOLEAN NOT NULL DEFAULT true,
        status TEXT NOT NULL DEFAULT 'active',
        last_synced_at TIMESTAMPTZ,
        last_error TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_gcal_conn_family ON google_calendar_connections(family_id);

      CREATE TABLE IF NOT EXISTS google_sync_map (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        local_id TEXT NOT NULL,
        item_type TEXT NOT NULL,
        google_event_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (user_id, item_type, local_id)
      );
      CREATE INDEX IF NOT EXISTS idx_gcal_map_user ON google_sync_map(user_id);
    `);
    console.log('[DB] Schemat bazy danych zweryfikowany i gotowy.');
  } catch (err) {
    console.error('[DB] Błąd inicjalizacji schematu:', err.message);
  }
}

export default pool;

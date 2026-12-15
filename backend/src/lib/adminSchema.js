import { v4 as uuidv4 } from 'uuid'

async function tableColumns(db, tableName) {
  try {
    const rows = await db.prepare(`PRAGMA table_info(${tableName})`).all()
    return rows.map((r) => r.name)
  } catch {
    return []
  }
}

async function ensureCol(db, tableName, columnName, definition) {
  const cols = await tableColumns(db, tableName)
  if (!cols.includes(columnName)) {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`)
  }
}

export async function ensureAdminSchema(db) {
  if (!db) return

  // Structured immutable admin audit ledger
  await db.exec(`
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      admin_email TEXT,
      admin_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      before_json TEXT,
      after_json TEXT,
      ip_address TEXT,
      result TEXT DEFAULT 'success',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Subscription plans & ledger (never stores raw payment card numbers)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      price_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      billing_interval TEXT NOT NULL DEFAULT 'month',
      storage_quota_mb INTEGER NOT NULL DEFAULT 2048,
      features_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      billing_cycle TEXT DEFAULT 'month',
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME,
      cancelled_at DATETIME,
      notes TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (plan_id) REFERENCES subscription_plans(id)
    )
  `)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS billing_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subscription_id TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      tx_type TEXT NOT NULL DEFAULT 'charge',
      status TEXT NOT NULL DEFAULT 'paid',
      reference TEXT,
      recorded_by_admin_id TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `)

  // Platform notifications & announcements
  await db.exec(`
    CREATE TABLE IF NOT EXISTS platform_announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      target_segment TEXT NOT NULL DEFAULT 'all',
      is_active INTEGER NOT NULL DEFAULT 1,
      starts_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Persistent background audio processing job queue visibility
  await db.exec(`
    CREATE TABLE IF NOT EXISTS audio_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      track_id TEXT,
      job_type TEXT NOT NULL,
      target_label TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER,
      error_message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Support tickets table (also created lazily in settings.js)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Ensure incremental enterprise columns on existing tables
  await ensureCol(db, 'users', 'dj_verified', 'INTEGER DEFAULT 0')
  await ensureCol(db, 'users', 'subscription_tier', "TEXT DEFAULT 'free'")
  await ensureCol(db, 'users', 'trial_started_at', 'DATETIME')
  await ensureCol(db, 'users', 'trial_ends_at', 'DATETIME')
  await ensureCol(db, 'billing_transactions', 'provider', "TEXT DEFAULT 'paypal'")
  await ensureCol(db, 'billing_transactions', 'external_tx_id', 'TEXT')
  await db.exec(`
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT,
      payload_hash TEXT,
      processed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_ext_tx ON billing_transactions(external_tx_id) WHERE external_tx_id IS NOT NULL')
  await ensureCol(db, 'tracks', 'analyzed_at', 'DATETIME')
  await ensureCol(db, 'admin_users', 'two_factor_enabled', 'INTEGER DEFAULT 0')
  await ensureCol(db, 'dj_mixes', 'status', "TEXT DEFAULT 'published'")
  await ensureCol(db, 'dj_mixes', 'moderation_note', 'TEXT')
  await ensureCol(db, 'dj_mixes', 'plays', 'INTEGER DEFAULT 0')
  await ensureCol(db, 'dj_mixes', 'likes', 'INTEGER DEFAULT 0')
  await ensureCol(db, 'support_tickets', 'priority', "TEXT DEFAULT 'normal'")
  await ensureCol(db, 'support_tickets', 'assigned_admin_id', 'TEXT')
  await ensureCol(db, 'support_tickets', 'admin_notes', 'TEXT')
  await ensureCol(db, 'support_tickets', 'updated_at', 'DATETIME')

  // Performance indexes for paginated admin queries
  // Real website visits & desktop app downloads telemetry
  await db.exec(`
    CREATE TABLE IF NOT EXISTS site_visits (
      id TEXT PRIMARY KEY,
      visitor_hash TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '/',
      referrer TEXT,
      user_agent TEXT,
      platform TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS app_downloads (
      id TEXT PRIMARY KEY,
      visitor_hash TEXT NOT NULL,
      platform TEXT NOT NULL,
      filename TEXT NOT NULL,
      source_page TEXT,
      referrer TEXT,
      user_agent TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS desktop_handoff_codes (
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      expires_at DATETIME NOT NULL,
      used_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit_logs(action);
    CREATE INDEX IF NOT EXISTS idx_user_subs_user ON user_subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_subs_status ON user_subscriptions(status);
    CREATE INDEX IF NOT EXISTS idx_billing_tx_user ON billing_transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_audio_jobs_status ON audio_jobs(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_site_visits_created ON site_visits(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_site_visits_visitor ON site_visits(visitor_hash);
    CREATE INDEX IF NOT EXISTS idx_app_downloads_created ON app_downloads(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_app_downloads_platform ON app_downloads(platform);
  `)

  // Seed or sync official starter subscription plans ($7.90/mo and 10x = $79.00/yr)
  const officialPlans = [
    {
      code: 'free',
      name: 'Free Listener',
      price_cents: 0,
      billing_interval: 'month',
      storage_quota_mb: 1024,
      features: ['Library Playback & Cues', 'Waveform Prep & Playlists', 'Desktop Companion Sync'],
    },
    {
      code: 'pro_monthly',
      name: 'Pro DJ Monthly',
      price_cents: 790,
      billing_interval: 'month',
      storage_quota_mb: 25600,
      features: ['Full DJ Software & USB Export', 'Audio Format Converter', 'All DJ Library Tools', '14-Day Free Trial for New Users'],
    },
    {
      code: 'pro_yearly',
      name: 'Pro DJ Yearly',
      price_cents: 7900,
      billing_interval: 'year',
      storage_quota_mb: 102400,
      is_active: 1,
      features: ['Full DJ Software & USB Export', 'Audio Format Converter', 'All DJ Library Tools', '10 Months Price (2 Months Free)'],
    },
    {
      code: 'pro_lifetime',
      name: 'Pro DJ Lifetime',
      price_cents: 0,
      billing_interval: 'lifetime',
      storage_quota_mb: 102400,
      is_active: 0,
      features: ['Permanent Admin-Granted Pro Access', 'Full DJ Software & USB Export', 'Audio Format Converter', 'All DJ Library Tools'],
    },
  ]

  for (const plan of officialPlans) {
    const activeFlag = plan.is_active === 0 ? 0 : 1
    const existingPlan = await db.prepare('SELECT id FROM subscription_plans WHERE code = ?').get(plan.code)
    if (existingPlan) {
      await db
        .prepare(
          `UPDATE subscription_plans
           SET name = ?, price_cents = ?, billing_interval = ?, storage_quota_mb = ?, features_json = ?, is_active = ?
           WHERE code = ?`
        )
        .run(plan.name, plan.price_cents, plan.billing_interval, plan.storage_quota_mb, JSON.stringify(plan.features), activeFlag, plan.code)
    } else {
      await db
        .prepare(
          `INSERT OR IGNORE INTO subscription_plans (id, code, name, price_cents, currency, billing_interval, storage_quota_mb, features_json, is_active)
           VALUES (?, ?, ?, ?, 'USD', ?, ?, ?, ?)`
        )
        .run(
          uuidv4(),
          plan.code,
          plan.name,
          plan.price_cents,
          plan.billing_interval,
          plan.storage_quota_mb,
          JSON.stringify(plan.features),
          activeFlag
        )
    }
  }
  await db.prepare("UPDATE subscription_plans SET is_active = 0 WHERE code = 'studio_yearly'").run().catch(() => {})
}

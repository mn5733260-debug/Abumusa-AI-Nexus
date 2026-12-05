import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const SAFE_KEY = /^[A-Za-z0-9_]+$/;
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * Nexus document store.
 * Collections of JSON documents with a small query surface.
 * Backend is Postgres (jsonb) when DATABASE_URL is configured — durable across
 * redeploys — otherwise an atomic JSON file inside DATA_DIR.
 */
class FileBackend {
  constructor() {
    this.file = path.join(DATA_DIR, 'nexus.json');
    this.data = {};
    this.timer = null;
    this.kind = 'file';
  }

  async init() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(this.file)) {
      try {
        this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {};
      } catch {
        this.data = {};
      }
    }
  }

  col(name) {
    if (!this.data[name] || typeof this.data[name] !== 'object') this.data[name] = {};
    return this.data[name];
  }

  persist() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const tmp = `${this.file}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(this.data));
        fs.renameSync(tmp, this.file);
      } catch (err) {
        console.error('[nexus-db] persist failed', err.message);
      }
    }, 40);
    this.timer.unref?.();
  }

  async get(collection, docId) {
    return clone(this.col(collection)[docId]);
  }

  async put(collection, doc) {
    this.col(collection)[doc.id] = clone(doc);
    this.persist();
    return clone(doc);
  }

  async del(collection, docId) {
    const col = this.col(collection);
    const existed = Boolean(col[docId]);
    delete col[docId];
    this.persist();
    return existed;
  }

  async list(collection, { where, filter, sort, limit } = {}) {
    let rows = Object.values(this.col(collection)).map(clone);
    if (where) {
      rows = rows.filter((row) => Object.entries(where).every(([k, v]) => row[k] === v));
    }
    if (typeof filter === 'function') rows = rows.filter(filter);
    if (sort) {
      const { field, dir = 'asc' } = sort;
      rows.sort((a, b) => {
        const av = a[field] ?? '';
        const bv = b[field] ?? '';
        if (av === bv) return 0;
        const cmp = av > bv ? 1 : -1;
        return dir === 'desc' ? -cmp : cmp;
      });
    }
    if (limit) rows = rows.slice(0, limit);
    return rows;
  }

  async count(collection, filter) {
    const rows = Object.values(this.col(collection));
    if (!filter) return rows.length;
    return rows.filter(filter).length;
  }
}

class PgBackend {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.kind = 'postgres';
    this.pool = null;
  }

  async init() {
    const { default: pg } = await import('pg');
    let connectionString = this.connectionString;
    let ssl;
    if (process.env.SUPABASE_DB_CA_CERT) {
      connectionString = connectionString.replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, '');
      ssl = { ca: process.env.SUPABASE_DB_CA_CERT.replace(/\\n/g, '\n'), rejectUnauthorized: true };
    } else if (/localhost|127\.0\.0\.1/.test(connectionString)) {
      ssl = false;
    } else {
      ssl = { rejectUnauthorized: false };
    }
    this.pool = new pg.Pool({ connectionString, ssl, max: 5, connectionTimeoutMillis: 15000 });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS nexus_documents (
        collection text NOT NULL,
        id text NOT NULL,
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (collection, id)
      )`);
    await this.pool.query('CREATE INDEX IF NOT EXISTS nexus_documents_collection_idx ON nexus_documents (collection)');
    await this.pool.query("CREATE INDEX IF NOT EXISTS nexus_documents_user_idx ON nexus_documents (collection, (data->>'userId'))");
  }

  async get(collection, docId) {
    const { rows } = await this.pool.query(
      'SELECT data FROM nexus_documents WHERE collection = $1 AND id = $2',
      [collection, docId]
    );
    return rows[0]?.data;
  }

  async put(collection, doc) {
    if (!collection) throw new Error('store.put requires a collection name — check the COLLECTIONS keys in server/db.js');
    await this.pool.query(
      `INSERT INTO nexus_documents (collection, id, data, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [collection, doc.id, doc]
    );
    return doc;
  }

  async del(collection, docId) {
    const res = await this.pool.query(
      'DELETE FROM nexus_documents WHERE collection = $1 AND id = $2',
      [collection, docId]
    );
    return res.rowCount > 0;
  }

  async list(collection, { where, filter, sort, limit } = {}) {
    const params = [collection];
    let sql = 'SELECT data FROM nexus_documents WHERE collection = $1';
    if (where) {
      for (const [key, value] of Object.entries(where)) {
        if (!SAFE_KEY.test(key)) throw new Error('Invalid query key');
        params.push(String(value));
        sql += ` AND data->>'${key}' = $${params.length}`;
      }
    }
    if (sort) {
      if (!SAFE_KEY.test(sort.field)) throw new Error('Invalid sort key');
      sql += ` ORDER BY data->>'${sort.field}' ${sort.dir === 'desc' ? 'DESC' : 'ASC'}`;
    }
    const { rows } = await this.pool.query(sql, params);
    let out = rows.map((r) => r.data);
    if (typeof filter === 'function') out = out.filter(filter);
    if (limit) out = out.slice(0, limit);
    return out;
  }

  async count(collection, filter) {
    const rows = await this.list(collection);
    return typeof filter === 'function' ? rows.filter(filter).length : rows.length;
  }
}

let backend = null;

export async function initStore() {
  const url = process.env.DATABASE_URL || '';
  if (url) {
    try {
      const pg = new PgBackend(url);
      await pg.init();
      backend = pg;
      console.log('[nexus-db] connected to Postgres');
    } catch (err) {
      console.error('[nexus-db] Postgres unavailable, falling back to file store:', err.message);
    }
  }
  if (!backend) {
    const file = new FileBackend();
    await file.init();
    backend = file;
    console.log('[nexus-db] using file store at', DATA_DIR);
  }
  return backend;
}

const ensure = () => {
  if (!backend) throw new Error('Store not initialised');
  return backend;
};

export const store = {
  get backendKind() { return backend?.kind || 'none'; },
  get: (col, docId) => ensure().get(col, docId),
  put: (col, doc) => ensure().put(col, doc),
  del: (col, docId) => ensure().del(col, docId),
  list: (col, query) => ensure().list(col, query),
  count: (col, filter) => ensure().count(col, filter)
};

export const COLLECTIONS = {
  users: 'users',
  sessions: 'sessions',
  resets: 'password_resets',
  conversations: 'conversations',
  messages: 'messages',
  memories: 'memories',
  settings: 'user_settings',
  images: 'image_jobs',
  videos: 'video_jobs',
  payments: 'payments',
  agents: 'agent_tasks',
  codeRuns: 'code_runs',
  errors: 'error_log',
  appSettings: 'app_settings'
};

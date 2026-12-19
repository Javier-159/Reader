import { generate, failure } from './model.mjs';

const utf8 = new TextEncoder();
const ALLOWED = new Set(['ask', 'draw', 'expand', 'polish', 'quiz', 'hint']);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const BODY_LIMIT = 82_000;

// The browser cannot choose a model, an upstream URL, tools, or extra context.
function validTask(task) {
  return task && typeof task === 'object' && !Array.isArray(task) &&
    Object.keys(task).length === 4 &&
    typeof task.id === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(task.id) &&
    ALLOWED.has(task.action) &&
    typeof task.selection === 'string' && task.selection.length <= 12_000 && task.selection.trim() &&
    typeof task.instruction === 'string' && task.instruction.length <= 1_500;
}

// Also bound chunked bodies without trusting Content-Length.
async function parse(request) {
  if (Number(request.headers.get('Content-Length')) > BODY_LIMIT) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let bytes = 0, json = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > BODY_LIMIT) {
        reader.cancel().catch(() => {});
        return null;
      }
      json += decoder.decode(part.value, { stream: true });
    }
    const task = JSON.parse(json + decoder.decode());
    return validTask(task) ? task : null;
  } catch { return null; }
}

function authorized(request, token) {
  const actual = utf8.encode(request.headers.get('Authorization') || '');
  const expected = utf8.encode('Bearer ' + token);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

export async function handle(request, env) {
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);
  const headers = {
    'Vary': 'Origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'application/json; charset=utf-8'
  };
  function deny(...params) {
    const { status, body } = failure(...params);
    return Response.json(body, { status, headers });
  }
  if (!origin || !origin.startsWith('https://') || origin !== env.READER_ORIGIN || origin === 'https://your-account.example.invalid')
    return deny(403, 'origin', '当前网站没有访问权限。', false);
  headers['Access-Control-Allow-Origin'] = origin;
  if (url.pathname !== '/v1/tasks' || url.search)
    return deny(404, 'path', '请检查服务地址。', false);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: {
      ...headers, 'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600'
    }});
  }
  if (request.method !== 'POST') return deny(405, 'method', '仅支持 POST。', false);
  if (!env.OPENAI_API_KEY || !env.TEXT_MODEL || !env.IMAGE_MODEL ||
      !/^(?!sk-)[A-Za-z0-9_-]{32,128}$/i.test(env.READER_TOKEN || '') ||
      env.READER_TOKEN === env.OPENAI_API_KEY)
    return deny(503, 'configuration', '后台尚未完成配置。');
  if (!authorized(request, env.READER_TOKEN))
    return deny(401, 'auth', '请检查 Reader 专用访问口令。');
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return deny(415, 'json', '请求必须是 JSON。', false);
  const task = await parse(request);
  if (!task) return deny(400, 'input', '请检查任务格式。选区限 12000 字符，补充指令限 1500 字符。', false);
  try {
    // One personal Durable Object serializes rate decisions across all browser tabs and locations.
    const response = await env.TASKS.getByName('reader-v1').fetch('https://internal/task', {
      method: 'POST', body: JSON.stringify(task)
    });
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return deny(503, 'storage', '后台未能确认处理结果，请保留原任务，稍后再试。');
  }
}

async function fingerprint({ id, action, selection, instruction }) {
  const json = JSON.stringify([id, action, selection, instruction]);
  const digest = await crypto.subtle.digest('SHA-256', utf8.encode(json));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Encrypt short-lived results using a key derived from the independent Reader secret.
// Rotation invalidates outstanding cache entries without invalidating the duplicate guard.
async function cacheKey(secret, id) {
  const master = await crypto.subtle.importKey('raw', utf8.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: utf8.encode(id), info: utf8.encode('reader-cache-v1')
  }, master, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const busy = () => failure(409, 'busy', '同一任务尚未返回，请稍后用原任务重试。');
const expired = () => failure(410, 'expired', '任务已经处理过，但临时结果已过期或口令已更新。为避免重复计费，未再次提交。', false);

export class Queue {
  constructor(storage, env, send = fetch, clock = Date.now) {
    this.storage = storage;
    this.env = env;
    this.send = send;
    this.now = clock;
    this.sql = storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, hash TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS job_time ON jobs(state,at)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS replies(id TEXT, part INTEGER, data BLOB, expires INTEGER, PRIMARY KEY(id,part))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON replies(expires)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS calls(at INTEGER NOT NULL, drawing INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS call_time ON calls(at)');
  }

  async cleanup() {
    const now = this.now();
    this.sql.exec('DELETE FROM replies WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM calls WHERE at <= ?', now - DAY);
    this.sql.exec('DELETE FROM jobs WHERE at <= ?', now - 30 * DAY);
    const next = this.sql.exec('SELECT MIN(expires) AS at FROM replies').one().at;
    const remaining = this.sql.exec('SELECT 1 FROM jobs LIMIT 1').toArray().length;
    if (remaining) await this.storage.setAlarm(next || now + DAY);
  }

  // No upstream request starts before this transaction has claimed its task ID.
  reserve({ id, action }, hash, now) {
    const previous = this.sql.exec('SELECT * FROM jobs WHERE id = ?', id).toArray()[0];
    if (previous) {
      if (previous.hash !== hash) return failure(409, 'conflict', '同一任务编号不能更改选区或指令。', false);
      if (previous.state === 'done') return 'cached';
      if (previous.state === 'busy' && now - previous.at < 4 * MIN) return busy();
      if (previous.state === 'retry' && now - previous.at < 3000)
        return failure(429, 'cooldown', '请在上次失败 3 秒后重试。');
    }
    const { recent, images, total } = this.sql.exec(
      'SELECT SUM(at > ?) AS recent, SUM(drawing) AS images, COUNT(*) AS total FROM calls WHERE at > ?',
      now - MIN, now - DAY
    ).one();
    const active = this.sql.exec("SELECT COUNT(*) AS n FROM jobs WHERE state='busy' AND at > ?", now - 4 * MIN).one().n;
    if (active >= 3 || recent >= 10 || total >= 120 || (action === 'draw' && images >= 12))
      return failure(429, 'limit', '已达到个人后台限额。最多并发 3 项，每分钟 10 项，24 小时内共 120 项，其中图片至多 12 项。');
    this.sql.exec('INSERT INTO calls VALUES (?,?)', now, Number(action === 'draw'));
    this.sql.exec("INSERT OR REPLACE INTO jobs VALUES (?,?,'busy',?)", id, hash, now);
    return 'new';
  }

  async replay(id, hash) {
    const parts = this.sql.exec('SELECT data FROM replies WHERE id=? AND expires>? ORDER BY part', id, this.now()).toArray();
    if (parts.length < 2) return expired();
    try {
      const key = await cacheKey(this.env.READER_TOKEN, id);
      const iv = parts.shift().data;
      const data = await new Blob(parts.map(p => p.data)).arrayBuffer();
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(hash) }, key, data);
      return { status: 200, body: JSON.parse(new TextDecoder().decode(plain)) };
    } catch { return expired(); }
  }

  async save(id, hash, body, started) {
    const key = await cacheKey(this.env.READER_TOKEN, id);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(hash) },
      key, utf8.encode(JSON.stringify(body)));
    const now = this.now();
    this.storage.transactionSync(() => {
      const update = this.sql.exec("UPDATE jobs SET state='done', at=? WHERE id=? AND at=? AND state='busy'", now, id, started);
      if (!update.rowsWritten) return;
      const put = (part, chunk) => this.sql.exec('INSERT INTO replies VALUES (?,?,?,?)', id, part, chunk, now + HOUR);
      put(0, iv.buffer);
      const size = 512 * 1024;
      for (let offset = 0; offset < data.byteLength; offset += size)
        put(1 + offset / size, data.slice(offset, offset + size));
    });
  }

  async run(task) {
    const hash = await fingerprint(task);
    const now = this.now();
    const decision = this.storage.transactionSync(() => this.reserve(task, hash, now));
    if (decision === 'cached') return this.replay(task.id, hash);
    if (decision !== 'new') return decision;
    const next = await this.storage.getAlarm();
    if (!next || next > now + HOUR) await this.storage.setAlarm(now + HOUR);
    const result = await generate(task, this.env, this.send);
    if (result.status === 200) {
      try {
        await this.save(task.id, hash, result.body, now);
      } catch {
        // A valid result must not turn into a repeated provider charge if caching fails.
        this.sql.exec("UPDATE jobs SET state='done', at=? WHERE id=? AND at=? AND state='busy'", this.now(), task.id, now);
      }
    } else {
      this.sql.exec("UPDATE jobs SET state='retry', at=? WHERE id=? AND at=? AND state='busy'", this.now(), task.id, now);
    }
    return result;
  }
}

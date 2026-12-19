// Node 24 test harness. It exercises the Worker entry point, real in-memory SQLite,
// and Web Crypto. Cloudflare bindings and provider responses are local fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeFor, modelRequest } from './model.mjs';
import { worker, ReaderTasks, storage } from './fixtures.mjs';
const sample = () => ({
  id: crypto.randomUUID(), action: 'ask',
  selection: '取 $x>0$。\n\n考察 $$f(x)=x^2$$ 的变化。', instruction: '这一步为什么成立？'
});
const reply = () => Response.json({
  status: 'completed',
  output: [
    { type: 'reasoning', content: [{ type: 'output_text', text: 'never show this' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '先固定自变量。' }] }
  ]
});
function fixture(provider = reply) {
  const env = {
    READER_TOKEN: crypto.randomUUID(), OPENAI_API_KEY: crypto.randomUUID(),
    TEXT_MODEL: 'fixture-text', IMAGE_MODEL: 'fixture-image', READER_ORIGIN: 'https://test-reader.example'
  };
  const db = storage(), sent = [];
  let now = Date.now(), obj;
  const restart = () => {
    obj = new ReaderTasks({ storage: db }, env);
    obj.queue.now = () => now;
    obj.queue.send = async (url, options) => {
      sent.push({ url, ...options, body: JSON.parse(options.body) });
      return provider(sent.length);
    };
  };
  restart();
  env.TASKS = { getByName(name) {
    assert.equal(name, 'reader-v1');
    return { fetch: (url, init) => obj.fetch(new Request(url, init)) };
  }};
  async function call(task = sample(), extra = {}) {
    const method = extra.method || 'POST';
    const request = new Request('https://mock.invalid' + (extra.path || '/v1/tasks'), {
      method, body: method === 'POST' ? extra.raw || JSON.stringify(task) : undefined,
      headers: {
        Origin: env.READER_ORIGIN, Authorization: 'Bearer ' + env.READER_TOKEN,
        'Content-Type': 'application/json', ...extra.headers
      }
    });
    const response = await worker.fetch(request, env);
    return { status: response.status, body: response.status === 204 ? null : await response.json(), headers: response.headers };
  }
  return { call, db, sent, env, restart, advance: ms => { now += ms; }, clean: () => obj.alarm() };
}

test('CORS, auth, HTTP method, path, and default deny', async () => {
  const f = fixture();
  for (const Origin of ['null', '', 'https://test-reader.example.evil.invalid', 'http://test-reader.example']) {
    const r = await f.call(undefined, { headers: { Origin } });
    assert.equal(r.status, 403);
    assert.equal(r.headers.has('Access-Control-Allow-Origin'), false);
  }
  const preflight = await f.call(undefined, { method: 'OPTIONS', headers: { Authorization: '' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), f.env.READER_ORIGIN);
  assert.equal((await f.call(undefined, { method: 'GET' })).status, 405);
  assert.equal((await f.call(undefined, { path: '/v1/tasks?a=b' })).status, 404);
  assert.equal((await f.call(undefined, { headers: { Authorization: 'Bearer ' + crypto.randomUUID() } })).status, 401);
  assert.equal((await f.call(undefined, { headers: { 'Content-Type': 'application/xml' } })).status, 415);
  f.env.READER_TOKEN = 'short';
  assert.equal((await f.call()).status, 503);
  f.env.READER_TOKEN = f.env.OPENAI_API_KEY;
  assert.equal((await f.call()).status, 503);
  assert.equal(f.sent.length, 0);
});

test('reject extra fields, invalid action and overlong requests before upstream', async () => {
  const f = fixture();
  for (const extra of [
    { title: 'test' }, { id: 'short' }, { action: 'wrong' }, { action: 'toString' },
    { selection: ' ' }, { selection: 'x'.repeat(12001) }, { instruction: 'x'.repeat(1501) }
  ]) assert.equal((await f.call({ ...sample(), ...extra })).status, 400);
  for (const raw of ['{', 'null', JSON.stringify(sample()) + ' '.repeat(83_000)])
    assert.equal((await f.call(undefined, { raw })).status, 400);
  assert.equal(f.sent.length, 0);
});

test('explicit full request only, definition and check prompts, quiz and polish', () => {
  for (const instruction of ['完整推导', '展开逻辑', '给出完整答案', '请给出完整的证明', '完整推导一下，推导过程不要跳步'])
    assert.equal(modeFor({ ...sample(), instruction }), 'expand');
  for (const instruction of ['物理含义？', '这一步为什么成立', '不用完整推导', '只给思路', '“完整答案”是什么意思？'])
    assert.equal(modeFor({ ...sample(), instruction, selection: '完整推导' }), 'ask');
  const expected = { ask: '最早有问题', expand: '完整推导和答案', quiz: '只问一道', hint: '一条引导', polish: '只交付' };
  for (const [action, phrase] of Object.entries(expected)) {
    const { body } = modelRequest({ ...sample(), action }, {});
    assert.ok(body.instructions.includes(phrase));
    if (action === 'ask') assert.match(body.instructions, /定义、含义/);
  }
});

test('send only selection and instruction, parse assistant text, cache encrypted result across restarts', async () => {
  const f = fixture(), task = sample();
  const first = await f.call(task);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.deepEqual(first.body, { text: '先固定自变量。' });
  const post = f.sent[0];
  assert.equal(post.url, 'https://api.openai.com/v1/responses');
  assert.equal(post.body.store, false);
  assert.equal(post.headers.Authorization, 'Bearer ' + f.env.OPENAI_API_KEY);
  assert.deepEqual(JSON.parse(post.body.input), { selection: task.selection, instruction: task.instruction });
  assert.ok(!JSON.stringify(post.body).includes(task.id));
  assert.ok(!JSON.stringify(post.body).includes(f.env.READER_TOKEN));
  const rows = f.db.sql.exec('SELECT data FROM replies').toArray();
  assert.equal(rows.length, 2);
  for (const { data } of rows) assert.ok(!Buffer.from(data).includes(first.body.text));
  f.restart();
  assert.deepEqual((await f.call(task)).body, first.body);
  assert.equal((await f.call({ ...task, selection: 'different' })).status, 409);
  assert.equal(f.sent.length, 1);
  f.advance(3_601_000);
  assert.equal((await f.call(task)).status, 410);
  await f.clean();
  assert.equal(f.db.sql.exec('SELECT * FROM replies').toArray().length, 0);
  assert.equal(f.sent.length, 1);
  f.advance(31 * 86_400_000);
  await f.clean();
  assert.equal(f.db.sql.exec('SELECT * FROM jobs').toArray().length, 0);
});

test('large PNG transport and cache chunks, no URL forwarding', async () => {
  const png = 'iVBORw0KGgo' + 'A'.repeat(1_100_001);
  const f = fixture(() => Response.json({ data: [{ b64_json: png }] }));
  const task = { ...sample(), action: 'draw' };
  const r = await f.call(task);
  assert.equal(r.status, 200);
  assert.ok(r.body.image === 'data:image/png;base64,' + png);
  assert.equal(f.sent[0].url, 'https://api.openai.com/v1/images/generations');
  assert.equal(f.sent[0].body.output_format, 'png');
  assert.equal(f.sent[0].body.n, 1);
  assert.match(f.sent[0].body.prompt, /白底/);
  assert.equal(f.db.sql.exec('SELECT * FROM replies').toArray().length, 4);
  assert.ok((await f.call(task)).body.image === r.body.image);
  f.env.READER_TOKEN = crypto.randomUUID();
  assert.equal((await f.call(task)).status, 410);
  assert.equal(f.sent.length, 1);
  const invalid = fixture(() => Response.json({ data: [{ url: 'https://example.invalid' }] }));
  assert.equal((await invalid.call(task)).status, 502);
});

test('overlap does not cause duplicate calls and unrelated requests can proceed', async () => {
  const gate = Promise.withResolvers(), begun = Promise.withResolvers();
  const f = fixture(async n => {
    if (n === 1) { begun.resolve(); await gate.promise; }
    return reply();
  });
  const task = sample(), first = f.call(task);
  await begun.promise;
  assert.equal((await f.call(task)).body.code, 'busy');
  assert.equal((await f.call()).status, 200);
  gate.resolve();
  assert.equal((await first).status, 200);
  assert.equal((await f.call(task)).status, 200);
  assert.equal(f.sent.length, 2);
});

test('explicit retry after failed response, no provider message leaks or automatic retries', async () => {
  const task = sample();
  const f = fixture(n => n === 1 ? new Response('sensitive provider reply', { status: 500 }) : reply());
  const error = await f.call(task);
  assert.equal(error.status, 502);
  assert.ok(!JSON.stringify(error.body).includes('sensitive'));
  assert.equal((await f.call(task)).body.code, 'cooldown');
  assert.equal(f.sent.length, 1);
  f.advance(3001);
  assert.equal((await f.call(task)).status, 200);
  assert.equal((await f.call(task)).status, 200);
  assert.equal(f.sent.length, 2);
  const offline = fixture(() => { throw Error('offline'); });
  assert.equal((await offline.call()).body.code, 'uncertain');
  assert.equal(offline.sent.length, 1);
  const partial = fixture(() => Response.json({ status: 'incomplete', output: [] }));
  assert.equal((await partial.call()).body.code, 'incomplete');
});

test('rolling per-minute and drawing caps persist across restarts', async () => {
  const f = fixture(() => Response.json({ data: [{ b64_json: 'iVBORw0KGgo=' }] }));
  const draw = () => f.call({ ...sample(), action: 'draw' });
  for (let i = 0; i < 10; i++) assert.equal((await draw()).status, 200);
  f.restart();
  assert.equal((await draw()).status, 429);
  f.advance(60_001);
  for (let i = 0; i < 2; i++) assert.equal((await draw()).status, 200);
  assert.equal((await draw()).status, 429);
  assert.equal(f.sent.length, 12);
  f.advance(86_400_001);
  assert.equal((await draw()).status, 200);
});

test('limit concurrent provider work and recover capacity after completion', async () => {
  const ready = Promise.withResolvers(), gate = Promise.withResolvers();
  const f = fixture(async n => {
    if (n === 3) ready.resolve();
    await gate.promise;
    return reply();
  });
  const started = [f.call(), f.call(), f.call()];
  await ready.promise;
  assert.equal((await f.call()).body.code, 'limit');
  assert.equal(f.sent.length, 3);
  gate.resolve();
  for (const result of await Promise.all(started)) assert.equal(result.status, 200);
  assert.equal((await f.call()).status, 200);
});

test('rolling 24-hour allowance excludes successful replays', async () => {
  const f = fixture();
  const task = sample();
  for (let i = 0; i < 120; i++) {
    const current = i === 119 ? task : sample();
    assert.equal((await f.call(current)).status, 200);
    f.advance(7000);
  }
  assert.equal((await f.call()).body.code, 'limit');
  assert.equal((await f.call(task)).status, 200);
  assert.equal(f.sent.length, 120);
  f.advance(86_400_001);
  assert.equal((await f.call()).status, 200);
});

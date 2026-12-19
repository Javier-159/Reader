// Integration fixture only. Loopback HTTP -> real Worker + SQLite -> deterministic fake provider.
// No deploy target, API key, outbound network request, request logs, or persistent storage.
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import { setTimeout as wait } from 'node:timers/promises';
import { worker, ReaderTasks, storage } from '../backend/fixtures.mjs';
import { modelRequest } from '../backend/model.mjs';

const port = Number(process.argv[2] || '0');
const token = process.env.READER_TEST_TOKEN;
if (!Number.isInteger(port) || port < 0 || port > 65535 ||
    !/^(?!sk-)[A-Za-z0-9_-]{32,128}$/i.test(token || '')) {
  throw Error('Provide a valid port and set READER_TEST_TOKEN to a 32–128 character random test password.');
}
globalThis.fetch = async () => { throw Error('Network access disabled for integration fixture.'); };

const env = {
  READER_ORIGIN: 'https://reader.example.invalid',
  READER_TOKEN: token, OPENAI_API_KEY: crypto.randomUUID(),
  TEXT_MODEL: 'mock-text', IMAGE_MODEL: 'mock-image'
};
const texts = {
  ask: '关键思路：先把差商写成因式分解。\n下一步：约去公共因子后，自己取极限。\n前置知识：平方差公式用于分解分子，极限的定义用于最后一步。',
  expand: "完整推导\n1. 取 $h\\ne0$，写出差商。\n2. 由 $((x+h)^2-x^2)/h=2x+h$ 消去 $h$。\n3. 令 $h\\to0$，得到 $f'(x)=2x$。",
  polish: '令 $f(x)=x^2$，考察它在 $x$ 处的导数。',
  quiz: '为什么约去 $h$ 时需要 $h\\ne0$？',
  hint: '想一想，取极限和直接代入零有什么区别？'
};
const prompts = new Map(Object.keys(texts).map(action => [
  modelRequest({ action, selection: 'f', instruction: '' }, env).body.instructions, texts[action]
]));

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4), check = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

// A reproducible quadratic plot lets the browser verify PNG decoding and backup round-trips.
function chart() {
  const w = 512, h = 320, stride = 1 + w * 3;
  const raster = Buffer.alloc(stride * h, 255);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  for (let y = 0; y < h; y++) {
    raster[stride * y] = 0;
    for (let x = 0; x < w; x++) {
      const center = x - 256;
      const curve = 273 - (center / 13) ** 2;
      const width = 2.5 * Math.hypot(1, center / 84.5);
      const offset = y * stride + 1 + x * 3;
      if (x < 22 || x > w - 22 || y < 20 || y > h - 20) continue;
      if (Math.abs(y - curve) < width) raster.set([27, 106, 155], offset);
      else if (Math.abs(center) <= 1 || Math.abs(y - 273) <= 1) raster.set([66, 79, 89], offset);
      else if (center % 52 === 0 || (273 - y) % 48 === 0) raster.set([220, 231, 234], offset);
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head),
    chunk('IDAT', deflateSync(raster)), chunk('IEND', Buffer.alloc(0))
  ]).toString('base64');
}
const png = chart();
const failed = new Set();
const obj = new ReaderTasks({ storage: storage() }, env);
obj.queue.send = async (url, options) => {
  await wait(2000);
  const payload = JSON.parse(options.body);
  const input = payload.input || payload.prompt.split('\n').at(-1);
  if (JSON.parse(input).instruction === '模拟失败' && !failed.has(input)) {
    failed.add(input);
    return new Response(null, { status: 500 });
  }
  if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: png }] });
  if (!url.endsWith('/responses') || !prompts.has(payload.instructions)) return new Response(null, { status: 400 });
  return Response.json({
    status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: prompts.get(payload.instructions) }] }]
  });
};
env.TASKS = { getByName() { return { fetch: (url, init) => obj.fetch(new Request(url, init)) }; } };

const server = createServer(async (incoming, outgoing) => {
  try {
    const pieces = [];
    let size = 0;
    for await (const piece of incoming) {
      size += piece.length;
      if (size > 100_000) { outgoing.writeHead(413); outgoing.end(); return; }
      pieces.push(piece);
    }
    const request = new Request('http://127.0.0.1' + incoming.url, {
      method: incoming.method, body: size ? Buffer.concat(pieces) : undefined, headers: incoming.headers
    });
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500); outgoing.end();
  }
});
server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));

// Run with node --test tests/sw-speed.test.mjs. In-memory caches, no network.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import vm from 'node:vm';
const source=readFileSync(new URL('../docs/reader-sw.js',import.meta.url),'utf8');
const scope='https://example.invalid/Reader/';
const prefix='reader-web-'+scope+'@';
const absolute=s=>new URL(s,scope).href;
const id=r=>typeof r==='string'?r:r.url;
const hash=text=>createHash('sha256').update(text).digest('hex');
class MemoryCache{
 data=new Map();
 async put(request,response){this.data.set(id(request),await response.text());}
 async match(request){const v=this.data.get(id(request));if(v!==undefined)return new Response(v);}
 async keys(){return [...this.data.keys()].map(url=>({url}));}
 async delete(request){return this.data.delete(id(request));}
}
function environment(){
 const stores=new Map(),http=new Map(),server=new Map(),downloads=[];
 const caches={
  async open(key){if(!stores.has(key))stores.set(key,new MemoryCache());return stores.get(key);},
  async match(k,{cacheName}){return stores.get(cacheName)?.match(k);},
  async keys(){return [...stores.keys()];},
  async delete(k){return stores.delete(k);}
 };
 async function fetch(url,opts){
  if(!opts)throw Error('unexpected network fallback for '+id(url));
  assert.equal(opts.mode,'same-origin');assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
  if(opts.cache==='only-if-cached'){
   if(!http.has(url))throw new TypeError('cache miss');
   return new Response(http.get(url));
  }
  assert.equal(opts.priority,'low');downloads.push(url);
  return server.has(url)?new Response(server.get(url)):new Response('missing',{status:404});
 }
 function worker(files){
  const manifest=Object.fromEntries(Object.entries(files).map(([name,body])=>[name,hash(body)]));
  for(const [name,body] of Object.entries(files))server.set(absolute(name),body);
  const handlers={};let claims=0;
  const self={registration:{scope},clients:{claim(){claims++;}},addEventListener(name,cb){handlers[name]=cb;}};
  vm.runInNewContext(source.replace(/^const hash=.*?;$/m,'const hash='+JSON.stringify(manifest)+';'),{self,caches,URL,fetch,crypto:webcrypto});
  function emit(event){let task;handlers[event]({waitUntil(p){task=p;}});assert.ok(task);return task;}
  async function read(path,method='GET'){
   let response;handlers.fetch({request:{url:absolute(path),method},respondWith(p){response=p;}});
   if(response)return (await response).text();
  }
  return {install:()=>emit('install'),activate:()=>emit('activate'),read,claims:()=>claims};
 }
 return {worker,caches,downloads,server,http};
}
const first={'index.html':'old HTML','fonts.bin':'font data','tasks.js':'code','tasks.css':'style','mathlive.js':'math','export.b64':'export'};
test('cold install uses the verified navigation and parser cache, rejects stale HTTP bytes',async()=>{
 const {worker,http,downloads,server}=environment();
 http.set(scope,first['index.html']);http.set(absolute('tasks.js'),first['tasks.js']);http.set(absolute('tasks.css'),'outdated');
 const a=worker(first);
 await a.install();assert.equal(a.claims(),0);
 assert.deepEqual(downloads.map(url=>url.slice(scope.length)).sort(),['export.b64','fonts.bin','mathlive.js','tasks.css']);
 await a.activate();assert.equal(a.claims(),1);
 server.clear();http.clear();
 for(const [file,body] of Object.entries(first))assert.equal(await a.read(file),body);
 assert.equal(await a.read('?open=123'),first['index.html']);
 assert.equal(await a.read('notes.readerdata'),undefined);
 assert.equal(await a.read('tasks.js','POST'),undefined);
 assert.equal(await a.read('../Elsewhere/tasks.js'),undefined);
});
test('v1 migration, verified updates, failure isolation, waiting tabs and scoped cleanup',async()=>{
 const {worker,caches,downloads,server}=environment();
 const previous=prefix+'old-worker',old=await caches.open(previous);
 const unrelated=await caches.open('reader-web-https://example.invalid/Other/@assets-v2');
 await unrelated.put('x',new Response('keep'));
 for(const [path,body]of Object.entries(first))await old.put(absolute(path),new Response(body));
 await old.put(absolute('fonts.bin'),new Response('wrong asset'));
 const a=worker(first);
 await a.install();assert.deepEqual(downloads,[absolute('fonts.bin')]);
 assert.ok((await caches.keys()).includes(previous));
 await a.activate();assert.ok(!(await caches.keys()).includes(previous));
 const active=(await caches.keys()).find(k=>k.startsWith(prefix));
 const current=await caches.open(active);
 const changed={...first,'index.html':'new HTML','tasks.js':'updated JS'};
 delete changed['mathlive.js'];
 const bad=worker(changed);server.set(absolute('index.html'),'unreleased HTML');
 await assert.rejects(bad.install(),/mismatched/);assert.equal(bad.claims(),0);
 assert.equal(await a.read(''),first['index.html']);assert.equal(await a.read('tasks.js'),first['tasks.js']);
 downloads.length=0;
 const b=worker(changed);await b.install();
 assert.deepEqual(downloads,[absolute('index.html')]); // staged verified JS survives the rejected update
 assert.equal(b.claims(),0);assert.equal(await a.read(''),first['index.html']);assert.equal(await a.read('mathlive.js'),'math');
 await b.activate();server.clear();
 assert.equal(await b.read(''),'new HTML');assert.equal(await b.read('tasks.js'),'updated JS');
 assert.equal((await current.keys()).length,Object.keys(changed).length);
 assert.equal(await (await unrelated.match('x')).text(),'keep');
 downloads.length=0;
 const c=worker({...changed,'tasks.js':'one small update'});await c.install();
 assert.deepEqual(downloads,[absolute('tasks.js')]);assert.equal(await b.read('tasks.js'),'updated JS');
 await c.activate();assert.equal(await c.read('tasks.js'),'one small update');
});
test('unchanged manifest revalidates bytes and repairs damaged assets without a full redownload',async()=>{
 const {worker,caches,downloads}=environment();
 const a=worker(first);await a.install();await a.activate();
 const active=(await caches.keys()).find(k=>k.startsWith(prefix)),cache=await caches.open(active);
 const entry=(await cache.keys()).find(req=>req.url.startsWith(absolute('tasks.js')));
 await cache.put(entry,new Response('damaged'));
 downloads.length=0;
 const b=worker(first);await b.install();assert.deepEqual(downloads,[absolute('tasks.js')]);
 await b.activate();assert.equal(await b.read('tasks.js'),'code');
});

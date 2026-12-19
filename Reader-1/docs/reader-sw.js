'use strict';
const hash={"index.html": "b5cd5546838cd27278bedd671afc04ff92562854a76c99c98f7c1966a343394e", "reader.html": "138e03bad1b1d3c1e7e5c026e19ffc70aa711d9d71b4c838cf3ba09a6069a41d", "fonts.bin": "266a122f570bfe60185a552d65daf63004e51949a4ed168250a9167a829ec007", "export.b64": "a9791aef37f656f14bf8aba660942cd89fa2eb5663a57e0f00cb625ed3668e82", "mathjax.js": "f17616edec9d1d25959d38725f576e4f6f090326a634e07d3dbad70307a194ff", "mathlive.js": "7ea4872109984b0d2761022265b9bb5211d9bf8240473134b5ff0bc804f21d26", "assistant.js": "5628b0dd3c2574e445c199810a2b7941f9b9448256349b83c9f486b8bc46ba4f", "tasks.css": "c8ae39a8d65c291f6c74d752056dc9495990f418351e1827a96060c2d7ddcb84", "inbox.css": "aca4036f9595ec0ee5667c1bbee016e7e184226ed5543321f8dd8757eae6c83f", "anchors.js": "6884aaa3819031c9d9d2dff2509c1e90c8a6f70cfe3110130b2065d5a3d3e2f9", "queue.js": "f4ffc8bee7d4c39402c418bbc08390cc9390b5bdebd3e758d6c0426a8577557b", "tasks.js": "818307fa150a6c941403c1a3998df513979b5d6a0c6497774afec9fee7eb37a0", "backup.js": "a15a8e1fb12f763b5b87ad834a7a606b7c18531d2b5c32fdd08ce153527a903d"};
const base=self.registration.scope,prefix='reader-web-'+base+'@',key=prefix+Object.values(hash).map(h=>h.slice(0,10)).join('-');
const asset=u=>new URL(u,base).href;
const files=new Set(Object.keys(hash));
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(key);
 for(const path of files){
  const res=await fetch(asset(path),{cache:'no-store',credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error('Missing asset');
  const digest=await crypto.subtle.digest('SHA-256',await res.clone().arrayBuffer());
  if(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')!==hash[path])throw Error('Asset mismatch');
  await c.put(asset(path),res);
 }
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==key)await caches.delete(k);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||!u.href.startsWith(base))return;
 const path=u.href.slice(base.length).split('?')[0]||'index.html';
 if(!files.has(path))return;
 e.respondWith(caches.open(key).then(async c=>(await c.match(asset(path)))||fetch(e.request)));
});

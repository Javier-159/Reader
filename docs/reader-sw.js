'use strict';
const hash={"index.html": "65978b239dd16a5c110595554b6039690a542aa424685ad48cd810d15e0006e4", "reader.html": "138e03bad1b1d3c1e7e5c026e19ffc70aa711d9d71b4c838cf3ba09a6069a41d", "fonts.bin": "266a122f570bfe60185a552d65daf63004e51949a4ed168250a9167a829ec007", "export.b64": "a9791aef37f656f14bf8aba660942cd89fa2eb5663a57e0f00cb625ed3668e82", "mathjax.js": "f17616edec9d1d25959d38725f576e4f6f090326a634e07d3dbad70307a194ff", "mathlive.js": "7ea4872109984b0d2761022265b9bb5211d9bf8240473134b5ff0bc804f21d26", "assistant.js": "5628b0dd3c2574e445c199810a2b7941f9b9448256349b83c9f486b8bc46ba4f", "tasks.css": "c8ae39a8d65c291f6c74d752056dc9495990f418351e1827a96060c2d7ddcb84", "inbox.css": "9f26efe934177c7dfaabab2454c502359d2f96287f5b188200c26872a471cbbc", "anchors.js": "6884aaa3819031c9d9d2dff2509c1e90c8a6f70cfe3110130b2065d5a3d3e2f9", "queue.js": "2767e61c227f0a218fcbceefba4718ee63062139f6eb652f26722c385bba4e06", "tasks.js": "e3b49a7e4e041f5de47e1c8900fc11e0306e66bb570bd82597fee05ff839edae", "backup.js": "02b1b5633ff6517a59b252379018bf736e9966bac8f8a9617bb82076fa8b4dad", "ipa-data.js": "6649cd26a57fc3a30982e12eb2e132505a7314737495506fe056fe4039f6cacd", "math-bold-italic.woff": "827c91e6d8bab8d3e04941b3ea81434999de634b318ff460ce3ad0ab8b9ab30c", "math-bold.woff": "4f3dc277d331a9f98d6a280d211694848cb53892a8bdf4cff2ad3f9fc3500034", "math-italic.woff": "1d9bed59a80053308126bbde0c02886452f86a7c48debabbff19816f580da96e", "math-regular.woff": "162fc3e312fd253f5e506d728696fc81b95178f2b387a70f44d1e65d33c942fa", "pdf-data.js": "18c33b1ff5951a7c13504cf04fafe4247e4677eb03e122c71fb84f2e31b04cb8", "rhyme-data.js": "65de8f2f73753b39c238c71a16fdaa2c6da1aa979059a783c6d9a834ed89b0d2", "provider.js": "4c4c93bbfded25ec7573e430f664b1af4c55ee6f881c6a64d383617df7dacfb4", "shelf-recovery.js": "dd57ede2393268f3401557df3375ac1256c4804abd51484e05e095934d161c7b"};
const base=self.registration.scope;
const prefix='reader-web-'+base+'@';
const key=prefix+'assets-v2';
const files=Object.keys(hash);
const asset=path=>new URL(path,base).href;
// Old and new workers may coexist while Reader tabs are open. Store each
// version under a distinct key, without rewriting unchanged files on update.
const entry=path=>asset(path)+'?reader-sha256='+hash[path];
const fetchOptions={mode:'same-origin',credentials:'omit',redirect:'error',priority:'low'};

async function verified(res,path){
 if(!res||res.status!==200)return false;
 const bytes=await res.clone().arrayBuffer();
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')===hash[path];
}

async function installAsset(cache,previous,path){
 const url=asset(path),id=entry(path);
 if(await verified(await cache.match(id),path))return;
 // Reuse the preceding release's original URL-based cache on the first upgrade.
 for(const cacheName of previous){
  const old=await caches.match(url,{cacheName});
  if(await verified(old,path))return cache.put(id,old);
 }
 // The navigation and parser may already have downloaded the page and scripts.
 // A cache miss must not cause an extra network request, even with an old page.
 for(const source of path==='index.html'?[base,url]:[url]){
  let cached;
  try{cached=await fetch(source,{...fetchOptions,cache:'only-if-cached'});}
  catch{continue;}
  if(await verified(cached,path))return cache.put(id,cached);
 }
 const fresh=await fetch(url,{...fetchOptions,cache:'reload'});
 if(!await verified(fresh,path))throw Error('Missing or mismatched Reader asset: '+path);
 await cache.put(id,fresh);
}

self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(key);
 const previous=(await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==key);
 // Fill the small shell first and avoid competing bulk transfers on cold start.
 const bulk=new Set(['index.html','fonts.bin','export.b64','mathjax.js','mathlive.js','ipa-data.js','pdf-data.js','rhyme-data.js']);
 const small=files.filter(path=>!bulk.has(path));
 async function fill(queue){for(const path of queue)await installAsset(cache,previous,path);}
 await Promise.all([fill(small.filter((_,i)=>i%2===0)),fill(small.filter((_,i)=>i%2===1))]);
 await fill(files.filter(path=>bulk.has(path)));
})()));

self.addEventListener('activate',event=>event.waitUntil((async()=>{
 // No skipWaiting. Only a fully verified worker may retire obsolete assets,
 // after every browser tab using the previous worker has been closed.
 const cache=await caches.open(key),live=new Set(files.map(entry));
 for(const req of await cache.keys())if(!live.has(req.url))await cache.delete(req);
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==key)await caches.delete(k);
 await self.clients.claim();
})()));

self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||!req.url.startsWith(base))return;
 const path=req.url.slice(base.length).split('?')[0]||'index.html';
 if(!Object.hasOwn(hash,path))return;
 event.respondWith(caches.match(entry(path),{cacheName:key}).then(res=>res||fetch(req)));
});

import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const candidate=readFileSync(new URL('../docs/index.html',import.meta.url),'utf8');
const KEY='VisualLexiconReadingMemoryV1',WINDOW_EDITS='ReaderWindowBookEditsV1:',remove='ReaderExternalRemovedBookV1:',journal=WINDOW_EDITS+'101:a:1:external-books';
const books=Array.from({length:64},(_,id)=>({id:'b'+id,title:'title'+id,content:'text'+id,sections:[]}));
const additions=JSON.stringify(['list',books.map(b=>[b.id,['set',b]]),null]);
const extract=(s,a,b)=>{const first=s.indexOf(a),last=s.indexOf(b,first+a.length);assert.ok(first>=0&&last>first,a);return s.slice(first,last)};
async function run(s,params={},inspect=true){
 s=s.slice(s.indexOf(' let nativeBeforeLoad=null,protectNative=false;'));
 const {entries=[],snapshot=null,deleted=[],root='[]',view=[],archive=null}=params;
 const win={readerMemoryLoaded:true},state={readingMemory:view};
 let code= [
  extract(s," const record=value=>value&&typeof value==='object'&&!Array.isArray(value);\n const own=", ' let nodeLookup=null'),
  extract(s,' const removalKey=id=>',' function retainExternalRemovals'),
  extract(s,' const repairRelevant=',' const snapshotReady='),
  extract(s,' const localRemovedPrefix=', ' function captureBootShelf'),
  extract(s,' function localShelfBooks(values){',' // Selective repairs never replay'),
  'const preLossKey="loss",unmergedBooksKey="unmerged";',
  'const localStorage={},originalGet=()=>root,bootShelf=null,rotatingShelf=null,nativeBeforeLoad=null,repairWalletKey="wallet",repairThinkingKey="thinking";',
  'const absent=Symbol(),scanEdits=()=>{},windowRoot=()=>root,edits=new Map(),ready=Promise.resolve(),get=k=>deleted.includes(k)?1:null;',
  "const db={transaction(){const tx={objectStore:()=>({get:id=>({result:id==='latest'?archive:null})})};queueMicrotask(()=>tx.oncomplete());return tx;}};",
  "const repairStartup=snapshot&&captureRepairSource(snapshot);",
  s.includes(' function journalShelf(entries){') ? extract(s,' function journalShelf(entries){',' try{nativeBeforeLoad=originalGet')+';const bootJournalShelf=journalShelf(entries),shadowedNativeShelf=null;' : '',
  'return localCandidates({includeHistory:inspect})'
 ].join('\n');
 const found=await Function('window','KEY','WINDOW_EDITS','root','state','snapshot','archive','entries','deleted','inspect',code)(win,KEY,WINDOW_EDITS,root,state,snapshot,archive,entries,deleted,inspect);
 return found.flatMap(r=>r.books);
}
const lost={entries:[{key:KEY,row:{value:JSON.stringify(books),localVersion:'104:1:peer'}}],snapshot:{savedAt:109,values:{[KEY]:'[]'},durableOverrides:{[KEY]:{value:'[]',localVersion:'109:1:peer'}}}};
const masked={snapshot:{savedAt:104,values:{[KEY]:'[]',[journal]:additions},durableOverrides:{[journal]:{value:null,localVersion:'104:2:peer'}}}};
const rotated={snapshot:{savedAt:108,values:{[KEY]:JSON.stringify(books)}}};
const onDisk={archive:masked.snapshot};
for(const [k,data] of Object.entries({lost,masked,rotated,onDisk})){
 assert.equal((await run(candidate,data,false)).length,0);
 assert.deepEqual(await run(candidate,data),books);
 assert.deepEqual(await run(candidate,{...data,root:JSON.stringify([books[2]]),view:[books[1]],deleted:[remove+'b0']}),books.slice(3));
 console.log('PASS:',k,'after review 64, after excluding live/current/deleted 61, automatic recovery untouched.');
}
assert.equal((await run(candidate,{...lost,...masked,...onDisk})).length,64);
assert.equal((await run(candidate,{...lost,deleted:books.map(b=>remove+b.id)})).length,0);
console.log('PASS: merged duplicates match once, excluded deleted records never returned.');
const fn=Function('KEY','WINDOW_EDITS','entries','snapshot',[
 'const pendingOverrides=new Map(),overrides=new Map(),embeddedApplied=false,relevant=key=>key===KEY||key.startsWith(WINDOW_EDITS),localStorage={},native=new Map([[KEY,"[]"]]);',
 'let keysCache=null,restoring=false,atlasDeleted=false,lastError="",ATLAS="atlas";',
 'const originalSet=function(k,v){native.set(k,v)},get=k=>overrides.has(k)?overrides.get(k).value:native.get(k)??null,scanEdits=()=>{};',
 extract(candidate.slice(candidate.indexOf(' let nativeBeforeLoad=null,protectNative=false;')),' function compareOverrideVersions(a,b){',' function stage(key,value){'),
 extract(candidate,' function recoverOverride(key,row){',' // Urgent records have'),
 extract(candidate,' function applySnapshot(snapshot,onlyMissing=false',' let embedded=null'),
 'for(const {key,row} of entries)recoverOverride(key,row);',
 'for(const [key,row] of Object.entries(snapshot.durableOverrides||{}))recoverOverride(key,row);',
 'applySnapshot(snapshot,true,false,!native.has(KEY));return [get(KEY),[...native.values()].length];'
].join('\n'));
for(const test of [lost,masked,rotated])assert.deepEqual(fn(KEY,WINDOW_EDITS,test.entries||[],test.snapshot),['[]',1]);
console.log('PASS: original recoverOverride/applySnapshot shadowed 64 synthetic records when booting with stale empty shelf.');

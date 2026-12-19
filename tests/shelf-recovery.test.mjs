// All books, credentials, storage and directory handles in this suite are synthetic.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const source=name=>readFileSync(new URL('../docs/'+name,import.meta.url),'utf8');
const html=source('index.html'),recovery=source('shelf-recovery.js');
function part(src,a,b){
  const i=src.indexOf(a),j=src.indexOf(b,i+a.length);
  assert.ok(i>=0&&j>i,a);
  return src.slice(i,j);
}
const extract=(a,b)=>part(html,a,b);
const root='VisualLexiconReadingMemoryV1',removed='ReaderExternalRemovedBookV1:',journal='ReaderWindowBookEditsV1:';
const sample=id=>({
  id,title:'Sample '+id,readingKind:'paper',content:'Text '+id,shelf:'Samples',
  notes:[{text:'Note '+id}],sections:[{id:id+'-section',title:'Section',content:'Chapter '+id,
    focusStudy:{note:'Study '+id},subsections:[{id:id+'-sub',title:'Example',content:'Detail '+id}]}]
});
const live=sample('new'),older=Array.from({length:64},(_,i)=>sample('old-'+i));
const originalName='Reader-Original-20250102-100000-64books-sample.readerdata';

// Run the production archive encoder, preview and loadMissing worker in-process.
function files(){
  const worker=extract('function externalWorker({edition,label,scope})','\n})();');
  const init=Function('self',worker.replace('self.onmessage=async','self.archive={blank,encode};self.onmessage=async')+
    '\nexternalWorker({edition:"reader",label:"Reader",scope:""})');
  let serial=0;
  function archive(rows,name='Sample.readerdata'){
    const self={};init(self);
    const data=self.archive.blank();
    const revision='sample-'+(++serial);
    data.manifest.latest={revision,shelfValuesRevision:revision,writer:'sample',savedAt:1000+serial,
      values:{[root]:JSON.stringify(rows)},databases:{}};
    return new File([self.archive.encode(data)],name);
  }
  async function invokeRaw(action,input){
    let reply;
    const self={postMessage(value){reply=value}};
    init(self);
    await self.onmessage({data:{id:1,action,...input}});
    if(reply.error)throw Error(reply.error.message);
    return reply.result;
  }
  return {archive,invokeRaw};
}

// Replay the actual storage journal on every load. The only persistence in this
// test is a Map. No compaction runs, so reload must reconstruct additions itself.
function loadShelf(storage,writes,window){
  const body=[
    extract(" const WINDOW_EDITS='ReaderWindowBookEditsV1:';",' let nodeLookup=null'),
    extract(' function setEdit(key,raw){',' function clearEdit(key){'),
    extract(' function persistWindowChange(change,',' function locateDraftScope('),
    extract(' function checkedBookEdit(run){',' function persistPresentationEdits('),
    extract(' const bookShelf=book=>',' function pendingShelfEdit('),
    extract(' function updateWindowShelf(books,',' let stateWriteBase=null;'),
    extract(' const removalKey=id=>',' // Local recovery is opt-in.'),
    extract('    function memoryId(prefix) {','    function readReadingMemory() {'),
    extract('    function dedupeShelves(values) {','    function ensureShelf(name) {'),
    'scanEdits(true);rootRead=windowRoot();state.readingMemory=normalizeReadingMemory(parseBooks(rootRead));',
    'function initializeState(books){rootBase=JSON.stringify(books);shelfRootSeen=rootRead}',
    'initializeState(state.readingMemory);window.readerWindowBooks={initializeState};',
    'window.readerExternalBookRecovery={mergeMissing:mergeExternalBooks,localCandidates:async()=>[]};',
    extract(' window.readerExternalBookRecovery.missingFilter=', ' window.readerExternalBookRecovery.deletions='),
    'return {state,normalizeReadingMemory,read:()=>parseBooks(windowRoot())};'
  ].join('\n');
  const state={readingMemory:[],memoryBookOpen:false};
  const env={
    window,state,KEY:root,ready:Promise.resolve(),importing:false,restoring:false,
    localStorage:{get length(){return storage.size},key:n=>[...storage.keys()][n]},
    get:k=>storage.get(k)??null,keysCache:null,editRevision:0,
    writeStorage(k,v){storage.set(k,v);writes.push(k)},
    document:{getElementById(){return null},dispatchEvent(){}},
    renderReadingMemory(options){assert.equal(options.persist,false)},
    withBookEditLock:fn=>fn(),scheduleWindowCompaction(){},finishQuestionBase(){},
    async checkpointKeys(){},async checkpointPaneStorage(){}
  };
  return Function(...Object.keys(env),body)(...Object.values(env));
}

function setup({rows=older,grant='granted',corrupt=false,initial=[live],excluded=[]}={}){
  const {archive,invokeRaw}=files(),writes=[],opened=[];
  const rewards='VisualLexiconRewardsV2',wallet=JSON.stringify({version:2,points:17,awards:{}});
  const storage=new Map([[root,JSON.stringify(initial)],[rewards,wallet],...excluded.map(id=>[removed+id,'1'])]);
  const window={readerMemoryLoaded:true},shelf=loadShelf(storage,writes,window);
  const sourceFile=archive(rows,originalName);
  const folder={
    kind:'directory',name:'Reader-Web',
    async queryPermission({mode}){assert.equal(mode,'read');return grant},
    async requestPermission(){writes.push('grant');throw Error('Unexpected permission prompt')},
    async *keys(){yield 'Ignored.txt';yield 'Other.readerdata';yield originalName},
    async getFileHandle(name,options){
      opened.push(name);assert.equal(name,originalName);assert.equal(options.create,false);
      return {getFile:async()=>sourceFile,createWritable(){writes.push('folder write');assert.fail()}};
    }
  };
  const PREF='reader:web-copy:v1:Reader-Web';
  const prefs=new Map([[PREF,{id:'sample-dir',path:'Reader-Web',folder}]]);
  const preference=async key=>prefs.get(key);
  const setPreference=async(key,value)=>{writes.push(key);prefs.set(key,corrupt?value.slice(0,5):value)};
  window.readerFolderBackup=Function('preference','PREF',[
    "const supported=true,path='Reader-Web';",
    extract('  const validDir=folder=>','\n'),
    extract('  async function candidate(dir,name){','  async function equal('),
    extract('  async function recoveryCandidates(){','  window.readerFolderBackup='),
    'return {recoveryCandidates};'
  ].join('\n'))(preference,PREF);
  window.readerFolderBackup.status=()=>({connected:true,permission:grant==='granted',last:{count:rows.length},peak:rows.length});
  const api=Function('invokeRaw','preference','setPreference',
    'const browserMode=true;return {'+extract('  shelfVersions:source=>','  profileArchive:async()=>')+'}')(invokeRaw,preference,setPreference);
  let head=archive(initial);
  window.readerExternalStorage={...api,getConnection:()=>({mode:'browser',writable:true}),
    ready:async()=>true,profileArchive:async()=>head,reviewCurrent:async()=>archive(shelf.read()),
    noteKey:key=>writes.push('changed:'+key),
    async manual(force){assert.equal(force,true);writes.push('archive');head=archive(shelf.read());return true}
  };
  window.readerDurableMemory={ready:Promise.resolve(),health:()=>({pending:0}),
    async saveAll(){writes.push('flush');return {books:shelf.read().length}},
    async backup(){writes.push('snapshot');return true}
  };
  const logic=part(recovery,' const store=window.readerExternalStorage',' const el=(tag,text)=>');
  const {find,restore}=Function('window','normalizeReadingMemory',logic+'\nreturn {find,restore}')(window,shelf.normalizeReadingMemory);
  return {find,restore:choice=>restore(choice,()=>{}),window,shelf,writes,storage,opened,prefs,
    reload:()=>loadShelf(storage,writes,{readerMemoryLoaded:true}),wallet:()=>storage.get(rewards)};
}

test('read-only directory check, then recover 64 missing books alongside a new annotated book and reload from the journal',async()=>{
  const h=setup(),before=h.wallet(),original=structuredClone(h.shelf.state.readingMemory[0]);
  const scan=await h.find();
  assert.equal(scan.shown,1);
  assert.deepEqual(scan.warnings,[]);
  assert.deepEqual(h.opened,[originalName]);
  assert.deepEqual(h.writes,[]);
  assert.equal(scan.all.length,1);
  const choice=scan.all[0];
  assert.equal(choice.items.length,64);
  assert.equal(await h.restore(choice),64);
  assert.deepEqual(h.shelf.state.readingMemory[0],original);
  const safety=h.prefs.get('reader:before-shelf-recovery');
  assert.equal((await h.window.readerExternalStorage.shelfVersions(safety))[0].count,1);
  assert.ok(h.writes.indexOf('reader:before-shelf-recovery')<h.writes.findIndex(k=>k.startsWith(journal)));
  assert.equal(h.writes.filter(k=>k.endsWith(':external-books')).length,1);
  assert.equal(h.storage.get(root),JSON.stringify([live]));
  const after=h.reload();
  assert.deepEqual(after.read(),[live,...older]);
  assert.deepEqual(after.state.readingMemory[0],original);
  assert.equal(after.state.readingMemory.length,65);
  assert.equal(h.wallet(),before);
  const changes=h.writes.length;
  assert.equal((await h.find()).all.length,0);
  assert.equal(h.writes.length,changes);
});

test('shared IDs, explicit deletions and linked records never replace current books or notes',async()=>{
  const alternate={...live,notes:[],content:'Earlier version',title:'Earlier title'};
  const rows=[alternate,...older,{...sample('linked'),aOutputItemId:'sample-output'}];
  const h=setup({rows,excluded:['old-2']});
  const {all}=await h.find();
  assert.equal(all[0].items.length,63);
  assert.equal(await h.restore(all[0]),63);
  assert.deepEqual(h.reload().read(),[live,...older.filter(b=>b.id!=='old-2')]);
  await assert.rejects(h.restore(all[0]),/发生变化/);
});

test('failed safety readback blocks every journal and snapshot write',async()=>{
  const h=setup({corrupt:true}),choice=(await h.find()).all[0];
  await assert.rejects(h.restore(choice),/副本/);
  assert.deepEqual(h.writes,['flush','reader:before-shelf-recovery']);
  assert.deepEqual(h.reload().read(),[live]);
});

test('missing grant never prompts, and a temporarily empty view is repainted from the live shelf without a write',async()=>{
  const h=setup({grant:'prompt'});
  h.shelf.state.readingMemory=[];
  const {all,shown,folderStatus}=await h.find();
  assert.deepEqual(all,[]);
  assert.equal(shown,1);
  assert.match(folderStatus,/授权/);
  assert.deepEqual(h.shelf.state.readingMemory[0].notes,live.notes);
  assert.deepEqual(h.opened,[]);
  assert.deepEqual(h.writes,[]);
});

test('automatic scan of an empty shelf only previews results, and updates elsewhere invalidate the choice',async()=>{
  const h=setup({initial:[]});
  const result=await h.find({passive:true});
  assert.equal(result.shown,0);
  assert.equal(result.all[0].items.length,64);
  assert.deepEqual(h.writes,[]);
  h.storage.set(removed+'old-12','1');
  await assert.rejects(h.restore(result.all[0]),/发生变化/);
  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.reload().read(),[]);
});

test('automatic check of a single new book can offer an old shelf without changing either',async()=>{
  const one=setup();
  const found=await one.find({passive:true});
  assert.equal(found.shown,1);
  assert.equal(found.all[0].items.length,64);
  assert.deepEqual(one.writes,[]);
  const many=setup({initial:[live,older[0]]});
  assert.equal((await many.find({passive:true})).all.length,0);
  assert.deepEqual(many.opened,[]);
});

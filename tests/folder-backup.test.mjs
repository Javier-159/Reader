// Run with node --test tests/folder-backup.test.mjs.
// Only reads the app source. All user actions and folders below are in memory.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const src = readFileSync(new URL('../docs/index.html',import.meta.url),'utf8');
const fn = src.match(/ function installFolderBackup\([\s\S]*?(?=\n function installUi\()/)?.[0];
assert.ok(fn,'Missing installFolderBackup');
const wait = () => new Promise(resolve => setImmediate(resolve));
function directory(name){
  const files = new Map(), dirs = new Map();
  let permission='granted', writes=0;
  const check=()=>{if(permission!=='granted')throw new DOMException('Permission denied','NotAllowedError')};
  const missing=()=>{throw new DOMException('Not found','NotFoundError')};
  return {kind:'directory',name,files,dirs,get writes(){return writes},
    grant(p){permission=p}, queryPermission:async()=>permission,
    requestPermission:async()=>permission='granted',
    async getDirectoryHandle(n,{create=false}={}){
      check(); if(files.has(n))throw new DOMException('File exists','TypeMismatchError');
      if(!dirs.has(n)){if(!create)missing();dirs.set(n,directory(n))}
      return dirs.get(n);
    },
    async getFileHandle(n,{create=false}={}){
      check(); if(dirs.has(n))throw new DOMException('Directory exists','TypeMismatchError');
      if(!files.has(n)){if(!create)missing();files.set(n,new File([],n))}
      return {name:n,kind:'file', getFile:async()=>{check();return files.get(n)},
        async createWritable(){
          check(); let body;
          return {write:async b=>{check();body=b},close:async()=>{check();writes++;files.set(n,new File([body],n))},abort:async()=>{}};
        }};
    }};
}
async function setup({picked=directory('Reader-Web'), count=3, confirm=true, cancel=false}={}){
  const nodes = new Map(), prefs = new Map(), listeners = {}, timers = [], confirmations=[];
  let now = Date.parse('2026-12-19T08:10:30Z'), revision='initial', data='synthetic snapshot';
  const el=()=>({dataset:{},style:{},append(){},prepend(){},scrollIntoView(){},querySelector(sel){
    if(!nodes.has(sel))nodes.set(sel,el());return nodes.get(sel);
  }});
  const document={...el(),hidden:false,getElementById:()=>null,createElement:el,
    addEventListener:(name,cb)=>listeners[name]=cb,dispatchEvent(){}};
  const sandbox={document,browserMode:true,recovery:null,primed:true,target:true,blocked:false,recovering:false,
    running:false,connection:'ready',hasPending:()=>false,manual:async()=>true,
    DOMException,crypto:{randomUUID},navigator:{},CustomEvent:class{}, Date:class extends Date{static now(){return now}},
    addEventListener:(name,cb)=>listeners[name]=cb, isSecureContext:true, panel:el(),
    setTimeout:()=>1,setInterval:cb=>timers.push(cb),protectLocalStorage(){},
    showDirectoryPicker:async()=>{if(cancel)throw new DOMException('Cancelled','AbortError');return picked},
    preference:async k=>prefs.get(k),setPreference:async (k,v)=>prefs.set(k,v),
    confirm:text=>{confirmations.push(text);return confirm},lastFileTime:now,
    fixed:{snapshot:async()=>({file:new File([data],'synthetic.readerdata')})},
    invokeRaw:async op=>{assert.equal(op,'preview');return [{key:'latest',count,revision,savedAt:sandbox.lastFileTime}]}
  };
  sandbox.window=sandbox.top=sandbox;
  runInNewContext(fn+'\ninstallFolderBackup({panel,openPanel(){}})',sandbox);
  await wait();
  return {api:sandbox.readerFolderBackup,dir:picked,confirmations,prefs,
    async advance(ms){now+=ms;for(const tick of timers)tick();await wait();await wait()},
    async permission(p){picked.grant(p);await listeners.pageshow();await wait()},
    change(){data='changed snapshot';revision='next';sandbox.lastFileTime=++now;
      listeners['reader:external-storage-status']({detail:{connected:true,pending:false,savedAt:now}})}
  };
}
async function check(name, test){
  try{await test();console.log('PASS',name)}
  catch(e){console.error('FAIL',name,e.message);process.exitCode=1}
}
await check('direct selection, readback, deduplication and collision protection',async()=>{
  const {api,dir}=await setup();
  assert.equal(await api.select(),true,api.status().message);
  const first=api.status().last;
  assert.equal(first.count,3);assert.equal(api.status().ready,true);
  assert.equal(await dir.files.get(first.name).text(),'synthetic snapshot');
  await api.now();assert.equal(dir.writes,1);
  dir.files.set(first.name,new File(['untouched original'],first.name));
  await api.now();
  assert.notEqual(api.status().last.name,first.name);assert.equal(dir.files.size,2);
  assert.equal(await dir.files.get(first.name).text(),'untouched original');
  assert.equal(await dir.files.get(api.status().last.name).text(),'synthetic snapshot');
});
for(const existing of [true,false])await check('reader parent, '+(existing?'existing':'new')+' child only',async()=>{
  const parent=directory('reader');
  const old=new File(['old data'],'Reader-Desk.readerdata'); parent.files.set(old.name,old);
  if(existing)parent.dirs.set('Reader-Web',directory('Reader-Web'));
  const {api,prefs}=await setup({picked:parent});
  assert.equal(await api.select(),true,api.status().message);
  assert.equal(api.status().ready,true,api.status().message);
  const child=parent.dirs.get('Reader-Web');
  assert.equal(parent.dirs.size,1);assert.equal(parent.writes,0);assert.equal(parent.files.size,1);
  assert.equal(parent.files.get(old.name),old);assert.equal(child.files.size,1);
  assert.equal(await child.files.get(api.status().last.name).text(),'synthetic snapshot');
  assert.equal([...prefs.values()][0].folder,child);
});
for(const [name,options] of [['unrelated directory',{picked:directory('other')}],['cancel confirmation',{picked:directory('reader'),confirm:false}],['cancel picker',{picked:directory('reader'),cancel:true}],['deny permission',{picked:directory('reader')}]]){
  await check(name+' causes no changes',async()=>{
    const {api,dir,prefs}=await setup(options);
    if(name==='deny permission')dir.grant('denied');
    await api.select();
    assert.equal(dir.files.size+dir.dirs.size+prefs.size,0);assert.equal(api.status().connected,false);
  });
}
await check('empty shelf keeps old copies and creates no backup',async()=>{
  const {api,dir}=await setup({count:0});dir.files.set('old',new File(['old'],'old'));
  await api.select(); assert.equal(dir.writes,0);assert.equal(dir.files.size,1);assert.equal(api.status().last,null);
  assert.equal(await dir.files.get('old').text(),'old');
});
await check('automatic backup after interval, no write without permission, manual recovery',async()=>{
  const {api,dir,advance,change,permission}=await setup();await api.select();assert.equal(dir.writes,1);
  const hour=3600000*api.status().period;assert.ok(hour>0);
  change();await advance(hour/2);assert.equal(dir.writes,1);
  await advance(hour/2+2000);assert.equal(dir.writes,2,api.status().message);
  await permission('denied');assert.equal(api.status().permission,false);
  change();await advance(hour+1000);assert.equal(dir.writes,2);
  await api.resume();assert.equal(api.status().ready,true,api.status().message);
  assert.equal(dir.writes,3);
});

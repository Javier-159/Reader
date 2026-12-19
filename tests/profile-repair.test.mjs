import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read = file=>readFileSync(new URL('../docs/'+file,import.meta.url),'utf8');
const page=read('index.html'), backup=read('backup.js');
function excerpt(s,start,end) {
  const a=s.indexOf(start),b=s.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a,start);return s.slice(a,b);
}
const code=[
  excerpt(page,' const repairPlans=new WeakMap();',' // Only read this origin'),
  'window.readerCoverRepair={preview:previewCoverRepair,apply:applyCoverRepair};',
  excerpt(page,' const focusAwardId=(id,minutes,review=false)=>',' const focusPoints='),
  excerpt(page,' function validFocusId(id)',' const focusTags='),
  excerpt(page,' function validFocusReceipt(r,minutes,review=false)',' function focusIndex()'),
  excerpt(page,' window.readerFocusRepair=(()=>',' window.readerActiveFocus=Object.freeze('),
  excerpt(backup,"  const canonical = value", '  async function digest('),
  excerpt(backup,'  function readJSON(', '  async function inspect('),
  excerpt(backup,'  // A repair is a selective merge','  function installRepair()'),
  'return {planRepair,writeRepair,dayCounts};'
].join('\n');

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sample = (id,start)=>({id:'active-focus:'+id,kind:'activeFocus',at:start+1800000,points:35,
  focus:{id,startedAt:start,at:start+1800000,completed:true}});
function setup() {
  const shelf=[{id:'a',title:'One',note:'retain',sections:[{content:'Test'}]},{id:'b',coverData:'keep'},{id:'c',coverUpdatedAt:30}];
  let wallet={version:2,revision:1,awards:{'active-focus:old':sample('old',1000)}};
  const history={'2025-01-05':3};
  const clock={day:()=> '2025-01-10'};
  const memory={
    saveAll:async()=>({books:shelf.length}),externalValue:k=>JSON.stringify(k.startsWith('independent')?{history}:wallet),
    checkpointKeys:async()=>true
  };
  let safety;
  function snapshot(){
    return {books:shelf.length,covers:shelf.filter(b=>b.coverData).map(b=>({id:b.id,coverData:b.coverData})),
      textHash:JSON.stringify(shelf.map(({coverData,...book})=>book)),wallet:structuredClone(wallet),thinking:{history:{...history}}};
  }
  const store={getConnection:()=>({writable:true}),reviewCurrent:async()=>new Blob([JSON.stringify(snapshot())]),
    saveRepairCopy:async blob=>safety=blob,
    profileArchive:async()=>new Blob([JSON.stringify(snapshot())]),
    profileVersions:async blob=>[JSON.parse(await blob.text())],noteKey(){},manual:async()=>true};
  const window={readerMemoryLoaded:true,readerDurableMemory:memory,readerTaskClock:clock,readerWindowBooks:{
    assignCovers:async (covers,{onlyMissing,repairReceipt})=>{
      assert.ok(safety && onlyMissing && repairReceipt);
      const records=[];for(const [id,coverData] of covers){
        const book=shelf.find(b=>b.id===id);assert.ok(!book.coverData);
        book.coverData=coverData;records.push(book);
      }return records;
    }},readerThinkingProgress:{fillMissing:async days=>{Object.assign(history,days);return Object.keys(days).length;}}};
  const env={window,state:{readingMemory:shelf},focusCache:null,ready:true,KEY:'test',
    scanEdits(){},windowRoot:()=>shelf,parseBooks:b=>b,indexRows:b=>new Map(b.map(r=>[r.id,r])),
    restoring:false,importing:false,get:()=>null,removalKey:id=>id,checkpointKeys:async()=>true,
    applySavedBookPresentations(){},renderReadingMemory(){},
    Image:class{naturalHeight=1;naturalWidth=1;async decode(){} removeAttribute(){}},
    rawWallet:()=>structuredClone(wallet),readRunningFocus:()=>null,readerTaskClock:clock,P:{version:1},
    launchTag:()=>({}),locked:async run=>run(),publishFocus(){},pointBalances:w=>({netBalance:Object.values(w.awards).reduce((s,v)=>s+v.points,0)}),
    document:{dispatchEvent(){}},CustomEvent:class{},localStorage:{setItem:(_,value)=>{assert.ok(safety);wallet=JSON.parse(value);},getItem:()=>JSON.stringify(wallet)}};
  const api=Function(...Object.keys(env),code)(...Object.values(env));
  const source={savedAt:100,covers:[{id:'a',coverData:image},{id:'b',coverData:image},{id:'c',coverData:image},{id:'missing',coverData:image}],
    wallet:{version:2,awards:{'active-focus:old':sample('old',2000),'active-focus:new':sample('new',3000000),
      'active-focus:duplicate':sample('duplicate',3000000),'active-focus:bad':{kind:'activeFocus'},other:{points:999}}},
    thinking:{history:{'2025-01-05':50,'2025-01-06':2,'2025-02-31':4}}};
  return {api,shelf,history,store,source,snapshot,safety:()=>safety};
}
test('merge only missing covers and focus sessions; deduplicate across snapshots and do not reissue rewards',async()=>{
  const {api,shelf,history,store,source,snapshot,safety}=setup(),prior=snapshot();
  const sources=[source,{...source,thinking:{date:'2025-01-06',count:4}}];
  const plan=api.planRepair(sources);
  assert.equal(plan.cover.add,1);
  assert.equal(plan.focus.add,1);
  assert.deepEqual(plan.thinking.updates,[['2025-01-06',4]]);
  assert.deepEqual(snapshot(),prior);assert.equal(safety(),undefined);
  await api.writeRepair(store,plan,()=>{});
  assert.deepEqual(JSON.parse(await safety().text()),prior);
  assert.equal(shelf[0].coverData,image);assert.equal(shelf[1].coverData,'keep');assert.equal(shelf[2].coverData,undefined);
  assert.equal(snapshot().textHash,prior.textHash);
  assert.equal(snapshot().wallet.awards['active-focus:new'].points,0);
  assert.equal(snapshot().wallet.awards['active-focus:old'].points,35);
  assert.equal(snapshot().wallet.awards['active-focus:old'].focus.startedAt,1000);
  assert.equal(Object.keys(snapshot().wallet.awards).length,2);
  assert.deepEqual(history,{'2025-01-05':3,'2025-01-06':4});
  assert.equal(api.planRepair(sources).possible,0);
});
test('no writable safety copy means no repair; conflicting or external images are skipped',async()=>{
  const {api,source,store,snapshot}=setup(),prior=snapshot();
  const conflict={covers:[{id:'a',coverData:'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='}]};
  assert.equal(api.planRepair([source,conflict]).cover.add,0);
  assert.equal(api.planRepair([{covers:[{id:'a',coverData:'https://example.invalid/cover'}]}]).cover.add,0);
  store.saveRepairCopy=async()=>null;
  await assert.rejects(api.writeRepair(store,api.planRepair([source]),()=>{}),/修复前副本/);
  assert.deepEqual(snapshot(),prior);
});

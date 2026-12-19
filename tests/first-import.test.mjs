import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const doc = n => readFileSync(new URL('../docs/' + n, import.meta.url), 'utf8');
const html = doc('index.html'), ui = doc('backup.js');
function snippet(s, start, end) {
  const a = s.indexOf(start), b = s.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a);
  return s.slice(a,b);
}
const install = Function('window', ui.slice(ui.indexOf("  const groups ="), ui.indexOf("  function installFirstImport()")) + '\nreturn {inspect,receipt,checkLocal};');
const empty = {books:[],assets:{},reviewValues:{}};
const local = {readerExternalStorage:{reviewCopy: async b => b}, readerDurableMemory:{externalValue:()=>null}};
const {inspect, receipt, checkLocal} = install(local);
const sample = {
  books: [{id:'a',title:'Sample',coverData:'data:image/png;base64,QQ==',sections:[{id:'s',title:'Chapter',content:'Example',note:'Sample note'}]}],
  assets:{audio:[{k:'clip',sha:'one'}]},
  reviewValues:{VisualLexiconRewardsV2:JSON.stringify({awards:{test:{kind:'activeFocus',at:100}}})}
};
test('first import checks books, notes, covers, focus and audio, storing only digests and counts',async()=>{
  const from = await receipt(await inspect(sample));
  for(const id of ['shelf','text','notes','covers','focus','audio']) assert.equal(from[id].count,1);
  assert.ok(!JSON.stringify(from).includes('Sample'));
  const changed = structuredClone(sample);
  changed.assets.audio[0].sha='two';
  changed.books[0].sections[0].note='Another note';
  const after = await receipt(await inspect(changed));
  assert.notEqual(from.audio.hash,after.audio.hash);
  assert.notEqual(from.notes.hash,after.notes.hash);
  assert.equal(from.text.hash,after.text.hash);
  await assert.rejects(checkLocal(sample),/已有记录/);
  await assert.rejects(checkLocal({...empty,reviewValues:sample.reviewValues}),/已有记录/);
  await assert.rejects(checkLocal({...empty,assets:sample.assets}),/已有记录/);
  await checkLocal(empty);
});
test('voice check distinguishes a fresh save timestamp from changed practice time or clip bytes',async()=>{
  const code = snippet(html,' function archive(rows){',' async function unarchive(');
  const normalize = snippet(html,"      const normalized=store==='recordings'",'      const sha=Array.from');
  const bytes = Function(code+'return async function(store,row){const [k,value]=row;'+normalize+'return Buffer.from(bytes)}')();
  const row = ['v',{id:'v',savedAt:10,source:'sample',data:{blocks:[{minutes:[[1000,300]]}]}}];
  const before = await bytes('recordings',row);
  row[1].savedAt++;row[1].source='updated';
  assert.deepEqual(await bytes('recordings',row),before);
  row[1].data.blocks[0].minutes[0][0]++;
  assert.notDeepEqual(await bytes('recordings',row),before);
  const clip = n=>bytes('audio',['a',{blob:new Blob([new Uint8Array([n])])}]);
  assert.notDeepEqual(await clip(1),await clip(2));
});
const importSource = snippet(html,' async function importData(file,first=null){',' // One-way copies');
function fixture({approve=true,books=0,localCopy=empty}={}) {
  const writes = new Map(),session=new Map();
  const env = {window:{readerMemoryLoaded:true,readerDurableMemory:{saveAll:async()=>({books,gallery:0})}},
    locked:async fn=>fn(), invoke:async name=>name==='export'?localCopy:{revision:'one'},
    confirm:()=>approve, primed:true,blocked:false,recovering:false,connection:'ready',target:{},
    browserMode:true, archiveValues:()=>({}), preference:async()=>null,
    sourceKey:'test', sessionStorage:{setItem:(k,v)=>session.set(k,v)},
    recoveryUrl:()=>new URL('https://example.invalid/?externalDataRecovery=detached'),
    location:{assign:url=>{env.next=url}},transactionDone:()=>Promise.resolve(),
    preferenceTransaction:async()=>({objectStore:()=>({put:(v,k)=>writes.set(k,v)})})};
  const run=Function(...Object.keys(env),importSource+';return importData')(...Object.values(env));
  const review={revision:'one',summary:'Sample',checkLocal,receipt:{shelf:{count:1}},active:()=>true};
  const source=new File(['demo'],'sample.readerdata');
  return {env,review,writes,session,go:()=>run(source,review),source};
}
test('confirmed import keeps original file and safety copy in a single transaction then navigates to verification',async()=>{
  const f=fixture();
  assert.equal(await f.go(),true);
  assert.equal(f.writes.get('test'),f.source);
  assert.equal(f.writes.get('reader:before-manual-import'),empty);
  assert.equal(f.session.size,1);
  assert.equal(f.env.next.hash,'#reader-import-check');
});
test('cancel, changed file, prior books or focus records do not stage a restore',async()=>{
  const cancel=fixture({approve:false}), changed=fixture(), books=fixture({books:2}), focus=fixture({localCopy:{...empty,reviewValues:sample.reviewValues}});
  changed.review.revision='two';
  assert.equal(await cancel.go(),false);
  await assert.rejects(changed.go(),/版本已改变/);
  await assert.rejects(books.go(),/已有书目/);
  await assert.rejects(focus.go(),/已有记录/);
  for(const f of [cancel,changed,books,focus]){assert.equal(f.writes.size,0);assert.equal(f.session.size,0);assert.equal(f.env.next,undefined);}
});

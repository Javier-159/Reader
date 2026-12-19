// In-memory browser queues and a controllable provider. No API, keys, network or book files.
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
const read = name => readFileSync(new URL('../docs/'+name,import.meta.url),'utf8');
const queue = read('queue.js'), ui = read('tasks.js');
const sample = {bookId:'private',sectionId:'s',title:'private title',selection:'$f(x)=x^2$',start:0,end:10};
const tick = () => new Promise(resolve=>setImmediate(resolve));
function browser(fetch=()=>{throw Error('unexpected request')},stores={tasks:new Map(),results:new Map()},timer=setTimeout){
  const request=operation=>{
    const q={};queueMicrotask(()=>{q.result=structuredClone(operation());q.onsuccess()});return q;
  };
  const db={transaction(){
    const tr={objectStore(name){
      const map=stores[name],rows=()=>[...map.values()];
      return {
        get:k=>request(()=>map.get(k)),getAll:()=>request(rows),
        put:(v,k=v.id)=>map.set(k,structuredClone(v)),add:v=>map.set(v.id,structuredClone(v)),
        delete:k=>map.delete(k),index:field=>({getAll:value=>request(()=>rows().filter(r=>r[field==='same'?'sig':field]===value))})
      };
    }};
    queueMicrotask(()=>queueMicrotask(()=>tr.oncomplete()));
    return tr;
  }};
  const window=new EventTarget(),storage=new Map();
  const sessionStorage={getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k),setItem:(k,v)=>storage.set(k,v)};
  const indexedDB={open(){
    const r={result:db};
    queueMicrotask(()=>r.onsuccess());return r;
  }};
  runInNewContext(queue,{window,top:window,document:new EventTarget(),navigator:{onLine:true},indexedDB,
    fetch,URL,Event,AbortController,TextEncoder,crypto,setTimeout:timer,clearTimeout,DOMException,
    sessionStorage,localStorage:sessionStorage,location:{href:'https://example.invalid/Reader/'}});
  return window.ReaderQueue;
}
function indicators(tasks){
  const code=ui.slice(ui.indexOf(' function updateDock(){'),ui.indexOf(' async function refresh(){'));
  const state={},dock={classList:{toggle:(name,value)=>state[name]=!!value},setAttribute(){}};
  runInNewContext(code+';updateDock()',{tasks,dock,head:{querySelector:()=>null},active:t=>['running','queued'].includes(t.state),q:{}});
  return state;
}
test('draft remains private until manual send, result appears in Reader with an unread red dot',async()=>{
  const q=browser(),calls=[];
  const id=await q.add(sample,'ask','这一步怎么来？');
  assert.equal((await q.task(id)).state,'draft');
  assert.equal(indicators(await q.list()).attention,true);
  assert.equal(indicators(await q.list()).dot,false);
  q.setProvider({label:'test',request:async data=>{calls.push(data);return {text:'提示 $x$'}}});
  await tick();assert.equal(calls.length,0);
  assert.equal(await q.retry(id),true);await tick();
  assert.equal(await q.retry(id),false);
  assert.equal(calls.length,1);
  assert.deepEqual(Object.keys(calls[0]).sort(),['action','id','instruction','selection']);
  assert.equal(calls[0].id,id);assert.equal(calls[0].selection,sample.selection);
  assert.equal((await q.result(id)).text,'提示 $x$');
  assert.equal(indicators(await q.list()).dot,true);
  await q.mark(id);
  assert.equal(indicators(await q.list()).dot,false);
  assert.doesNotMatch(ui,/window\.open\(|chatgpt\.com/);
  assert.match(read('inbox.css'),/#dock\.dot:after[^{}]*\{[^}]*#e32636/);
});
test('two active requests, third queues, each completion keeps its own unread mark',async()=>{
  const q=browser(),jobs=[];
  q.setProvider({label:'async',request:(payload,{signal})=>new Promise(resolve=>jobs.push({payload,signal,resolve}))});
  const ids=[];
  for(const ask of ['a','b','c'])ids.push(await q.add(sample,'ask',ask));
  await tick();assert.equal(jobs.length,2);
  assert.equal((await q.task(ids[2])).state,'queued');
  assert.equal(indicators(await q.list()).active,true);
  jobs[1].resolve({text:'2'});await tick();
  assert.equal(jobs.length,3);
  assert.equal(indicators(await q.list()).dot,true);
  jobs[0].resolve({text:'1'});jobs[2].resolve({text:'3'});await tick();
  assert.equal(indicators(await q.list()).active,false);
  await q.mark(ids[0]);await q.mark(ids[2]);assert.equal(indicators(await q.list()).dot,true);
  await q.mark(ids[1]);assert.equal(indicators(await q.list()).dot,false);
});
test('switching connection cannot send old queued content to a different service',async()=>{
  const q=browser(),jobs=[],other=[];
  q.setProvider({label:'one',request:()=>new Promise(resolve=>jobs.push(resolve))});
  for(const prompt of ['a','b','c'])await q.add(sample,'ask',prompt);
  await tick();
  q.setProvider({label:'two',request:async data=>{other.push(data);return {text:'wrong route'}}});
  for(const finish of jobs)finish({text:'ok'});
  await tick();
  assert.equal(other.length,0);
  assert.equal((await q.list()).find(t=>t.instruction==='c').state,'failed');
});
test('Reader API remains available after switching from a provider',async()=>{
  const q=browser(async (url,options)=>{
    assert.equal(url,'https://test.invalid/v1/tasks');
    assert.equal(options.credentials,'omit');
    assert.equal(JSON.parse(options.body).selection,sample.selection);
    return {status:200,json:async()=>({text:'API answer'})};
  });
  q.setProvider({label:'previous',request:()=>{throw Error('wrong route')}});
  q.configure('https://test.invalid',crypto.randomUUID());
  const id=await q.add(sample,'ask');await tick();
  assert.equal((await q.result(id)).text,'API answer');
});
const relay = (request,id='github:125#7') => ({id,label:'GitHub',textOnly:true,timeoutMs:1200000,request});
test('existing drafts require explicit approval, relay submission is remembered across refresh and only re-polled',async()=>{
  const stores={tasks:new Map(),results:new Map()},delays=[],calls=[];
  const q=browser(undefined,stores,(fn,ms)=>{delays.push(ms);return setTimeout(fn,ms)});
  // A pre-upgrade draft has no connection or retry fields.
  const id=await q.add(sample,'ask','How?');
  assert.equal((await q.task(id)).route,undefined);
  const dispatch=async(payload,{submitted,retry,onSubmitted})=>{
    calls.push([payload.id,retry,submitted]);
    if(!submitted){
      await onSubmitted();
      assert.equal(stores.tasks.get(id).submitted,true);
      throw new DOMException('Timeout','TimeoutError');
    }
    return {text:'result'};
  };
  q.setProvider(relay(dispatch));await tick();assert.equal(calls.length,0);
  await q.retry(id);await tick();
  assert.equal((await q.task(id)).state,'failed');
  assert.doesNotMatch((await q.task(id)).error,/计费|扣费|收费/);
  assert.deepEqual(delays,[1200000]);
  assert.equal((await q.task(id)).route,'github:125#7');
  const reopened=browser(undefined,stores);
  await reopened.list();
  reopened.setProvider(relay(dispatch));await tick();assert.equal(calls.length,1);
  await reopened.retry(id);await tick();
  assert.deepEqual(calls,[[id,false,false],[id,true,true]]);
  assert.equal((await reopened.result(id)).text,'result');
});
test('relay interruption before an acknowledgement requires manual retry and cannot switch to a different destination',async()=>{
  const calls=[];
  const q=browser(async()=>{calls.push('unwanted');throw Error()});
  const request=async(data,{retry,submitted})=>{
    calls.push({id:data.id,retry,submitted});
    if(!retry)throw Error('network interruption');
    return {text:'ok'};
  };
  q.setProvider(relay(request));
  const id=await q.add(sample,'ask','What?');await tick();
  assert.equal((await q.task(id)).state,'failed');
  q.configure('https://test.invalid',crypto.randomUUID());
  await assert.rejects(q.retry(id),/不匹配/);
  q.setProvider(relay(request,'github:125#8'));
  await assert.rejects(q.retry(id),/不匹配/);
  assert.equal(calls.length,1);
  q.setProvider(relay(request));await q.retry(id);await tick();
  assert.deepEqual(calls,[{id,retry:false,submitted:false},{id,retry:true,submitted:false}]);
});
test('text-only relay never receives images or provider tokens in the Reader token field',async()=>{
  const q=browser(),calls=[];
  for(const prefix of ['github_pat_','ghp_','ghs_','ghr_','gho_','ghu_','sk-']){
    assert.throws(()=>q.configure('https://test.invalid',prefix+'x'.repeat(40)),/专用口令/);
    assert.equal(q.connected,false);
  }
  const draft=await q.add(sample,'draw');
  q.setProvider(relay(async data=>{calls.push(data)}));
  await assert.rejects(q.retry(draft),/只支持文字/);
  await assert.rejects(q.add(sample,'draw'),/只支持文字/);
  assert.equal((await q.task(draft)).state,'draft');
  assert.equal(calls.length,0);
});
test('abandoned relay tasks stop with a non-billing warning and no automatic sends',async()=>{
  const ticket={id:'old',route:'github:9#2',state:'running',owner:'other',at:1,submitted:true,timeoutMs:1200000};
  const q=browser(undefined,{tasks:new Map([['old',ticket]]),results:new Map()});
  const [t]=await q.list();
  assert.equal(t.state,'failed');assert.equal(t.submitted,true);
  assert.doesNotMatch(t.error,/计费|扣费|收费/);
  assert.match(t.error,/只查询/);
});
test('standalone question requires no book, sends no other drafts, unlocks a private reply badge',async()=>{
  const q=browser(),calls=[];
  const previous=await q.add(sample,'ask','prior draft');
  const ask={standalone:true,title:'Direct question',selection:'What is the slope at x = 3?'};
  const id=await q.add(ask,'ask');
  q.setProvider({id:'github:14#5',label:'private test',textOnly:true,request:async data=>{calls.push(data);return {text:'6'}}});
  await tick();assert.equal(calls.length,0);
  assert.equal(await q.retry(id),true);await tick();
  assert.equal(calls.length,1);
  assert.deepEqual({...calls[0]},{id,action:'ask',selection:ask.selection,instruction:''});
  assert.equal((await q.task(previous)).state,'draft');
  assert.equal((await q.task(id)).anchor.standalone,true);
  assert.equal(indicators(await q.list()).dot,true);
  await assert.rejects(q.add({...ask,selection:'github_pat_'+'X'.repeat(35)},'ask'),/密钥/);
  assert.equal((await q.list()).length,2);
});
test('copy prompt skips optional blanks and respects user templates',()=>{
  const html=read('index.html');
  const block=html.match(/<script id="reader-question-prompt-script"[^>]*>([\s\S]+?)<\/script>/)[1];
  const render=(template,values={})=>{
    const window={},localStorage={getItem:()=>template?JSON.stringify({version:2,template}):null};
    runInNewContext(block,{window,localStorage,clearTimeout});
    return window.readerQuestionPrompt.build({sentence:'sample sentence',question:'Why?',limit:80,...values});
  };
  const compact=render(null);
  assert.match(compact,/Why\?/);assert.match(compact,/sample sentence/);
  assert.doesNotMatch(compact,/快写|小修补|草稿|{{/);
  assert.match(render(null,{quickDraft:'x = 7'}),/快写\nx = 7/);
  assert.equal(render('custom: {{question}} / {{quickDraft}}'),'custom: Why? / ');
});

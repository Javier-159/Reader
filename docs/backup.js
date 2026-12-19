/* Read-only review plus a separate, confirmed first import using the existing archive worker. */
(() => {
  'use strict';
  if (window !== window.top || new URLSearchParams(location.search).has('externalDataRecovery')) return;
  const get = id => document.getElementById(id);
  function node(tag, text) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    return element;
  }
  const groups = [
    ['shelf', '书目'], ['text', '正文与批注'], ['notes', '笔记、问题与归纳'], ['covers', '封面'],
    ['focus', '专注记录'], ['progress', '阅读位置'], ['figures', '正文插图'], ['images', '图库'],
    ['files', '论文附件'], ['audio', '录音与练习']
  ];
  const date = value => Number.isFinite(value) && value > 0 ? new Date(value).toLocaleString('zh-CN', {hour12: false}) : '未记录日期';
  const encode = new TextEncoder();
  const canonical = value => JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  async function digest(v) {
    const bytes = encode.encode(canonical(v));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  }
  const title = t => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  function readJSON(value) {
    if (value == null || value === '') return {};
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object') throw Error('这份存档中有无法识别的记录。');
    return parsed;
  }
  async function inspect(blob) {
    const {books, assets, savedAt, revision, reviewValues: values} = await window.readerExternalStorage.reviewCopy(blob);
    if (!values) throw Error('页面版本不一致，请保存后关闭所有 Reader 窗口，再打开原网址。');
    const rows = Object.fromEntries(groups.map(([id]) => [id, new Map()]));
    const referenced = new Set();
    const alerts = [];
    let latest = null, lastFocus = 0, work = 0;
    function put(group, key, signature, name) {
      const id = JSON.stringify(key);
      if (rows[group].has(id)) throw Error('发现重复编号，请核对原件。');
      rows[group].set(id, {signature, name: title(name)});
    }
    async function note(key, data, label) {
      if (data === null || data === undefined || data === '') return;
      put('notes', key, await digest(data), label);
      const at = Number(data.updatedAt || data.at || 0);
      if (at > (latest?.at || 0)) {
        latest = {at, label, preview: title(data.note || data.question || data.summary || data.insight || data.text)};
      }
    }
    async function visit(item, key, label) {
      if (!item || typeof item !== 'object') throw Error('无法识别章节记录。');
      if (++work % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      const content = String(item.content ?? '');
      if (content || item.exercises?.length || item.annotations || item.videoUrl) {
        put('text', key, await digest([label, content, item.annotations, item.exercises || [], item.videoUrl || '']), label);
      }
      for (const token of content.matchAll(/(?:^|[^\\])(?:\\\\)*\\readerfigure\s*\{(fig-[A-Za-z0-9._-]{1,120})\}/g)) referenced.add(token[1]);
      for (const [id, record] of Object.entries(item.focusStudy || {})) await note([...key, 'focusStudy', id], record, label);
      for (const field of ['readingSummary', 'notes', 'note']) await note([...key, field], item[field], label);
      for (const field of ['sections', 'subsections', 'pendingIssues']) {
        if (!Array.isArray(item[field])) continue;
        for (const [i, child] of item[field].entries()) {
          await visit(child, [...key, field, child?.id ?? i], label + ' / ' + (title(child?.title) || (i + 1)));
        }
      }
    }
    for (const book of books) {
      const id = String(book.id), label = title(book.title) || '未命名';
      put('shelf', id, await digest([book.title, book.shelf || '', book.readingKind || '']), label);
      if (book.coverData) {
        put('covers', id, await digest(book.coverData), label);
        if (!/^data:image\//i.test(book.coverData)) alerts.push('需手动检查外部封面 · ' + label);
      }
      await visit(book, [id], label);
    }
    for (const k of ['VisualLexiconFocusStudyScratchV1', 'VisualLexiconSectionSummaryDraftsV1']) {
      for (const [key, data] of Object.entries(readJSON(values[k]))) await note([k, key], data, '草稿');
    }
    const wallet = readJSON(values.VisualLexiconRewardsV2);
    for (const [key, a] of Object.entries(wallet.awards || {})) {
      if (!['activeFocus', 'shortPhoneFocus', 'reviewFocus'].includes(a?.kind)) continue;
      put('focus', key, await digest(a), date(a.at));
      lastFocus = Math.max(lastFocus, Number(a.at) || 0);
    }
    for (const [k, v] of Object.entries(values)) {
      if (!k.startsWith('ReaderLocalReadingPositionV1:') || !v) continue;
      const mark = readJSON(v);
      put('progress', k, await digest(mark), date(mark.at));
    }
    for (const [store, records] of Object.entries(assets)) {
      if (store === 'assets') continue; // PDF font cache
      const category = ['figures', 'images', 'files'].includes(store) ? store : 'audio';
      for (const {k, sha} of records) {
        put(category, [store, k], sha, k);
        if (store === 'figures') referenced.delete(k);
      }
    }
    if (referenced.size) alerts.push('正文引用的 ' + referenced.size + ' 张插图缺少附件，请保留原文件。');
    return {rows, latest, lastFocus, savedAt, alerts, revision};
  }
  function report(from, local, name) {
    const result = node('section');
    result.id = 'readerMigrationReport';
    result.style.cssText = 'font-size:13px;line-height:1.65;overflow-wrap:anywhere;color:#24445f;margin:8px 0 0';
    result.append(node('strong', name + ' · ' + date(from.savedAt)));
    const table = node('table');
    table.style.cssText = 'width:100%;text-align:right;font-size:inherit;margin:8px 0;border-collapse:collapse;font-variant-numeric:tabular-nums';
    const header = table.createTHead().insertRow();
    for (const label of ['核对项目', '原件', '本机', '结果']) header.append(node('th', label));
    header.cells[0].style.textAlign = 'left';
    const tbody = table.createTBody();
    const differences = [];
    const problems = [...from.alerts.map(a => '原件 · ' + a), ...local.alerts.map(a => '本机 · ' + a)];
    for (const [id, label] of groups) {
      const a = from.rows[id], b = local.rows[id];
      const lost = [], changed = [];
      for (const [key, record] of a) {
        if (!b.has(key)) lost.push(record.name);
        else if (b.get(key).signature !== record.signature) changed.push(record.name);
      }
      const extra = b.size - a.size + lost.length;
      const tr = tbody.insertRow();
      tr.style.borderTop = '1px solid #dce7ef';
      const status = [lost.length && '缺 ' + lost.length, changed.length && '不同 ' + changed.length, extra && '多 ' + extra].filter(Boolean).join(' · ');
      for (const value of [label, a.size, b.size, status || (a.size ? '一致' : '—')]) tr.insertCell().textContent = value;
      tr.cells[0].style.textAlign = 'left';
      tr.cells[3].style.color = status ? '#91471c' : '#196350';
      if (status) differences.push(label + ' · ' + status + ' ' + [...lost, ...changed].slice(0, 3).join('、'));
    }
    result.append(table);
    for (const [label, data] of [['原件', from], ['本机', local]]) {
      if (data.latest) {
        const {at, label: section, preview} = data.latest;
        result.append(node('div', label + '最新笔记　' + date(at) + ' · ' + section + (preview ? ' · ' + preview : '')));
      }
      if (data.lastFocus) result.append(node('div', label + '最近专注　' + date(data.lastFocus)));
    }
    for (const issue of problems) result.append(node('div', issue));
    if (differences.length) {
      const detail = node('details');
      detail.append(node('summary', '查看差异'));
      for (const line of differences) detail.append(node('div', line));
      result.append(detail);
    }
    const ok = !differences.length && !problems.length && from.rows.shelf.size > 0;
    result.dataset.match = String(ok);
    result.append(node('strong', ok ? '所列记录一致，请抽查最新笔记并打开一张图和一段录音。' :
      !local.rows.shelf.size && from.rows.shelf.size ? '本机书架为空。请先核对原件，再从「历史版本与完整导入」导入，随后重选同一文件复查。' :
      '请保留原件，核实差异后再操作。'));
    result.append(node('div', '仅核对当前版本中已保存的记录。外部链接、视频源文件和文件夹权限需另行检查。'));
    return result;
  }
  // Keep only grouped counts and digests in this tab across the restore navigation.
  async function receipt(data) {
    const entries = await Promise.all(groups.map(async ([id]) => {
      const list = Array.from(data.rows[id], ([key, row]) => [key, row.signature]);
      list.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      return [id, {count: list.length, hash: await digest(list)}];
    }));
    return Object.fromEntries(entries);
  }
  function totals(data) {
    const r = data.rows;
    return '书目 ' + r.shelf.size + ' 本　封面 ' + r.covers.size + ' 张\n专注 ' + r.focus.size +
      ' 条　笔记、问题与归纳 ' + r.notes.size + ' 条\n阅读位置 ' + r.progress.size + ' 处　正文插图 ' + r.figures.size + ' 张';
  }
  async function checkLocal(safety) {
    const current = await inspect(safety);
    const read = key => readJSON(window.readerDurableMemory.externalValue(key));
    const wallet = read('VisualLexiconRewardsV2'), plans = read('VisualLexiconDailyPlanV1');
    const items = [wallet.awards, wallet.redemptions, read('VisualLexiconReaderCoinsV1').entries, plans.plans, plans.weeklyPlans];
    if (groups.some(([id]) => current.rows[id].size) || items.some(v => v && Object.keys(v).length))
      throw Error('网页版已有记录。为防止覆盖，请先在「文件夹备份」下载本机数据文件，再用「核对迁移」比较。');
  }
  function installFirstImport() {
    const store = window.readerExternalStorage;
    const dialog = node('dialog');
    dialog.id = 'readerFirstImportDialog';
    dialog.setAttribute('aria-labelledby', 'readerFirstImportTitle');
    dialog.style.cssText = 'width:min(420px,89vw);max-height:85vh;box-sizing:border-box;border:1px solid #d8e4ec;border-radius:17px;padding:24px;background:#fff;color:#243f56;box-shadow:0 12px 56px #142e4940;font:14px/1.7 system-ui';
    const title = node('h2', '从备份导入');
    title.id = 'readerFirstImportTitle';
    title.style.cssText = 'margin:0 0 10px;font:600 19px/1.4 system-ui;color:inherit';
    const status = node('div');
    status.setAttribute('role', 'status');
    status.style.cssText = 'white-space:pre-line;overflow-wrap:anywhere';
    const picker = node('input');
    picker.type = 'file'; picker.accept = '.readerdata'; picker.hidden = true;
    const actions = node('div');
    actions.style.cssText = 'margin-top:18px;display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap';
    const choose = node('button', '选择备份文件'), close = node('button', '返回书架');
    for (const b of [close, choose]) {
      b.type = 'button';
      b.style.cssText = 'font:500 14px/1.5 system-ui;cursor:pointer;padding:9px 16px;border-radius:9px;border:0;background:#eff4f7;color:#26455f';
    }
    choose.style.background = '#245e90'; choose.style.color = '#fff';
    actions.append(close, choose); dialog.append(title, status, picker, actions); document.body.append(dialog);
    let busy = false;
    const show = (heading, message, canPick) => {
      title.textContent = heading;
      status.textContent = message;
      choose.hidden = !canPick; choose.style.display = canPick ? '' : 'none';
      close.disabled = busy;
      if (!dialog.open) dialog.showModal();
    };
    const ready = async () => {
      await window.readerDurableMemory.ready;
      if (!window.readerMemoryLoaded) await new Promise(resolve => document.addEventListener('reader:memory-loaded', resolve, {once: true}));
      await store.ready();
      if (!store.getConnection().writable) throw Error('本机快照尚未就绪。请检查「文件夹备份」里的保存状态。');
    };
    const open = autoPick => {
      if (busy) return;
      show('从备份导入', '选择一份完整的 .readerdata 存档，无需重新导出。文件只在本机读取。\n\n先核对书目、封面、专注和笔记数量，确认后再导入空书架。', true);
      if (autoPick) picker.click();
    };
    close.onclick = () => dialog.close();
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    choose.onclick = () => picker.click();
    picker.onchange = async () => {
      const file = picker.files[0]; picker.value = '';
      if (busy || !file || !dialog.open) return;
      busy = true;
      show('正在核对备份', '正在本机读取存档，请保持页面打开。', false);
      try {
        await ready();
        const from = await inspect(file);
        if (!from.rows.shelf.size) throw Error('这份存档的当前版本没有书目，请换一份完整备份。');
        const summary = [file.name + ' · ' + date(from.savedAt), totals(from),
          from.lastFocus && '最近专注　' + date(from.lastFocus),
          from.latest && '最近笔记　' + date(from.latest.at),
          ...from.alerts.slice(0, 3), '若数量偏少或日期不对，请取消并换一份备份。'].filter(Boolean).join('\n');
        const expected = await receipt(from);
        status.textContent = '正在保护本机记录。请核对确认框中的数量和时间。';
        const accepted = await store.importEmpty(file, {
          revision: from.revision, summary, checkLocal, receipt: expected, active: () => dialog.open
        });
        if (accepted) { status.textContent = '正在导入，页面将自动重载并核对。'; return; }
        busy = false;
        show('已取消导入', '原存档和当前书架均保留。', true);
      } catch (error) {
        busy = false;
        show('未导入', error.message + '\n原文件未改动。', true);
      }
    };
    window.readerFirstImport = () => open(true);
    async function route() {
      if (busy || !['#import', '#reader-import-check'].includes(location.hash)) return;
      const verify = location.hash === '#reader-import-check';
      history.replaceState(history.state, '', location.pathname + location.search);
      if (!verify) { open(false); return; }
      busy = true;
      show('正在复查', '正在比对恢复后的书架与导入前记录的原件摘要。', false);
      try {
        const expected = JSON.parse(sessionStorage.getItem('reader-first-import-v1'));
        if (!expected?.shelf?.count) throw Error('未找到原件摘要。');
        await ready();
        const local = await inspect(await store.reviewCurrent()), actual = await receipt(local);
        const diff = groups.filter(([id]) => expected[id]?.hash !== actual[id].hash).map(([id,label]) => {
          const a = expected[id]?.count, b = actual[id].count;
          return label + (a === b ? '（数量相同，内容有变化）' : '（原件 ' + a + '，本机 ' + b + '）');
        });
        const checks = [...diff, ...local.alerts];
        busy = false;
        show(checks.length ? '已导入，请检查差异' : '已导入，所列记录一致',
          totals(local) + '\n\n' + (checks.length ? '请保留原件，使用「核对迁移」检查以下项目。\n' + checks.join('、') :
          '请抽查最近的笔记、专注时间与封面。原文件已保留。'), false);
      } catch (error) {
        busy = false;
        show('自动复查未完成', error.message + '\n请保留原文件，使用「文件夹备份 → 核对迁移」复查，先别重复导入。', false);
      } finally {
        try { sessionStorage.removeItem('reader-first-import-v1'); } catch {}
      }
    }
    Promise.resolve(window.readerStartup?.painted).then(route);
    window.addEventListener('hashchange', route);
  }

  // A repair is a selective merge; no full restore or external destination is used.
  const thinkingKey = 'independent-thinking-daily-v1';
  function dayCounts(data, today) {
    const days = new Map();
    function take(d,n) {
      if (!/^\d{4}-\d\d-\d\d$/.test(d) || d > today || !Number.isSafeInteger(n) || n < 0) return;
      const t = Date.parse(d);
      if (Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === d) { if(n) days.set(d,n); else days.delete(d); }
    }
    for (const [d,n] of Object.entries(data?.history || {})) take(d,n);
    if (data?.date && (data.count || days.has(data.date))) take(data.date,data.count);
    return days;
  }
  function thinkingPlan(sources) {
    const today = window.readerTaskClock.day(Date.now());
    const raw = window.readerDurableMemory.externalValue(thinkingKey);
    const local = readJSON(raw), here = dayCounts(local,today), incoming = new Map();
    if (Array.isArray(local) || (local.history != null && (typeof local.history !== 'object' || Array.isArray(local.history)))) throw Error('本机推导记录格式异常，请保留存档。');
    // A daily counter is a snapshot, not a list of new sessions. Never sum copies.
    for (const source of sources) for (const [day,n] of dayCounts(source.thinking,today)) {
      if (n > (incoming.get(day) || 0)) incoming.set(day,n);
    }
    const updates = [...incoming].filter(([d]) => !here.get(d));
    return {here,updates,incoming,today};
  }
  async function applyThinking(plan) {
    if (!plan.updates.length) return;
    const count = await window.readerThinkingProgress.fillMissing(Object.fromEntries(plan.updates));
    if (count !== plan.updates.length) throw Error('推导记录在检查后发生变化，请重新核对。');
  }
  function planRepair(sources) {
    const ordered = [...sources].sort((a,b) => (b.savedAt||0)-(a.savedAt||0));
    const covers = [], awards = Object.create(null), transfers = Object.create(null);
    const localAwards = readJSON(window.readerDurableMemory.externalValue('VisualLexiconRewardsV2')).awards || {};
    for (const s of ordered) {
      for (const c of s.covers || []) covers.push(c);
      if (s.wallet?.version !== 2) continue;
      for (const [key,row] of Object.entries(s.wallet.awards || {})) {
        if (!/^(active-focus|active-focus-short|review-focus):[a-zA-Z0-9_-]{1,100}$/.test(key) || Object.hasOwn(awards,key)) continue;
        awards[key] = row;
        if (!Object.hasOwn(localAwards,key) && s.wallet.focusTagTransfers?.[key]) transfers[key] = s.wallet.focusTagTransfers[key];
      }
    }
    const wallet = {version:2,awards,focusTagTransfers:transfers};
    const cover = window.readerCoverRepair.preview(covers);
    const focus = window.readerFocusRepair.preview(wallet);
    const thinking = thinkingPlan(ordered);
    return {covers,wallet,cover,focus,thinking,possible:cover.add+focus.add+thinking.updates.length};
  }
  async function verifyProfileRepair(store, before, plan) {
    if (!await store.manual(true)) throw Error('本机快照尚未写完，请稍后重新核对。');
    const [after] = await store.profileVersions(await store.profileArchive(),true);
    if (!before?.textHash || after.textHash !== before.textHash || after.books !== before.books)
      throw Error('书目或章节与修复前不同，请保留修复前副本并检查。');
    const images = new Map(after.covers.map(c=>[String(c.id),c.coverData]));
    if (images.size !== before.covers.length + plan.cover.add ||
        before.covers.some(c=>images.get(String(c.id)) !== c.coverData)) throw Error('封面复查不一致。');
    const old = before.wallet?.awards || {}, awards = after.wallet?.awards || {};
    const additions = Object.entries(awards).filter(([k,v])=>!Object.hasOwn(old,k) && v?.restoredFocus);
    if (additions.length !== plan.focus.add ||
        additions.some(([k,v])=>v.points !== 0 || plan.wallet.awards[k]?.focus?.startedAt !== v.focus?.startedAt) ||
        Object.keys(old).some(k=>old[k]?.focus && canonical(old[k]) !== canonical(awards[k])))
      throw Error('专注记录复查不一致。');
    const days = dayCounts(after.thinking,plan.thinking.today);
    if ([...new Map([...plan.thinking.here,...plan.thinking.updates])].some(([day,n])=>n && days.get(day)!==n))
      throw Error('推导记录复查不一致。');
  }
  async function writeRepair(store, plan, tell) {
    if (!store.getConnection().writable) throw Error('请等待本机保存就绪。');
    const memory = window.readerDurableMemory;
    const saved = await memory.saveAll();
    if (saved.draftWarnings?.length || memory.health?.().pending) throw Error('仍有未保存的内容，请先完成保存。');
    tell('正在保留并回读本机修复前副本…');
    const blob = await store.reviewCurrent();
    const copy = await store.saveRepairCopy(blob);
    if (!copy?.size || copy.size !== blob.size) throw Error('无法保留修复前副本，未开始补回。');
    const [before] = await store.profileVersions(copy,true);
    if (!before?.textHash || before.books !== saved.books) throw Error('修复前副本未通过书目校验。');
    tell('正在补回缺项，请勿关闭此页…');
    if (plan.cover.add) await window.readerCoverRepair.apply(plan.covers,plan.cover);
    if (plan.focus.add) await window.readerFocusRepair.apply(plan.wallet,plan.focus);
    await applyThinking(plan.thinking);
    await memory.saveAll();
    if (plan.cover.add) store.noteKey('VisualLexiconReadingMemoryV1');
    if (plan.focus.add) store.noteKey('VisualLexiconRewardsV2');
    if (plan.thinking.updates.length) store.noteKey(thinkingKey);
    tell('正在核对已写入的书目、章节、封面和记录…');
    await verifyProfileRepair(store,before,plan);
  }
  function installRepair() {
    const store = window.readerExternalStorage;
    if (!store.profileVersions || !store.profileArchive || !store.saveRepairCopy || !store.lastRepairCopy) return;
    const dialog = node('dialog');
    dialog.id = 'readerRepairDialog';
    dialog.setAttribute('aria-labelledby','readerRepairTitle');
    dialog.style.cssText = 'box-sizing:border-box;width:min(650px,94vw);max-height:86vh;overflow:auto;background:white;color:#243f56;border:1px solid #d8e4ec;border-radius:17px;padding:22px;box-shadow:0 12px 56px #142e4940;font:14px/1.65 system-ui';
    const title = node('h2','补回封面与专注'); title.id = 'readerRepairTitle';
    title.style.cssText = 'font:600 19px/1.4 system-ui;margin:0 0 8px;color:inherit';
    const status = node('div'); status.setAttribute('role','status');status.style.whiteSpace = 'pre-line';
    const list = node('div'), controls = node('div'), summary = node('div'), result = node('div');
    list.style.cssText = 'max-height:34vh;overflow-y:auto;overscroll-behavior:contain;margin-bottom:10px';
    const picker = node('input'); picker.type = 'file'; picker.hidden = true; picker.accept = '.readerdata'; picker.multiple = true;
    controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:14px';
    summary.style.cssText = 'background:#edf5fa;padding:10px 12px;border-radius:9px;margin:10px 0;white-space:pre-line';
    result.style.cssText = 'font-size:13px;color:#885819;overflow-wrap:anywhere;white-space:pre-line';
    function btn(label, primary=false) {
      const b = node('button',label); b.type = 'button';
      b.style.cssText = 'font:500 14px/1.5 system-ui;cursor:pointer;border:0;padding:8px 12px;border-radius:8px;background:#eef3f7;color:#31495c';
      if (primary) { b.style.background='#245e90'; b.style.color='#fff'; }
      return b;
    }
    const select = btn('选择旧备份（可多选）'), save = btn('下载上次修复前副本'), apply = btn('确认补回',true), close = btn('关闭');
    controls.append(select,save,close,apply);
    dialog.append(title,node('div','只补缺失项，不替换书架或笔记，不重复计分。扫描和修复都在本机完成。'),summary,list,status,result,controls,picker);
    document.body.append(dialog);
    const start = btn('补回封面与专注');
    start.id = 'readerRepairStart';start.className='calm-button';
    start.style.cssText = 'width:100%;font:500 13px/1.4 system-ui;cursor:pointer;padding:7px 10px;border-radius:8px;background:#f5f9fc;color:#275175;border:1px solid #d7e2ed';
    const mount = () => {
      const host = get('readerShelfDeviceActions');
      if (host && !host.contains(start)) host.append(start);
    };
    mount();document.addEventListener('reader:shelf-opened',mount);
    let sources=[], plan=null, busy=false, writing=false, run=0;
    const tell = message=>status.textContent=message;
    function lock(value) {
      busy=value;
      select.disabled=apply.disabled=save.disabled=value;
      list.inert=value;
      close.disabled=writing;
    }
    const describe = p=>'封面 '+p.cover.add+' 张，专注 '+p.focus.add+' 条，3 分钟推导 '+p.thinking.updates.length+' 天';
    function calculate() {
      const picked = sources.filter(s=>s.check.checked);
      plan = planRepair(picked);
      const {cover,focus,thinking}=plan;
      summary.textContent='本机现有封面 '+cover.current+' 张，专注 '+focus.current+' 条，推导 '+[...thinking.here.values()].filter(Boolean).length+' 天。\n可补回　'+describe(plan);
      apply.hidden=!plan.possible;
      const skip=cover.conflicts+focus.conflicts+cover.invalid+focus.invalid;
      tell((plan.possible?'核对数量后点「确认补回」。':sources.length && !picked.length && sources.some(s=>s.possible)?'请选择要补回的版本。':'没有可补回的记录。请选旧版的其他完整 .readerdata 备份。')+
        (skip?'\n已跳过 '+skip+' 项冲突、不匹配或无效记录。不同封面冲突时可只勾选一份来源。':''));
    }
    function draw() {
      list.replaceChildren();
      if(sources.length)list.append(node('small','勾选需要的版本。每行显示来源总数及单独可补数量，合并时去重。同一专注编号取较新记录，推导按天取最大值。'));
      for (const s of sources) {
        const line=node('label'), info=node('span'), check=node('input');
        line.style.cssText='display:flex;align-items:flex-start;gap:9px;margin:5px 0;padding:7px 0;border-bottom:1px solid #e4edf4;overflow-wrap:anywhere;cursor:pointer';
        check.type='checkbox';check.checked=s.selected;check.style.cssText='width:16px;height:16px;margin:3px 0;flex:none';
        s.check=check;
        check.onchange=()=>{s.selected=check.checked;calculate();};
        info.append(node('strong',s.name),node('br'),node('small',s.label));
        line.append(check,info);list.append(line);
      }
      calculate();
    }
    const reset=()=>{run++;plan=null;sources=[];list.replaceChildren();lock(false);};
    dialog.oncancel=e=>{if(writing)e.preventDefault();};
    dialog.onclose=reset;close.onclick=()=>dialog.close();
    async function scan(files, restoredFile) {
      if (busy || writing) return;
      const job=++run;
      lock(true);apply.hidden=true;summary.textContent='正在核对本机书架…';
      tell('只读检查中，尚未写入。');result.textContent='';
      const problems=[];
      const add=(prefix,rows)=>{
        for(const raw of rows) {
          const s={...raw,name:prefix+raw.name};
          const p=planRepair([s]);
          const total='封面 '+p.cover.incoming+' 张，专注 '+p.focus.incoming+' 条，推导 '+p.thinking.incoming.size+' 天';
          if (!p.possible && !p.cover.incoming && !p.focus.incoming && !p.thinking.incoming.size && !p.focus.invalid && !p.cover.invalid) continue;
          const details=(p.focus.invalid||p.cover.invalid)?' · '+(p.focus.invalid+p.cover.invalid)+' 项无效':'';
          sources.push({...s,possible:p.possible,selected:Boolean(p.possible),label:date(s.savedAt)+' · '+total+'。可补 '+describe(p)+details+
            (p.focus.latest?'。最近专注 '+date(p.focus.latest):'')});
        }
      };
      try {
        await window.readerDurableMemory.ready;
        if (!window.readerMemoryLoaded) await new Promise(resolve=>document.addEventListener('reader:memory-loaded',resolve,{once:true}));
        await store.ready();
        if(job!==run)return;
        save.hidden=!(await store.lastRepairCopy());
        if(job!==run)return;
        if (restoredFile) {
          try {
            const rows=await store.profileVersions(restoredFile);
            if(job!==run)return;
            add('刚才的书架存档 · ',rows);
          } catch {problems.push('刚才的书架存档无法再读取，可选原文件重试。')}
        }
        if (files) {
          for(const f of files) {
            tell('正在本机检查 '+f.name+' 及历史版本…');
            const n=sources.length;
            try { const rows=await store.profileVersions(f);if(job!==run)return;add(f.name+' · ',rows);if(n===sources.length)problems.push(f.name+' 未找到封面、专注或推导记录。'); }
            catch(e){problems.push(f.name+' · '+e.message);}
          }
        } else {
          try{const rows=await window.readerCoverRepair.local();if(job!==run)return;add('本机 · ',rows);}catch(e){problems.push(e.message);}
          try{const blob=await store.profileArchive();if(blob?.size){const rows=await store.profileVersions(blob);if(job!==run)return;add('网页快照 · ',rows);}}catch(e){problems.push(e.message);}
          try{
            const found=await window.readerFolderBackup?.recoveryCandidates();
            if(job!==run)return;
            if(found?.status&&!found.files.length&&window.readerFolderBackup?.status().connected)problems.push(found.status);
            // The newest copy and one earlier generation are normally sufficient.
            // Avoid materializing a whole directory of images at once.
            for(const f of (found?.files||[]).slice(0,2)){
              if(restoredFile?.name===f.name&&restoredFile.size===f.size&&restoredFile.lastModified===f.lastModified)continue;
              tell('正在检查 Reader-Web 中的 '+f.name+'…');
              try{const rows=await store.profileVersions(f);if(job!==run)return;add(f.name+' · ',rows)}
              catch{problems.push(f.name+' 未能读取。')}
            }
          }catch{problems.push('暂时无法读取已有备份文件夹。')}
        }
        if(job!==run)return;
        result.textContent=problems.join('\n');draw();
      } catch(e) {
        if(job===run){plan=null;apply.hidden=true;summary.textContent='未完成检查';tell(e.message);}
      } finally {if(job===run)lock(false);}
    }
    function open(restoredFile) {
      if (dialog.open)return;
      reset();dialog.showModal();void scan(null,restoredFile);
    }
    start.onclick=()=>open();
    // Offer the same local file again without persisting a new directory grant.
    window.readerCheckRecoveredProfile=file=>open(file instanceof Blob?file:null);
    function route() {
      if (location.hash!=='#repair')return;
      history.replaceState(history.state,'',location.pathname+location.search); open();
    }
    Promise.resolve(window.readerStartup?.painted).then(route);
    window.addEventListener('hashchange',route);
    select.onclick=()=>picker.click();
    picker.onchange=()=>{const files=[...picker.files];picker.value='';if(files.length)void scan(files);};
    save.onclick=async()=>{
      try {
        const blob=await store.lastRepairCopy();
        if(!blob)throw Error('没有可下载的修复前副本。');
        const link=node('a');link.href=URL.createObjectURL(blob);link.download='Reader-Before-Repair.readerdata';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      }catch(e){tell(e.message);}
    };
    apply.onclick=async()=>{
      if(!plan?.possible || busy || writing)return;
      if(!confirm('确认只补回'+describe(plan)+'？\n请先关闭其他 Reader 标签页。会保留本次修复前的本机副本。若要保留上次的副本，请先取消并下载。'))return;
      writing=true;lock(true);
      const selected=plan;
      const perform=()=>writeRepair(store,selected,tell);
      try{
        if(navigator.locks?.request)await navigator.locks.request('reader:profile-repair',perform);else await perform();
        summary.textContent='补回并复查完成　'+describe(selected);
        tell('原文件已保留。请抽查书架封面与专注日历。');
      }catch(e){summary.textContent='未完成全部修复或复查';tell(e.message+'\n部分项目可能已补回。请保留原件并重新检查。');}
      finally{
        writing=false;reset();result.textContent='';save.hidden=false;apply.hidden=true;
      }
    };
  }

  function install() {
    const panel = get('readerStoragePanel');
    const action = get('readerInspectBackup');
    if (!panel || !action || !window.readerExternalStorage?.reviewCopy) return false;
    if (get('readerAuditOpen')) return true;
    if (window.readerExternalStorage.getConnection?.().mode === 'browser') installRepair();
    if (window.readerExternalStorage.importEmpty && window.readerExternalStorage.getConnection().mode === 'browser') installFirstImport();
    const button = node('button', '核对迁移');
    button.id = 'readerAuditOpen';
    button.type = 'button';
    button.title = '导入前后选择同一份 .readerdata，仅在本机按内容比对';
    const file = node('input');
    file.type = 'file';
    file.accept = '.readerdata';
    file.id = 'readerAuditFile';
    file.hidden = true;
    const out = node('div');
    out.setAttribute('role', 'status');
    out.hidden = true;
    action.after(button);
    action.parentElement.after(out, file);
    let generation = 0;
    get('readerBackupDialog').addEventListener('close', () => {
      generation++;
      out.replaceChildren();
      out.hidden = true;
      button.disabled = false;
    });
    button.onclick = () => file.click();
    file.onchange = async () => {
      const source = file.files[0];
      file.value = '';
      if (!source) return;
      const epoch = ++generation;
      out.hidden = false;
      button.disabled = true;
      out.textContent = '正在本机核对原件中的书目、笔记、封面、专注和附件。未导入。';
      try {
        await window.readerDurableMemory.ready;
        const from = await inspect(source);
        if (epoch !== generation) return;
        out.textContent = '正在比对浏览器中已保存的记录…';
        const local = await inspect(await window.readerExternalStorage.reviewCurrent());
        if (epoch === generation) out.replaceChildren(report(from, local, source.name));
      } catch (error) {
        if (epoch === generation) out.textContent = '未完成核对，原件和本机记录保留。' + error.message;
      } finally {
        if (epoch === generation) button.disabled = false;
      }
    };
    return true;
  }
  if (!install()) {
    const observer = new MutationObserver(() => { if (install()) observer.disconnect(); });
    observer.observe(document.body, {childList: true, subtree: true});
    window.addEventListener('load', () => setTimeout(() => observer.disconnect(), 12000), {once: true});
  }
})();

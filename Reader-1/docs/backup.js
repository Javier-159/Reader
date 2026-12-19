/* Read-only migration review. Reuse the original Reader archive worker and folder writer. */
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
    const {books, assets, savedAt, reviewValues: values} = await window.readerExternalStorage.reviewCopy(blob);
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
    return {rows, latest, lastFocus, savedAt, alerts};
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
  function install() {
    const panel = get('readerStoragePanel');
    const action = get('readerInspectBackup');
    if (!panel || !action || !window.readerExternalStorage?.reviewCopy) return false;
    if (get('readerAuditOpen')) return true;
    const guide = get('odGuide');
    if (guide) guide.textContent = '在 D 盘新建并选择 D:\\Reader-Web 专用文件夹。请在系统窗口核对盘符，避开旧版工作目录。仅新增副本，保留旧文件。';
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

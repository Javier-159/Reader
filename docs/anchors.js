/* Reader task anchors. The original Reader owns the document, edit journal,
 * cursor/source map, undo stack and figure database. No copies of a chapter
 * or of neighbouring paragraphs are persisted in a task. */
(() => {
  'use strict';
  if (window.ReaderAnchors) return;
  const byId = id => document.getElementById(id);
  const strip = () => byId('visualStrip');
  const element = n => n?.nodeType === Node.ELEMENT_NODE ? n : n?.parentElement;
  const exclude = '.annotation-note,.reader-figure,.reader-inline-table,.lyx-live,' +
    '[data-lyx-editing="1"],[data-reader-paragraph-folded],[data-reader-sentence-hidden]';
  const changed = '原文或选区已变化，已停止定位和写入。仍可查看原选区和结果。';
  const wrong = '请先点「定位原文」，回到任务所属的文章和小节。';
  const stale = () => { throw Error(changed); };
  const source = () => byId('sentenceInput').value;
  const id = item => String(item?.id ?? '');
  const scope = ({book, section, subsection}) => ({
    bookId: id(book), sectionId: id(subsection || section || book),
    chapterId: id(section), subsectionId: id(subsection)
  });
  function current() {
    if (!window.readerMemoryLoaded || !state.memoryBookOpen || byId('calmShelfDialog')?.open ||
        byId('readerBookReviewDialog')?.open || !strip() || strip().classList.contains('reader-copy-active')) return null;
    const nodes = selectedMemoryNodes();
    return nodes.book ? {...nodes, node: nodes.subsection || nodes.section || nodes.book} : null;
  }
  function same(a, nodes) {
    if (!a || !nodes) return false;
    const s = scope(nodes);
    return Object.keys(s).every(k => s[k] === a[k]);
  }

  // A synchronous change detector, not an identity or authentication token.
  // Compare the actual selected string as well. Never search for matching text
  // elsewhere, even when the rest of the chapter appears almost unchanged.
  function version(s) {
    let h = 2166136261, k = 5381;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h = Math.imul(h ^ c, 16777619);
      k = Math.imul(k, 33) ^ c;
    }
    return [s.length, h >>> 0, k >>> 0].join('.');
  }
  function excerpt(raw) {
    // A drag across two paragraphs can straddle invisible notes or attachments.
    // Strip entire objects, never their labels alone. Reject malformed tokens.
    const privateSpans = [...findAnnotationRanges(raw), ...findReaderFigureRanges(raw),
      ...findReaderTableRanges(raw), ...documentStructures(raw).filter(item => item.kind === 'hidden')];
    let out = '', offset = 0;
    for (const {start, end} of privateSpans.sort((a,b) => a.start - b.start)) {
      if (start >= offset) out += raw.slice(offset, start) + ' ';
      offset = Math.max(offset, end);
    }
    out += raw.slice(offset);
    if (/\\(?:note|readerfigure|readerimage|readertable|readerflowchart)\b|@b64:|data:[\w.+-]+\/[\w.+-]+[^,\s]*;base64,/i.test(out)) return '';
    return out.trim();
  }
  function mappedFormula(slot, text) {
    const token = mathOriginalTokenFromSlot(slot);
    const start = readerBoundarySource(slot, 0, 'start');
    if (Number.isInteger(start) && token && text.slice(start, start + token.length) === token)
      return {start, end:start + token.length};
    // Aligned displays and wrappers can have a separate outer source offset.
    // Only use the ordinal if every matching slot in this row has a source.
    const row = slot.closest('.sentence-row');
    const map = state.sentenceGroups[Number(row?.dataset.sentenceIndex)]?.sourceMap;
    if (!map?.length || !token) return null;
    const matches = findExplicitMathRanges(text).filter(([a,b]) =>
      a >= map[0] && b <= map.at(-1) && text.slice(a,b) === token);
    const siblings = [...row.querySelectorAll('.math-slot')].filter(s =>
      !s.closest(exclude) && mathOriginalTokenFromSlot(s) === token);
    const pos = matches[siblings.indexOf(slot)];
    return pos && siblings.length === matches.length ? {start:pos[0], end:pos[1]} : null;
  }
  function makeAnchor(nodes, text, start, end, selected = null) {
    if (!Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end > text.length || start >= end || end - start > 100000) return null;
    const part = text.slice(start, end);
    start += part.length - part.trimStart().length;
    end -= part.length - part.trimEnd().length;
    if (start >= end) return null;
    const raw = text.slice(start,end);
    const selection = excerpt(selected ?? raw);
    if (!selection) return null;
    return {
      ...scope(nodes), title:nodes.book.title || '未命名读物',
      section:[nodes.section?.title, nodes.subsection?.title].filter(Boolean).join(' / ') || '正文',
      start, end, selection, revision:version(text), fragment:version(raw),
      partial:selected != null && selected !== raw, replaceable:selection === raw
    };
  }
  function capture(range) {
    const nodes = current(), root = strip();
    if (!nodes || !range || range.collapsed || !root.contains(range.startContainer) ||
        !root.contains(range.endContainer)) return null;
    const first = element(range.startContainer), last = element(range.endContainer);
    if (first?.closest(exclude) || last?.closest(exclude)) return null;
    // A collapsed paragraph or sentence between the drag endpoints may
    // still occupy a source span, even though the user cannot see it.
    const container = element(range.commonAncestorContainer);
    for (const hidden of container.querySelectorAll('[data-reader-paragraph-folded],[data-reader-sentence-hidden],.lyx-live'))
      if (range.intersectsNode(hidden)) return null;
    if (flushEditableReaderSave(true) === false) return null;
    const text = source();
    if (!text || text !== readerRenderedSource || !readerSourcesMatch(nodes.node.content, text)) return null;
    const startSlot = first?.closest('.math-slot'), endSlot = last?.closest('.math-slot');
    const span = getReaderSelectionSource(range);
    if (!span || span.snapshot !== text || span.owner !== id(nodes.node)) return null;
    let {start,end} = span;
    let selected = null;
    if (startSlot || endSlot) {
      const left = startSlot && mappedFormula(startSlot, text);
      const right = endSlot && mappedFormula(endSlot, text);
      if (startSlot && !left || endSlot && !right) return null;
      if (left) start = left.start;
      if (right) end = right.end;
      const math = window.readerFormulaSelection;
      if (math && (startSlot && math.partialSlot(startSlot,range) || endSlot && math.partialSlot(endSlot,range))) {
        // For a partial drag send only the selected math, while anchoring to
        // the whole formula. A partial token cannot be replaced by polishing.
        const leftPart = startSlot && math.selectedMath(startSlot, range);
        const rightPart = endSlot && math.selectedMath(endSlot, range);
        if (startSlot && !leftPart || endSlot && !rightPart) return null;
        selected = startSlot && startSlot === endSlot ? leftPart :
          (leftPart || '') + text.slice(left?.end ?? start, right?.start ?? end) + (rightPart || '');
      }
    }
    return makeAnchor(nodes, text, start, end, selected);
  }
  function formula(target) {
    const slot = element(target)?.closest('.math-slot');
    const nodes = current();
    if (!nodes || !slot || !strip().contains(slot) || slot.closest(exclude) ||
        flushEditableReaderSave(true) === false) return null;
    const text = source();
    if (!text || text !== readerRenderedSource || !readerSourcesMatch(nodes.node.content, text)) return null;
    const span = mappedFormula(slot, text);
    return span ? makeAnchor(nodes, text, span.start, span.end) : null;
  }

  // Only invoked on demand. Prefer one complete visible row. If the row is
  // taller than the viewport, pick a visible formula or a visible text run.
  function visible() {
    if (!current() || document.hidden || document.querySelector('dialog[open]:modal')) return null;
    const rows = strip().children, center = nearestSentenceToViewportCenter();
    const inView = rect => rect.width > 0 && rect.height > 0 && rect.top >= 0 &&
      rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
    for (const i of [center, center+1, center-1]) {
      const host = rows[i]?.querySelector('.reader-caret-host');
      if (!host || host.closest(exclude) || host.querySelector('[data-reader-sentence-hidden]')) continue;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) continue;
      const r = document.createRange();
      if (inView(rect)) {
        r.selectNodeContents(host);
        const result = capture(r);
        if (result && result.selection.length <= 2400) return result;
      }
      for (const slot of host.querySelectorAll('.math-slot')) {
        if (inView(slot.getBoundingClientRect())) {
          const result = formula(slot);
          if (result && result.selection.length <= 2400) return result;
        }
      }
      for (const seg of readerSourceIndex(host).segments) {
        if (!seg.text || seg.node.parentElement.closest(exclude) || !seg.node.data.trim()) continue;
        r.selectNodeContents(seg.node);
        const boxes = [...r.getClientRects()];
        if (!boxes.length || !boxes.some(inView)) continue;
        if (!boxes.every(inView) || seg.node.length > 2400) {
          // Select a complete visible interval with binary searches over the
          // actual text node. Never include the clipped top or bottom line.
          const top = boxes.find(inView).top, bottom = boxes.findLast(inView).bottom;
          function boundary(test) {
            let lo=0, hi=seg.node.length;
            while (lo < hi) {
              const mid=(lo+hi) >>> 1;
              r.setStart(seg.node,mid); r.setEnd(seg.node,mid+1);
              if (test(r.getBoundingClientRect())) hi=mid; else lo=mid+1;
            }
            return lo;
          }
          const a = boundary(b => b.top >= top), b = Math.min(a+2400, boundary(b => b.bottom > bottom));
          if (a >= b) continue;
          r.setStart(seg.node,a); r.setEnd(seg.node,b);
          if (![...r.getClientRects()].every(inView)) continue;
        }
        const result = capture(r);
        if (result && result.selection.length <= 2400) return result;
      }
    }
    return null;
  }

  function matches(a,text) {
    if (!a || !Number.isInteger(a.start) || !Number.isInteger(a.end) ||
        a.start < 0 || a.start >= a.end || a.end > text.length || version(text) !== a.revision) return false;
    const raw = text.slice(a.start,a.end);
    return version(raw) === a.fragment && (a.partial || excerpt(raw) === a.selection);
  }
  function valid(a, writable=true) {
    const nodes = current();
    if (!same(a,nodes) || byId('lyxMathDialog')?.open || strip().querySelector('.lyx-live') ||
        writable && strip().hasAttribute('data-paper-readonly')) return false;
    const text = source();
    return text === readerRenderedSource && matches(a,text) && readerSourcesMatch(nodes.node.content,text);
  }
  function resolve(a) {
    // Require unambiguous IDs, including both the book and the chapter.
    function one(arr, key) {
      const all=(arr || []).filter(n => id(n) === key);
      if (all.length !== 1) throw Error('未找到唯一的原文章和小节，请核对书架或恢复原备份。');
      return all[0];
    }
    const book = one(state.readingMemory, a.bookId);
    const section = a.chapterId ? one(book.sections, a.chapterId) : null;
    const subsection = a.subsectionId ? one(section?.subsections, a.subsectionId) : null;
    const node = subsection || section || book;
    if (id(node) !== a.sectionId) stale();
    const disk = latestNearbySource(book,node,true);
    if (!disk || !readerSourcesMatch(node.content,disk.content) ||
        !matches(a,cleanLatexInput(node.content))) stale();
    return {book,section,subsection,node};
  }

  const mark = 'reader-task-origin';
  const style = document.createElement('style');
  style.textContent = '::highlight(reader-task-origin){background-color:#f9dd8bbd;color:inherit}' +
    '#visualStrip .reader-task-origin{outline:2px solid #d79833;outline-offset:4px;border-radius:4px}';
  document.head.append(style);
  let clearMark = () => {};
  function highlight(a) {
    if (!same(a,current()) || !matches(a,source()) || source() !== readerRenderedSource) stale();
    const start = readerSourcePoint(a.start,'start'), end = readerSourcePoint(a.end,'end');
    if (!start || !end) stale();
    const range = document.createRange();
    range.setStart(start.node,start.offset);
    range.setEnd(end.node,end.offset);
    if (range.collapsed) stale();
    const row = start.host.closest('.sentence-row');
    if (!row) stale();
    revealReaderParagraph(row);
    const slot = [...start.host.querySelectorAll('.math-slot')].find(s => {
      if (s.closest(exclude)) return false;
      const span = mappedFormula(s,source());
      return span?.start === a.start && span.end === a.end;
    });
    clearMark();
    const box = slot || row;
    if (readingModeEnabled()) centerSentence(Number(row.dataset.sentenceIndex), {behavior:'auto',skipRest:true});
    else box.scrollIntoView({block:'center',behavior:'instant'});
    if (window.CSS?.highlights && window.Highlight) CSS.highlights.set(mark, new Highlight(range));
    if (slot || !window.CSS?.highlights) box.classList.add(mark);
    const timer = setTimeout(() => clearMark(), 4600);
    clearMark = () => {
      clearTimeout(timer); window.CSS?.highlights?.delete(mark); box.classList.remove(mark);
    };
  }
  let navigating = false;
  async function locate(a) {
    if (navigating) throw Error('正在定位另一处原文，请稍后再试。');
    if (document.querySelector('dialog[open]:modal:not(#calmShelfDialog)') || projectionRest.active ||
        strip().querySelector('.lyx-live')) throw Error('请先完成当前编辑或关闭弹窗，再定位原文。');
    navigating = true;
    try {
      if (!checkpointReaderUnit()) throw Error('当前修改尚未保存，请先完成编辑。');
      const target = resolve(a);
      if (!same(a,current())) {
        if (window.readerDailyMakeup && !readerDailyMakeup.allowed(target.book)) throw Error('暂时无法打开这篇文章。');
        readerReadingPosition.leave();
        byId('calmShelfDialog')?.close();
        state.memorySelection = {bookId:target.book.id, sectionId:target.section?.id || '',
                                 subsectionId:target.subsection?.id || ''};
        state.memoryBookOpen = true;
        renderReadingMemory({persist:false});
        setTocDrawer(false);
        if (await loadSelectedMemoryIntoReader({scroll:false,skipRest:true,resumePosition:false}) === false)
          throw Error('原文章暂时无法打开。');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      highlight(a);
      return true;
    } finally { navigating = false; }
  }
  function context(a) {
    if (navigating || !same(a,current())) throw Error(wrong);
    if (strip().hasAttribute('data-paper-readonly') || byId('lyxMathDialog')?.open ||
        strip().querySelector('.lyx-live')) throw Error('请先结束当前编辑并恢复可编辑状态。');
    const ctx = readerVisualEditor.capture(); // Flush IME, check other tabs and the backing store.
    if (ctx.owner !== a.sectionId || !valid(a) || !matches(a,ctx.snapshot)) stale();
    resolve(a);
    if (sourceOffsetIsProtected(ctx.snapshot,a.end)) throw Error('选区末尾位于受保护的公式或附件内。');
    return ctx;
  }
  async function refresh(beforeSource) {
    try { await refreshReaderAtPlace({beforeSource}); }
    catch { setStatus(byId('composeStatus'),'修改已保存，请重新打开小节查看。','error'); }
    return true;
  }
  async function insert(a,dataURL) {
    context(a);
    if (typeof dataURL !== 'string' || dataURL.length > 28 * 1024 * 1024 ||
        !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(dataURL))
      throw Error('图片格式无效或超过 20 MB。');
    const image = new Image();
    image.src = dataURL;
    try { await image.decode(); } catch { throw Error('无法读取图片，正文未更改。'); }
    const asset = {id:'fig-'+crypto.randomUUID(),dataUrl:dataURL,name:'Reader AI',createdAt:Date.now()};
    await readerFigureTransaction('readwrite', store => store.add(asset));
    let ctx;
    try {
      // The reader may have switched books, or another tab may have saved
      // since decoding began. There is no await between this check and commit.
      ctx = context(a);
      const at = a.end, token = readerFigureToken(asset.id, '', readerFigureDefaultWidth());
      const next = ctx.snapshot.slice(0,at) + token + ctx.snapshot.slice(at);
      readerFigureAssets.set(asset.id,asset);
      readerVisualEditor.commitSource(ctx,next,{kind:'reader-task-figure',focus:{sourceOffset:at}});
    } catch (e) {
      readerFigureAssets.delete(asset.id);
      await readerFigureTransaction('readwrite', store => store.delete(asset.id)).catch(() => {});
      throw e;
    }
    document.dispatchEvent(new CustomEvent('reader:figure-assets-updated',{detail:{ids:[asset.id]}}));
    return refresh(ctx.snapshot);
  }
  async function replace(a,text) {
    const ctx = context(a);
    if (!a.replaceable || ctx.snapshot.slice(a.start,a.end) !== a.selection ||
        sourceOffsetIsProtected(ctx.snapshot,a.start))
      throw Error('选区含批注、附件或部分公式，无法安全替换。请重新选择纯正文或完整公式。');
    if (typeof text !== 'string' || !text.trim() || text.length > 40000 || text !== excerpt(text) ||
        /\\(?:reader\w+|includegraphics|input|include|openout|write|href|url|html\w*|style)\b|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/i.test(text))
      throw Error('修改稿包含不支持的标记、附件或空内容，正文未更改。');
    const next = ctx.snapshot.slice(0,a.start)+text+ctx.snapshot.slice(a.end);
    if (cleanLatexInput(next) !== next) throw Error('修改稿会改变选区外的格式，请改用原文编辑器。');
    readerVisualEditor.commitSource(ctx,next,{kind:'reader-task-polish',focus:{sourceOffset:a.start}});
    return refresh(ctx.snapshot);
  }
  document.addEventListener('reader:updated', () => clearMark());
  window.ReaderAnchors = Object.freeze({capture, formula, visible, locate, valid, current:a=>valid(a,false), insert, replace});
})();

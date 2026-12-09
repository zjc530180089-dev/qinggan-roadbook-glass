'use strict';

(() => {
  const trip = JSON.parse(document.getElementById('trip-data').textContent);
  const ledgerDays = trip.arrival ? [...trip.days, trip.arrival] : trip.days;
  const byId = id => document.getElementById(id);
  const dialog = byId('travel-ledger');
  const form = byId('ledger-form');
  const viewDate = byId('ledger-day');
  const entryDate = byId('expense-day');
  const category = byId('expense-category');
  const kind = byId('expense-kind');
  const amount = byId('expense-amount');
  const note = byId('expense-note');
  const imageInput = byId('ledger-image');
  const selectImage = byId('ledger-pick');
  const messages = byId('ledger-message');
  const ocrStatus = byId('ledger-ocr-status');
  const suggestions = byId('ledger-candidates');
  const receipt = byId('ledger-receipt');
  const photo = byId('ledger-thumbnail');
  const categories = ['餐饮', '住宿', '加油／充电', '过路／停车', '门票／景交', '购物', '其他'];
  const permittedDates = new Set(ledgerDays.map(day => day.date));
  const currency = new Intl.NumberFormat('zh-CN', {style:'currency', currency:'CNY'});
  const money = cents => currency.format(cents / 100);
  let entries = [];
  let database;
  let ocrWorker;
  let editing;
  let receiptHash = '';
  let photoUrl;
  let revision = 0;
  let progressRevision = 0;
  let busy = false;

  for (const day of ledgerDays) {
    const label = day.id ? `D${day.id} · ${day.short} · ${day.shortTitle}` : `${day.short} · ${day.shortTitle}`;
    viewDate.add(new Option(label, day.date));
    entryDate.add(new Option(label, day.date));
  }
  for (const name of categories) category.add(new Option(name, name));

  function chipGroup(select) {
    const label = select.closest('label');
    const group = document.createElement('div');
    group.className = 'ledger-choice';
    group.setAttribute('role','group');
    group.setAttribute('aria-label',label.firstChild.textContent.trim());
    const title = document.createElement('span');
    title.textContent = group.getAttribute('aria-label');
    group.append(title);
    label.hidden = true;
    label.after(group);
    for (const option of select.options) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = option.text;
      chip.dataset.value = option.value;
      chip.addEventListener('click', () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', {bubbles:true}));
      });
      group.append(chip);
    }
    function sync() {
      for (const chip of group.querySelectorAll('button')) chip.setAttribute('aria-pressed',String(chip.dataset.value===select.value));
    }
    select.addEventListener('change',sync);
    return sync;
  }
  const syncCategory = chipGroup(category);
  const syncKind = chipGroup(kind);

  function message(element, text, error = false) {
    element.textContent = text;
    element.hidden = !text;
    element.dataset.error = String(error);
  }

  function openDatabase() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('qinggan-roadbook-2027', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('expenses', {keyPath:'id'});
        store.createIndex('receiptHash', 'receiptHash', {unique:true});
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {db.close(); database = undefined;};
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('请关闭同一网页的旧标签页后重试。'));
    }).catch(error => {
      database = undefined;
      throw error;
    });
    return database;
  }

  async function transact(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('expenses', mode);
      const request = operation(tx.objectStore('expenses'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(request.error || tx.error);
    });
  }

  const seedKey = 'qinggan-roadbook-seeded-hotels-v2';
  const confirmedHotelSeed = [
    {id:'seed-hotel-2027-02-04', created:1765100001000, day:'2027-02-04', category:'住宿', kind:'expense', cents:27808, note:'天水麦积桔子水晶酒店'},
    {id:'seed-hotel-2027-02-05', created:1765100002000, day:'2027-02-05', category:'住宿', kind:'expense', cents:31300, note:'西宁城东希尔顿花园酒店'},
    {id:'seed-hotel-2027-02-06', created:1765100003000, day:'2027-02-06', category:'住宿', kind:'expense', cents:29665, note:'全季富氧酒店（德令哈巴音河畔店）'},
    {id:'seed-hotel-2027-02-07', created:1765100004000, day:'2027-02-07', category:'住宿', kind:'expense', cents:22342, note:'全季酒店（大柴旦翡翠步行街店）'},
    {id:'seed-hotel-2027-02-08', created:1765100005000, day:'2027-02-08', category:'住宿', kind:'expense', cents:106729, note:'全季酒店（敦煌夜市富森时代广场店）（3 晚）'},
    {id:'seed-hotel-2027-02-11', created:1765100006000, day:'2027-02-11', category:'住宿', kind:'expense', cents:33472, note:'全季酒店（张掖西站区政府店）'},
    {id:'seed-hotel-2027-02-12', created:1765100007000, day:'2027-02-12', category:'住宿', kind:'expense', cents:38983, note:'全季酒店（西安大唐不夜城翠华路店）'}
  ];

  async function seedConfirmedHotelsIfEmpty(current) {
    let seeded = false;
    try { seeded = localStorage.getItem(seedKey) === '1'; } catch {}
    if (seeded) return current;
    const hasLodging = current.some(item => item.category === '住宿');
    if (hasLodging) {
      try { localStorage.setItem(seedKey, '1'); } catch {}
      return current;
    }
    const db = await openDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('expenses', 'readwrite');
      const store = tx.objectStore('expenses');
      // Recheck inside the write transaction in case another tab added lodging.
      const request = store.getAll();
      request.onsuccess = () => {
        const latest = request.result;
        if (latest.some(item => item.category === '住宿')) return;
        for (const item of latest) {
          if (item.day === '2027-02-08' && item.category === '餐饮' && item.cents === 8850) store.delete(item.id);
        }
        for (const item of confirmedHotelSeed) store.put(item);
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    try { localStorage.setItem(seedKey, '1'); } catch {}
    return transact('readonly', store => store.getAll());
  }

  async function refresh() {
    let all = await transact('readonly', store => store.getAll());
    all = await seedConfirmedHotelsIfEmpty(all);
    entries = all.sort((a,b) => b.created - a.created);
    render();
  }

  const net = items => items.reduce((sum, entry) => sum + (entry.kind === 'refund' ? -entry.cents : entry.cents), 0);

  function renderStats(target, sums) {
    const maximum = Math.max(1,...sums.map(([,value])=>Math.abs(value)));
    target.replaceChildren(...sums.map(([label, cents]) => {
      const row = document.createElement('div');
      const name = document.createElement('dt');
      const value = document.createElement('dd');
      name.textContent = label;
      value.textContent = money(cents);
      const bar = document.createElement('i');
      bar.className = 'stat-bar';
      bar.style.width = Math.abs(cents)/maximum*100+'%';
      bar.setAttribute('aria-hidden','true');
      row.append(name, value, bar);
      return row;
    }));
  }

  function render() {
    const daily = entries.filter(item => item.day === viewDate.value);
    const spending = net(entries.filter(item => item.kind === 'expense'));
    const refunds = -net(entries.filter(item => item.kind === 'refund'));
    byId('ledger-day-total').textContent = money(net(daily));
    byId('ledger-trip-total').textContent = money(spending - refunds);
    byId('ledger-trip-breakdown').textContent = `${entries.length} 笔 · 支出 ${money(spending)} · 退款 ${money(refunds)}`;
    renderStats(byId('ledger-by-day'), ledgerDays.map(day => [day.short, net(entries.filter(item => item.day === day.date))]));
    renderStats(byId('ledger-by-category'), categories.map(name => [name, net(entries.filter(item => item.category === name))]));
    byId('ledger-export').disabled = !entries.length;
    byId('ledger-empty').hidden = Boolean(daily.length);
    byId('ledger-entries').replaceChildren(...daily.map(entry => {
      const item = document.createElement('li');
      item.className = 'ledger-entry';
      const title = document.createElement('strong');
      title.textContent = entry.note || entry.category;
      const value = document.createElement('strong');
      value.className = 'entry-money';
      value.textContent = money(entry.kind === 'refund' ? -entry.cents : entry.cents);
      const meta = document.createElement('small');
      meta.textContent = `${entry.category} · ${entry.kind === 'refund' ? '退款' : '支出'}`;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = '编辑';
      edit.setAttribute('aria-label', `编辑 ${title.textContent} ${value.textContent}`);
      edit.addEventListener('click', () => showForm(entry));
      item.append(title, value, meta, edit);
      return item;
    }));
  }

  function setView(mode) {
    const daily = mode === 'daily';
    byId('ledger-daily').hidden = !daily;
    byId('ledger-trip').hidden = daily;
    byId('ledger-daily-tab').setAttribute('aria-pressed', String(daily));
    byId('ledger-trip-tab').setAttribute('aria-pressed', String(!daily));
  }

  function clearReceipt() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = undefined;
    photo.removeAttribute('src');
    receipt.open = false;
    receipt.hidden = true;
    suggestions.replaceChildren();
    suggestions.hidden = true;
    message(ocrStatus, '');
  }

  function showForm(entry, focus = true) {
    revision++;
    clearReceipt();
    editing = entry;
    receiptHash = entry?.receiptHash || '';
    entryDate.value = entry?.day || viewDate.value;
    category.value = entry?.category || '其他';
    kind.value = entry?.kind || 'expense';
    amount.value = entry ? (entry.cents/100).toFixed(2) : '';
    amount.setCustomValidity('');
    note.value = entry?.note || '';
    byId('ledger-form-title').textContent = entry ? '编辑账目' : '新增记账';
    resetDelete();
    syncCategory(); syncKind();
    remove.hidden = !entry;
    form.hidden = false;
    form.scrollIntoView({block:'nearest'});
    if (focus) amount.focus({preventScroll:true});
  }

  function closeForm() {
    revision++;
    clearReceipt();
    form.hidden = true;
    resetDelete();
    editing = undefined;
    receiptHash = '';
  }

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '删除这笔';
  remove.hidden = true;
  function resetDelete() {
    remove.dataset.armed = 'false';
    remove.textContent = '删除这笔';
  }
  remove.addEventListener('blur', resetDelete);
  remove.addEventListener('click', async () => {
    if (!editing) return;
    if (remove.dataset.armed !== 'true') {
      remove.dataset.armed = 'true';
      remove.textContent = '确认删除？';
      remove.focus({preventScroll:true});
      return;
    }
    const id = editing.id;
    resetDelete();
    try {
      await transact('readwrite', store => store.delete(id));
      closeForm();
      await refresh();
      message(messages, '已删除。');
    } catch {
      message(messages, '删除失败，请重试。', true);
    }
  });
  form.append(remove);

  function centsFrom(value) {
    const clean = String(value).normalize('NFKC').trim().replace(/[,\s]/g, '');
    if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
    const cents = Math.round(Number(clean) * 100);
    return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const cents = centsFrom(amount.value);
    if (cents === null) {
      amount.setCustomValidity('请填写大于 0 的有效金额，最多两位小数。');
      amount.reportValidity();
      return;
    }
    const save = byId('ledger-save');
    if (save.disabled || !permittedDates.has(entryDate.value)) return;
    save.disabled = true;
    const data = {
      id:editing?.id || crypto.randomUUID(), created:editing?.created || Date.now(),
      day:entryDate.value, category:category.value, kind:kind.value, cents, note:note.value.trim()
    };
    if (receiptHash) data.receiptHash = receiptHash;
    try {
      await transact('readwrite', store => store.put(data));
      viewDate.value = data.day;
      closeForm();
      await refresh();
      message(messages, '已保存。');
    } catch (error) {
      message(ocrStatus, error?.name === 'ConstraintError' ? '这张截图已经对应一笔账目。' : '保存失败，请检查浏览器的存储权限后重试。', true);
    } finally {
      save.disabled = false;
    }
  });

  function parseReceipt(text) {
    const lines = text.normalize('NFKC').split(/\r?\n/)
      .map(line => line.trim().replace(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu,'$1'))
      .filter(Boolean);
    const values = new Map();
    const payment = /实付|实际支付|付款金额|支付金额|交易金额|退款金额|收款金额/;
    const excluded = /订单号|流水号|交易单号|参考号|银行卡|信用卡|余额|积分|原价|优惠|立减|减免|手续费|支付时间|付款时间|交易时间/;
    for (const [i,line] of lines.entries()) {
      if (excluded.test(line) && !payment.test(line)) continue;
      const label = payment.test(line) || payment.test(lines[i-1] || '') && !/\d/.test(lines[i-1]);
      const amounts = line.matchAll(/(?:¥\s*)?[+-]?\s*\d+(?:,\d{3})*(?:\s*\.\s*\d{1,2})?(?![\d.,-])/g);
      for (const match of amounts) {
        const raw = match[0].trim();
        const hasCurrency = raw.includes('¥') || /元$/.test(line);
        const isolated = line === raw;
        if (!label && !hasCurrency && !(isolated && raw.includes('.'))) continue;
        if (/\d+[:/-]\d/.test(line) || (hasCurrency && !raw.includes('¥') && !isolated && !label)) continue;
        const cents = centsFrom(raw.replace(/[¥+-]/g,''));
        if (!cents) continue;
        const score = (label ? 7 : 0) + (hasCurrency ? 5 : 0) + (isolated ? 3 : 0) + (raw.includes('.') ? 1 : 0);
        values.set(cents, Math.max(score, values.get(cents) || 0));
      }
    }
    const amounts = [...values].sort((a,b) => b[1]-a[1]).slice(0,4);
    const best = amounts[0];
    const auto = best && (best[1] >= 5 || amounts.length === 1) && (!amounts[1] || best[1]-amounts[1][1] >= 2) ? best[0] : null;
    const merchant = lines.map(line => line.match(/^(?:商户名称|商户全称|收款方|收款商户|商家名称|付款给)\s*[:：]?\s*(.{2,60})$/)).find(Boolean)?.[1] || '';
    const dateMatch = lines.map(line => line.match(/(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/)).find(Boolean);
    const date = dateMatch ? `${dateMatch[1]}-${dateMatch[2].padStart(2,'0')}-${dateMatch[3].padStart(2,'0')}` : '';
    return {auto, candidates:amounts.map(([cents])=>cents), merchant, date, refund:lines.some(line=>/退款成功|已退款|退款金额/.test(line))};
  }

  async function prepareImage(file) {
    const img = new Image();
    img.src = photoUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1900 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth*scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight*scale));
    const ctx = canvas.getContext('2d', {alpha:false});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas;
  }

  function getOCRWorker() {
    if (!ocrWorker) ocrWorker = (async () => {
      const assets = new URL('./ocr/', document.baseURI);
      if (!globalThis.Tesseract) await new Promise((resolve,reject) => {
        const script = document.createElement('script');
        script.src = new URL('tesseract.min.js', assets);
        script.onload = resolve;
        script.onerror = () => {script.remove(); reject(new Error('OCR failed to load'));};
        document.head.append(script);
      });
      return Tesseract.createWorker(['chi_sim','eng'], 1, {
        workerPath:new URL('worker.min.js',assets).href,
        corePath:new URL('core/',assets).href,
        langPath:new URL('lang',assets).href,
        workerBlobURL:false,
        logger:progress => {
          if (revision !== progressRevision) return;
          const text = progress.status === 'recognizing text'
            ? `正在识别截图 ${Math.round(progress.progress*100)}%`
            : '正在准备识别，首次使用需要加载识别资源。';
          message(ocrStatus, text);
        }
      });
    })().catch(error => {ocrWorker = undefined; throw error;});
    return ocrWorker;
  }

  imageInput.addEventListener('change', async () => {
    const file = imageInput.files[0];
    imageInput.value = '';
    if (!file || busy) return;
    showForm(undefined, false);
    const run = revision;
    progressRevision = run;
    const selectedDate = entryDate.value;
    if (file.size > 20*1024*1024) {
      message(ocrStatus, '这张图片超过 20 MB，请选用较小的截图，或手动填写。', true);
      return;
    }
    busy = true;
    selectImage.disabled = true;
    photoUrl = URL.createObjectURL(file);
    photo.src = photoUrl;
    receipt.hidden = false;
    message(ocrStatus, '正在读取付款截图。');
    let timeout;
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      if (run !== revision) return;
      const hash = Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,'0')).join('');
      const duplicate = await transact('readonly', store=>store.index('receiptHash').get(hash));
      if (run !== revision) return;
      if (duplicate) {
        viewDate.value = duplicate.day;
        showForm(duplicate, false);
        render();
        message(ocrStatus, '这张截图已经记过，下面是原账目。');
        return;
      }
      receiptHash = hash;
      const canvas = await prepareImage(file);
      const recognize = async () => {
        const worker = await getOCRWorker();
        await worker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.SPARSE_TEXT});
        return worker.recognize(canvas);
      };
      const result = await Promise.race([recognize(), new Promise((_,reject) => {
        timeout = setTimeout(()=>reject(new Error('OCR timeout')), 65000);
      })]);
      if (run !== revision) return;
      const parsed = parseReceipt(result.data.text);
      if (parsed.auto && !amount.value.trim()) amount.value = (parsed.auto/100).toFixed(2);
      if (!note.value.trim()) note.value = parsed.merchant.slice(0,100);
      if (permittedDates.has(parsed.date) && entryDate.value === selectedDate) entryDate.value = parsed.date;
      if (parsed.refund) {kind.value = 'refund'; syncKind();}
      for (const cents of parsed.candidates) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = money(cents);
        button.addEventListener('click', () => {amount.value = (cents/100).toFixed(2); amount.setCustomValidity('');});
        suggestions.append(button);
      }
      suggestions.hidden = !parsed.candidates.length;
      message(ocrStatus, parsed.auto ? '已识别金额，请核对后保存。' : parsed.candidates.length ? '识别出多个可能金额，请选一个或手动填写。' : '没有找到清晰的金额，请手动填写。');
    } catch (error) {
      if (error?.message === 'OCR timeout') {
        ocrWorker?.then(worker=>worker.terminate()).catch(()=>{});
        ocrWorker = undefined;
      }
      if (run === revision) message(ocrStatus, '截图暂时无法识别。可以手动填写，或重选 PNG / JPG 截图。', true);
    } finally {
      clearTimeout(timeout);
      if (progressRevision === run) progressRevision = 0;
      busy = false;
      selectImage.disabled = false;
    }
  });

  const csvCell = value => {
    const text = String(value ?? '');
    const safe = /^\s*[=+\-@\t\r\n]/.test(text) ? "'"+text : text;
    return '"'+safe.replace(/"/g,'""')+'"';
  };
  byId('ledger-export').addEventListener('click', () => {
    const header = ['日期','类别','类型','金额（元）','商户或备注'].map(csvCell).join(',');
    const rows = [...entries].sort((a,b)=>a.day.localeCompare(b.day)||a.created-b.created).map(entry => {
      const base = [entry.day,entry.category,entry.kind === 'refund'?'退款':'支出'].map(csvCell);
      return [...base,(entry.cents/100).toFixed(2),csvCell(entry.note)].join(',');
    });
    const file = new Blob(['\ufeff', [header,...rows].join('\r\n')], {type:'text/csv;charset=utf-8'});
    download(file,'青甘环线旅行记账.csv');
  });

  function download(file, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href), 1000);
  }

  byId('ledger-backup').addEventListener('click', async () => {
    try {
      const data = await transact('readonly',store=>store.getAll());
      download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'青甘环线旅行记账.json');
    } catch {message(messages,'备份读取失败，请重试。',true);}
  });
  function validEntry(e) {
    return e && typeof e.id==='string' && e.id.trim().length>0 &&
      Number.isSafeInteger(e.created) && e.created>=0 && permittedDates.has(e.day) &&
      categories.includes(e.category) && ['expense','refund'].includes(e.kind) &&
      Number.isSafeInteger(e.cents) && e.cents>0 && typeof e.note==='string' &&
      (e.receiptHash===undefined || typeof e.receiptHash==='string' && /^[a-f0-9]{64}$/i.test(e.receiptHash));
  }
  const backupFile = byId('ledger-backup-file');
  byId('ledger-import').addEventListener('click',()=>backupFile.click());
  backupFile.addEventListener('change', async () => {
    const file = backupFile.files[0];
    backupFile.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data) || !data.every(validEntry)) throw new Error('格式或字段有误');
      const ids = new Set(data.map(e=>e.id));
      if (ids.size!==data.length) throw new Error('备份内有重复账目编号');
      if (data.length) {
        const db = await openDatabase();
        await new Promise((resolve,reject)=>{
          const tx = db.transaction('expenses','readwrite');
          tx.oncomplete = resolve;
          tx.onabort = ()=>reject(new Error('账目或截图编号冲突'));
          for (const entry of data) tx.objectStore('expenses').put(entry);
        });
      }
      await refresh();
      message(messages,`已导入 ${data.length} 笔账目`);
    } catch(error) {message(messages,'导入失败，请检查 JSON 备份。'+(error.message||''),true);}
  });

  byId('expense-shortcut').addEventListener('click', async () => {
    const dayNumber = Number(document.querySelector('#day-nav [aria-pressed="true"]')?.dataset.day);
    if (dayNumber) viewDate.value = trip.days[dayNumber-1].date;
    setView(dayNumber ? 'daily' : 'trip');
    message(messages, '');
    dialog.showModal();
    try { await refresh(); }
    catch { message(messages, '当前浏览器无法读取账目。请允许网站存储后重试。', true); }
  });
  byId('ledger-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', closeForm);
  byId('ledger-daily-tab').addEventListener('click', () => setView('daily'));
  byId('ledger-trip-tab').addEventListener('click', () => setView('trip'));
  byId('ledger-manual').addEventListener('click', () => showForm());
  byId('ledger-cancel').addEventListener('click', closeForm);
  viewDate.addEventListener('change', () => {closeForm(); render();});
  amount.addEventListener('input', () => amount.setCustomValidity(''));
  selectImage.addEventListener('click', () => imageInput.click());
  window.addEventListener('focus', () => {
    if (dialog.open) refresh().catch(() => {});
  });
})();

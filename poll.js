// GitHub Actions uchun: bir marta ishlaydi, yangi vakansiyalarni topib guruhga tashlaydi va chiqadi.
// Sozlamalar Secrets orqali: API_ID, API_HASH, SESSION, (ixtiyoriy) BOT_TOKEN, FOLDER, TARGET
const fs = require('fs'), crypto = require('crypto');
const { TelegramClient, Api, utils } = require('telegram');
const { StringSession } = require('telegram/sessions');

const E = process.env, FOLDER = (E.FOLDER || 'vakansiya').toLowerCase(), TARGET = (E.TARGET || 'Vakansiyalar').toLowerCase();
const ROLE = /montaj|монтаж|videograf|видеограф|video[\s-]?operator|видео[\s-]?оператор|mobilograf|мобилограф|reels\s?maker/i;
const NEED = /kerak|kerek|talab|qidir|izlay|vakans|ваканс|требу|нужен|нужна|нужны|ищем|ищу монтаж|ищу видео|ищу мобил|в команду|jamoa|maosh|oylik|зарплат|оплата|ish joyi|ishga taklif/i;
const NOT = /ish qidir|ishga kiraman|ish izlay|rezyume|rezume|резюме|ищу работу|ищу заказ|беру заказ|zakaz olaman|xizmat|услуг|предлагаю|работаю с|готов взяться|portfolioim|tajribam bor,? ish/i;
const head = t => t.slice(0, 120) + ' ' + ((t.match(/(lavozim|vakansiya|должность|ваканси[яи]|позиция)\s*:?[^\n]*/i) || [''])[0]);
const isVacancy = t => ROLE.test(head(t)) && NEED.test(t) && !NOT.test(t);

// holat: har chatdagi oxirgi xabar raqami + ko'rilgan e'lonlar (hammasi xeshlangan, repo ochiq bo'lgani uchun)
const H = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
let st = { last: {}, seen: {} }; try { st = JSON.parse(fs.readFileSync('state.json', 'utf8')); } catch {}
const isNew = k => { k = H(k); if (st.seen[k]) return false; st.seen[k] = Date.now(); return true; };
const key = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 300);
const pid = p => String(utils.getPeerId(p));

(async () => {
  const c = new TelegramClient(new StringSession(E.SESSION), +E.API_ID, E.API_HASH, { connectionRetries: 3 });
  c.setLogLevel('error'); await c.connect();
  const dialogs = await c.getDialogs({ limit: 500 });
  const t = dialogs.find(d => (d.isGroup || d.isChannel) && d.title.toLowerCase().startsWith(TARGET));
  if (!t) throw new Error('Guruh topilmadi');
  const r = await c.invoke(new Api.messages.GetDialogFilters());
  const ttl = x => (typeof x.title === 'string' ? x.title : x.title?.text || '').toLowerCase();
  const fl = (r.filters || r).find(x => x.title && ttl(x).includes(FOLDER));
  if (!fl) throw new Error('Papka topilmadi');
  const ids = new Set([...(fl.includePeers || []), ...(fl.pinnedPeers || [])].map(pid));
  const ex = new Set((fl.excludePeers || []).map(pid));
  for (const d of dialogs) {
    const e = d.entity, id = String(d.id);
    if ((fl.groups && d.isGroup) || (fl.broadcasts && d.isChannel && !d.isGroup)) ids.add(id);
    if (ex.has(id)) ids.delete(id);
  }
  ids.delete(pid(t.entity));
  const byId = new Map(dialogs.map(d => [String(d.id), d]));

  async function send(text) {
    if (E.BOT_TOKEN) {
      const r = await fetch(`https://api.telegram.org/bot${E.BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: pid(t.entity), text: text.slice(0, 4000), disable_web_page_preview: true }) }).then(r => r.json()).catch(() => ({}));
      if (r.ok) return;
    }
    await c.sendMessage(t.entity, { message: text.slice(0, 4000), linkPreview: false });
  }

  let sent = 0;
  for (const id of ids) {
    const d = byId.get(id); if (!d) continue;
    const k = H(id), last = st.last[k];
    try {
      const ms = await c.getMessages(d.entity, last ? { minId: last, limit: 100 } : { limit: 1 });
      if (!ms.length) continue;
      st.last[k] = Math.max(last || 0, ...ms.map(m => m.id));
      if (!last) continue; // birinchi marta: faqat joyni belgilaydi, eskilarni tashlamaydi
      for (const m of [...ms].reverse()) {
        const text = m.message || '';
        if (!isVacancy(text) || !isNew(key(text))) continue;
        const link = d.entity.username ? `https://t.me/${d.entity.username}/${m.id}` : `https://t.me/c/${id.replace(/^-100/, '')}/${m.id}`;
        if (E.BOT_TOKEN) await send(`📍 ${d.title}\n${link}\n\n${text}`);
        else try { await c.forwardMessages(t.entity, { messages: [m.id], fromPeer: d.entity }); } catch { await send(`📍 ${d.title}\n${link}\n\n${text}`); }
        sent++; console.log('TG ->', d.title);
      }
    } catch (e) { console.log('skip', d.title, e.message); }
  }

  const first = !st.olxInit;
  for (const q of ['montajor', 'montaj', 'videograf', 'videooperator', 'video operator', 'mobilograf', 'монтажер', 'видеомонтаж', 'видеограф', 'видеооператор']) {
    try {
      const j = await fetch(`https://www.olx.uz/api/v1/offers/?offset=0&limit=40&query=${encodeURIComponent(q)}&sort_by=created_at:desc`, { headers: { 'user-agent': 'Mozilla/5.0' } }).then(r => r.json());
      for (const o of j.data || []) {
        if (o.category?.type !== 'job') continue;
        const tx = `${o.title}\n${(o.description || '').replace(/<[^>]+>/g, '')}`;
        if (!ROLE.test(tx) || NOT.test(tx) || !isNew('olx:' + o.id) || first) continue;
        const sal = o.params?.find(p => p.key === 'salary')?.value?.label || '', city = o.location?.city?.name || '';
        await send(`🟣 OLX: ${o.title}\n${[sal, city].filter(Boolean).join(' · ')}\n${o.url}\n\n${tx.slice(o.title.length).trim().slice(0, 700)}`);
        sent++; console.log('OLX ->', o.title);
      }
    } catch (e) { console.log('OLX skip', q, e.message); }
  }
  st.olxInit = 1;

  const ks = Object.entries(st.seen).sort((a, b) => b[1] - a[1]); st.seen = Object.fromEntries(ks.slice(0, 5000));
  fs.writeFileSync('state.json', JSON.stringify(st));
  console.log(`Tayyor: ${ids.size} chat, ${sent} ta yuborildi`);
  await c.disconnect(); process.exit(0);
})().catch(e => { console.error('XATO:', e.message); process.exit(1); });

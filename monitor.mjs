// 博尔盖塞美术馆放票监控：只读取日历/场次余票，有票时微信提醒，不下单、不登录。
import { chromium } from 'playwright';
import fs from 'node:fs';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const DEBUG = process.env.DEBUG === '1';
const STATE_FILE = 'state.json';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d\d)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// ---------- 微信通知（企业微信群机器人）----------
async function notify(title, desp) {
  const webhook = (process.env.WECOM_WEBHOOK || '').trim();
  const content = `【${title}】\n\n${desp}`;
  if (!webhook) { log('未设置 WECOM_WEBHOOK，仅打印：', content); return; }
  try {
    const r = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: content.slice(0, 4096) } }),
    });
    const data = await r.json();
    log('企业微信返回', r.status, JSON.stringify(data));
  } catch (e) {
    log('企业微信推送异常：', e.message);
  }
}

// ---------- 日历操作 ----------
async function readMonth(page) {
  const txt = await page.evaluate(() => document.body.innerText);
  const m = txt.match(MONTH_RE);
  return m ? { y: +m[2], m: MONTHS.indexOf(m[1].toLowerCase()), text: m[0] } : null;
}

// 点日历标题右边的“下一月”箭头（按位置找，不依赖具体 class 名）
async function clickNext(page, monthText) {
  const box = await page.getByText(monthText, { exact: true }).first().boundingBox();
  if (!box) return false;
  const pt = await page.evaluate(({ cy, right }) => {
    let best = null;
    for (const el of document.querySelectorAll('button,[role=button],a,svg,i,img,span,div')) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width > 90 || r.height > 90) continue;
      const ecy = r.top + r.height / 2;
      if (Math.abs(ecy - cy) > 25 || r.left < right) continue;
      if (!best || r.left < best.left) best = { left: r.left, x: r.left + r.width / 2, y: ecy };
    }
    return best;
  }, { cy: box.y + box.height / 2, right: box.x + box.width });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(900);
  return true;
}

// 翻到目标月份；翻不动（还没放出）返回 false
async function ensureMonth(page, y, m) {
  for (let i = 0; i < 24; i++) {
    const cur = await readMonth(page);
    if (!cur) return false;
    const diff = (y - cur.y) * 12 + (m - cur.m);
    if (diff === 0) return true;
    if (diff < 0) return false;
    if (!(await clickNext(page, cur.text))) return false;
    const nxt = await readMonth(page);
    if (!nxt || nxt.text === cur.text) return false;
  }
  return false;
}

async function findDayCell(page, day) {
  const loc = page.getByText(String(day), { exact: true });
  const n = await loc.count();
  const vis = [];
  for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible()) vis.push(loc.nth(i));
  if (!vis.length) return null;
  return day >= 22 ? vis[vis.length - 1] : vis[0];
}

// 判断日期是否可选：有蓝/黄底色或白字，且没有 disabled 标记
async function isEnabled(cell) {
  return cell.evaluate((el) => {
    const chain = []; let n = el;
    for (let i = 0; i < 4 && n; i++) { chain.push(n); n = n.parentElement; }
    const dis = chain.some((x) => x.hasAttribute('disabled') || x.getAttribute('aria-disabled') === 'true'
      || /disabled|inactive|unavailable/i.test(String(x.className || '')));
    const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const styles = chain.map((x) => getComputedStyle(x));
    const colored = styles.some((s) => {
      const [r, g, b, a = 1] = rgb(s.backgroundColor);
      return a > 0.3 && (Math.max(r, g, b) - Math.min(r, g, b)) > 40;
    });
    const bgImg = styles.some((s) => s.backgroundImage && s.backgroundImage !== 'none');
    const [r, g, b] = rgb(styles[0].color);
    const lightText = Math.min(r, g, b) > 200;
    return { enabled: !dis && (colored || bgImg || lightText), dis, colored, bgImg, lightText };
  });
}

function parseSlots(text) {
  const re = /(\d{1,2}:\d{2})\s+(?:Availability|Disponibilit[àa'’]*)\s*:?\s*(\d+)/gi;
  const slots = []; let m;
  while ((m = re.exec(text))) slots.push({ time: m[1].padStart(5, '0'), n: +m[2] });
  return slots;
}

async function checkDate(page, iso) {
  const [y, mo, d] = iso.split('-').map(Number);
  const out = { enabled: false, slots: [], note: '' };
  if (!(await ensureMonth(page, y, mo - 1))) { out.note = '日历翻不到该月（尚未放出）'; return out; }
  const cell = await findDayCell(page, d);
  if (!cell) { out.note = '找不到日期格子'; return out; }
  const info = await isEnabled(cell);
  log(iso, '日期判断', JSON.stringify(info));
  out.enabled = info.enabled;
  if (!info.enabled) { out.note = '日期不可选（未放票/闭馆/已售完）'; return out; }
  await cell.click();
  const badge = `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`;
  await page.waitForFunction((s) => document.body.innerText.includes(s), badge, { timeout: 10000 })
    .catch(() => log('警告：页面顶部日期没变成', badge));
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await sleep(1500);
  const text = await page.evaluate(() => document.body.innerText);
  out.slots = parseSlots(text);
  if (!out.slots.length) out.note = '没读到场次（可能选择器需要调整，查看 debug）';
  return out;
}

// ---------- 从首页一步步点进日历页 ----------
async function hasCalendar(page) {
  return page.evaluate((src) => new RegExp(src, 'i').test(document.body.innerText), MONTH_RE.source);
}

async function pageSnippet(page) {
  const t = await page.evaluate(() => document.body.innerText);
  return t.replace(/\s+/g, ' ').slice(0, 400);
}

async function clickFirst(locators, label) {
  for (const loc of locators) {
    const el = loc.first();
    try {
      if ((await el.count()) && (await el.isVisible())) {
        await el.click({ timeout: 5000 });
        log('点击：', label);
        return true;
      }
    } catch (e) { /* 试下一个 */ }
  }
  return false;
}

async function goToCalendar(page) {
  for (let step = 0; step < 6; step++) {
    if (await hasCalendar(page)) { log('已到达日历页'); return; }
    log(`步骤${step} 当前页面：`, page.url(), '|', await pageSnippet(page));
    if (DEBUG) {
      fs.mkdirSync('debug', { recursive: true });
      await page.screenshot({ path: `debug/step${step}.png`, fullPage: true }).catch(() => {});
    }
    const clicked = await clickFirst([
      page.getByText(/individual admission/i),
      page.getByRole('button', { name: /^tickets?$/i }),
      page.getByRole('link', { name: /^tickets?$/i }),
      page.getByText(/^tickets?$/i),
      page.getByRole('button', { name: /^(continue|next|select|choose)/i }),
    ], `步骤${step}`);
    if (!clicked) break;
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await sleep(2500);
  }
  if (await hasCalendar(page)) return;
  throw new Error('没能进入日历页。当前页面：' + page.url() + ' | ' + (await pageSnippet(page)));
}

// ---------- 调试信息 ----------
async function dump(page, net) {
  fs.mkdirSync('debug', { recursive: true });
  try { fs.writeFileSync('debug/page.html', await page.content()); } catch {}
  try { fs.writeFileSync('debug/body.txt', await page.evaluate(() => document.body.innerText)); } catch {}
  try { await page.screenshot({ path: 'debug/screen.png', fullPage: true }); } catch {}
  fs.writeFileSync('debug/network.txt', net.join('\n'));
}

// ---------- 主流程 ----------
async function main() {
  if (process.env.TEST_NOTIFY === '1') await notify('博尔盖塞监控', '收到这条说明企业微信推送配置成功。');
  if (process.env.CI) await sleep(Math.random() * 15000); // 随机错开几秒，别整点扎堆访问

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    locale: 'en-US', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 1600 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await ctx.newPage();
  const net = [];
  page.on('response', async (r) => {
    const ct = r.headers()['content-type'] || '';
    if (/json/.test(ct) && net.length < 200) net.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });

  try {
    const resp = await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (resp && resp.status() >= 400) throw new Error(`页面返回 HTTP ${resp.status()}，可能被拦截`);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await goToCalendar(page);
    await sleep(1500);

    const prev = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
    const next = {}; const alerts = []; const summary = [];
    const from = toMin(cfg.slotFrom || '00:00'); const to = toMin(cfg.slotTo || '23:59');

    for (const iso of [...cfg.dates].sort()) {
      const r = await checkDate(page, iso);
      const good = r.slots.filter((s) => s.n > 0 && toMin(s.time) >= from && toMin(s.time) <= to);
      const sig = good.map((s) => `${s.time}x${s.n}`).join(',');
      summary.push(`${iso}: ${r.enabled ? '可选' : '不可选'} | 有票场次 ${sig || '无'} ${r.note}`);
      if (sig && sig !== (prev[iso]?.sig || '')) {
        alerts.push(`**${iso}** 有票：${good.map((s) => `${s.time}（${s.n}张）`).join('、')}`);
      } else if (cfg.notifyWhenDateOpens && r.enabled && !prev[iso]?.enabled && !sig) {
        alerts.push(`**${iso}** 日期已开放，暂时没有符合时段的余票`);
      }
      next[iso] = { enabled: r.enabled, sig };
    }
    log('\n' + summary.join('\n'));

    if (alerts.length) {
      await notify('博尔盖塞有票！', alerts.join('\n\n') + `\n\n打开购票页：${cfg.url}`);
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2) + '\n');
    if (DEBUG) await dump(page, net);
  } catch (e) {
    log('出错：', e.message);
    await dump(page, net);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();

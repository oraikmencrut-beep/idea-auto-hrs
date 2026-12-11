// Handler dan alur kritis bot.js diuji dengan stub telegraf/playwright.
// Stub ditulis ke folder sementara saat test berjalan lalu dihapus, jadi tidak ada file tambahan di repo.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import test, { after } from 'node:test'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const WORK = mkdtempSync(join(tmpdir(), 'hrs-handlers-'))
const TOKEN = '999888:dummy-token-uji'

copyFileSync(join(REPO, 'bot.js'), join(WORK, 'bot.js'))
writeFileSync(join(WORK, 'package.json'), JSON.stringify({ name: 'hrs-handlers-run', private: true, type: 'module' }))
writeFileSync(join(WORK, 'hooks.mjs'), `
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
const map = {
  telegraf: pathToFileURL(${JSON.stringify(join(WORK, 'telegraf.mjs'))}).href,
  playwright: pathToFileURL(${JSON.stringify(join(WORK, 'playwright.mjs'))}).href
}
registerHooks({
  resolve(spec, ctx, next) {
    if (map[spec]) return { url: map[spec], shortCircuit: true }
    return next(spec, ctx)
  }
})
`)

writeFileSync(join(WORK, 'telegraf.mjs'), `
export const Markup = {
  keyboard: rows => ({ reply_markup: { keyboard: rows, resize_keyboard: true }, resize() { return this } }),
  inlineKeyboard: rows => ({ reply_markup: { inline_keyboard: rows }, resize() { return this } }),
  button: { url: (t, u) => ({ text: t, url: u }), callback: (t, d) => ({ text: t, callback_data: d }) }
}
export const session = () => (ctx, next) => { ctx.session ??= {}; return next() }

export class Telegraf {
  constructor() {
    this.telegram = {
      sendMessage: async () => ({ message_id: 1 }),
      editMessageText: async () => true,
      editMessageMedia: async () => true,
      getMe: async () => ({ id: 1, username: 'stub' })
    }
    this.registry = { start: [], command: new Map(), hears: new Map(), action: new Map(), on: new Map() }
    globalThis.__captured = this
  }
  use() { return this }
  start(fn) { this.registry.start.push(fn); return this }
  command(name, fn) { this.registry.command.set(name, fn); return this }
  hears(text, fn) { this.registry.hears.set(text, fn); return this }
  action(data, fn) { this.registry.action.set(data, fn); return this }
  on(event, fn) { this.registry.on.set(event, fn); return this }
  catch(fn) { this._catch = fn; return this }
  launch() { return Promise.resolve() }
  stop() { return this }
}
// Antrean job dan statistik resource, dibaca test lewat globalThis.
globalThis.__helpers = null
Object.defineProperty(globalThis, '__helpersSlot', { set(value) { globalThis.__helpers = value }, configurable: true })
`)

writeFileSync(join(WORK, 'playwright.mjs'), `
const stubState = {}
const visible = s => {
  const list = (process.env.STUB_VISIBLE || '').split(',').filter(Boolean)
  const kind = /one-time-code|otp|code i|inputmode=numeric/.test(s) ? 'otp'
    : /type=password/.test(s) ? 'password'
    : /type=submit/.test(s) ? 'submit'
    : /type=email/.test(s) ? 'email'
    : /input\\[type=checkbox\\]/.test(s) ? 'agree'
    : /role=dialog/.test(s) ? 'dialog'
    : /emasuk|login|sign/i.test(s) ? 'login' : 'other'
  // Di halaman asli, tombol submit selalu ikut tampil bersama field password.
  return list.includes(kind) || (kind === 'submit' && list.includes('password'))
}

function locator(selector, page) {
  const self = {
    first: () => self,
    isVisible: async () => visible(selector) && !(page.submitted && /one-time-code|otp|code i|inputmode=numeric/.test(selector)),
    click: async () => {
      if (/type=submit/.test(selector)) page.submitted = true
      if (/label|checkbox/.test(selector)) page.agreeChecked = true
      return true
    },
    check: async () => { page.agreeChecked = true; return true },
    isChecked: async () => page.agreeChecked === true,
    fill: async () => true,
    type: async () => true,
    press: async () => true,
    waitFor: () => new Promise(() => {})
  }
  return self
}

class FakePage {
  constructor() { this.submitted = false; this.agreeChecked = false }
  url() { return process.env.STUB_URL || 'https://www.idea.ai/' }
  on() {}
  async goto(target) {
    globalThis.__visited = (globalThis.__visited || []).concat(String(target || ''))
    const isTrace = String(target || '').includes('/cdn-cgi/trace')
    // Tunnel gagal sekali (proxy mati), percobaan berikutnya tanpa proxy berhasil.
    // Trace cek proxy tidak dihitung agar skenario ERR_TUNNEL tetap menguji login.
    if (process.env.STUB_TUNNEL_FAIL === '1' && !isTrace) {
      stubState.tunnel = (stubState.tunnel || 0) + 1
      if (stubState.tunnel === 1) throw new Error('page.goto: net::ERR_TUNNEL_CONNECTION_FAILED at https://www.idea.ai/')
    }
    if (process.env.STUB_GOTO_FAIL === '1' && !isTrace) return { ok: () => false, status: () => 500 }
    // Cek proxy membaca /cdn-cgi/trace lewat response.text() (negara keluar proxy).
    if (isTrace) return { ok: () => true, status: () => 200, text: async () => 'ip=203.0.113.7\\nloc=' + (globalThis.__traceCountry || 'DE') + '\\nfl=stub\\n' }
    return { ok: () => true, status: () => 200 }
  }
  locator(selector) { return locator(selector, this) }
  // Dipakai checkTrial: ada tidaknya tawaran trial ditentukan env, bukan waktu tunggu.
  getByText() {
    const self = {
      first: () => self,
      waitFor: async () => {
        if (process.env.STUB_OFFER !== '1') throw new Error('tawaran trial tidak terlihat')
      }
    }
    return self
  }
  // Tiga pemanggil: signedIn (arg objek), authNotice (arg selector), turnstileState (tanpa arg).
  async evaluate(fn, arg) {
    // DIAG_PROBE membaca profil browser; dikenali dari sumber fungsinya.
    if (/userAgentData/.test(String(fn))) {
      const probe = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36', webdriver: 'false', platform: 'Win32', cores: 8, memory: 8, plugins: 5, pluginItem: true, screen: '1920x1080', avail: '1920x1040', viewport: '1440x900', outer: '1456x986', uaData: 'Chromium/Google Chrome', glUnmasked: 'ANGLE (Google, Vulkan 1.3.0)', glMaxTex: 16384, audio: 44100, chrome: true, tz: 'Europe/Berlin', offset: -60 }
      if (process.env.STUB_NO_WEBGL === '1') { probe.glUnmasked = ''; probe.glMaxTex = null }
      return probe
    }
    if (arg === undefined) {
      // 'late': dua bacaan pertama belum ada token (sebelum dan sesudah submit),
      // bacaan berikutnya token sudah terbentuk — memicu jalur kirim ulang.
      if (process.env.STUB_TURNSTILE === 'late') {
        stubState.calls = (stubState.calls || 0) + 1
        return { token: stubState.calls > 2, widget: true }
      }
      if (process.env.STUB_TURNSTILE === 'token') return { token: true, widget: true }
      if (process.env.STUB_TURNSTILE === 'none') return { token: false, widget: true }
      return null
    }
    if (arg && typeof arg === 'object') return process.env.STUB_LOGGED_IN === '1'
    // Setelah bot mengirim ulang form (karena token akhirnya terbentuk), situs tidak
    // lagi membalas pesan penolakan.
    if (process.env.STUB_TURNSTILE === 'late') {
      stubState.notices = (stubState.notices || 0) + 1
      if (stubState.notices > 2) return ''
    }
    return process.env.STUB_NOTICE || ''
  }
  async waitForLoadState() {}
  async waitForTimeout() {}
  async screenshot() { return Buffer.from('png-stub') }
}

class FakeBrowser {
  constructor(dir) { this.handlers = {}; this.dir = dir }
  on(ev, fn) { this.handlers[ev] = fn; return this }
  pages() { return [] }
  async newPage() { return new FakePage() }
  async close() { return true }
}

export const chromium = {
  async launch(options) { globalThis.__stubLaunch = options; return new FakeBrowser() },
  // Meniru Playwright asli: path wajib string, kalau undefined keluar TypeError yang sama.
  async launchPersistentContext(dir, options) {
    if (typeof dir !== 'string' || !dir) {
      throw new TypeError("browserType.launchPersistentContext: The 'path' argument must be of type string. Received " + (dir === undefined ? 'undefined' : typeof dir))
    }
    globalThis.__stubLaunch = options
    globalThis.__stubContextDir = dir
    return new FakeBrowser(dir)
  }
}
`)

writeFileSync(join(WORK, 'runner.mjs'), `
import assert from 'node:assert/strict'

const realSetInterval = globalThis.setInterval
const timers = []
globalThis.setInterval = (fn, ms) => { const h = realSetInterval(fn, ms); timers.push(h); return h }

await import('./bot.js')
const bot = globalThis.__captured
const helpers = () => globalThis.__helpers || { scheduleJob: () => Promise.reject(new Error("helpers belum siap")), cancelJobs: () => {}, statsLine: () => "" }
const results = []

function makeCtx(session, extra = {}) {
  const replies = []
  return {
    chat: extra.chat || { id: 12345, type: 'private' },
    from: { id: 12345 },
    message: { text: extra.text, message_id: 1 },
    callbackQuery: { message: { message_id: 1 } },
    session,
    replies,
    reply: async (text) => { replies.push(String(text)); return { message_id: 1 } },
    replyWithPhoto: async (photo, options = {}) => { replies.push(String(options.caption || '')); return { message_id: 1 } },
    answerCbQuery: async () => true,
    deleteMessage: async () => true,
    // Dashboard login diedit di tempat (butir 14), bukan dikirim ulang. Stub mencatat
    // setiap edit ke replies agar teks yang dilihat user tetap bisa diuji.
    telegram: {
      ...bot.telegram,
      editMessageText: async (chatId, id, extra, text) => { replies.push(String(text)); return true },
      editMessageCaption: async (chatId, id, extra, caption) => { replies.push(String(caption)); return true },
      editMessageMedia: async (chatId, id, extra, media) => { replies.push(String((media && media.caption) || '')); return true }
    }
  }
}

function visible(value) { process.env.STUB_VISIBLE = value }
const last = ctx => ctx.replies[ctx.replies.length - 1] || ''
const session = overrides => ({ card: false, account: false, login: null, ...overrides })

// Fingerprint disimpan di data/fingerprint-<chatId>.json (cwd test = WORK).
async function loadFp(ctx) {
  const fs = await import('node:fs/promises')
  const raw = await fs.readFile('data/fingerprint-' + ctx.chat.id + '.json', 'utf8')
  return JSON.parse(raw)
}

async function scenario(name, run) {
  try {
    await run()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, detail: String(error.message || error) })
  }
}

await scenario('/start di chat pribadi menampilkan menu 0/2', async () => {
  const ctx = makeCtx(session())
  await bot.registry.start[0](ctx)
  assert.match(last(ctx), /Persiapan 0\\/2/)
  assert.match(last(ctx), /⬜ VCC siap/)
  assert.match(last(ctx), /Konfirmasi kedua tahap dulu/)
})

await scenario('/start di grup meminta chat pribadi', async () => {
  const ctx = makeCtx(session(), { chat: { id: -100, type: 'group' } })
  await bot.registry.start[0](ctx)
  assert.equal(last(ctx), 'Buka bot di chat pribadi.')
})

await scenario('/status menampilkan kondisi awal', async () => {
  const ctx = makeCtx(session())
  await bot.registry.command.get('status')(ctx)
  assert.match(last(ctx), /Status akun: ⬜ Email disetel/)
  assert.match(last(ctx), /Email: belum diisi/)
  assert.match(last(ctx), /VCC: ⬜ belum/)
  assert.match(last(ctx), /Browser VPS bebas/)
})

await scenario('/status di grup tidak membalas', async () => {
  const ctx = makeCtx(session(), { chat: { id: -100, type: 'group' } })
  await bot.registry.command.get('status')(ctx)
  assert.equal(ctx.replies.length, 0)
})

await scenario('ready_card menandai VCC siap dan menu jadi 1/2', async () => {
  const state = session()
  const ctx = makeCtx(state)
  await bot.registry.action.get('ready_card')(ctx)
  assert.equal(state.card, true)
  assert.match(last(ctx), /Persiapan 1\\/2/)
  assert.match(last(ctx), /✅ VCC siap/)
})

await scenario('Set VCC menawarkan konfirmasi kartu', async () => {
  const ctx = makeCtx(session())
  await bot.registry.hears.get('Set VCC')(ctx)
  assert.match(last(ctx), /kartu untuk diisi langsung di checkout resmi/)
})

await scenario('Set Akun meminta format email|password', async () => {
  const state = session()
  const ctx = makeCtx(state)
  await bot.registry.hears.get('Set Akun')(ctx)
  assert.match(last(ctx), /Format: email\\|password/)
  assert.equal(state.accountSetup.stage, 'askEmail')
})

await scenario('email tanpa sandi ditolak', async () => {
  const state = session({ accountSetup: { stage: 'askEmail' } })
  const ctx = makeCtx(state, { text: 'nama@example.com' })
  await bot.registry.on.get('text')(ctx)
  assert.match(last(ctx), /Format: email\\|password/)
  assert.equal(state.login, null)
})

await scenario('teks bukan email ditolak', async () => {
  const state = session({ accountSetup: { stage: 'askEmail' } })
  const ctx = makeCtx(state, { text: 'bukan-email|rahasia123' })
  await bot.registry.on.get('text')(ctx)
  assert.match(last(ctx), /Format: email\\|password/)
  assert.equal(state.login, null)
})

await scenario('Set Akun dengan proxy melaporkan negara proxy sebelum login', async () => {
  visible('email,password')
  const proxyState = session({
    fp: { tz: 'Europe/Berlin', active: 0, proxies: [{ server: 'http://res-id:gp_x@1.2.3.4:8080', label: '1.2.3.4:8080', username: 'res-id', password: 'gp_x' }] }
  })
  const proxyCtx = makeCtx(proxyState)
  await bot.registry.hears.get('Set Akun')(proxyCtx)
  proxyCtx.message = { text: 'nama@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(proxyCtx)
  assert.ok(proxyCtx.replies.some(r => r.includes('Memeriksa proxy 1.2.3.4:8080 (#1/1)')))
  assert.ok(proxyCtx.replies.some(r => r.includes('login ke idea.ai dengan negara DE (IP 203.0.113.7)')),
    'balasan: ' + proxyCtx.replies.join(' | '))
  assert.equal(proxyState.account, 'login')
})

await scenario('Zona waktu mengikuti negara proxy yang berbeda (DE -> Asia/Tokyo untuk JP)', async () => {
  const jpState = session({
    fp: { tz: 'Europe/Berlin', active: 0, proxies: [{ server: 'http://res-id:gp_x@5.6.7.8:8080', label: '5.6.7.8:8080', username: 'res-id', password: 'gp_x' }] }
  })
  const jpCtx = makeCtx(jpState, { chat: { id: 987654, type: 'private' } })
  // Stub trace diarahkan ke loc=JP hanya untuk skenario ini.
  const previous = globalThis.__traceCountry
  globalThis.__traceCountry = 'JP'
  try {
    await bot.registry.hears.get('Set Akun')(jpCtx)
    jpCtx.message = { text: 'nama@example.com|rahasia123', message_id: 1 }
    await bot.registry.on.get('text')(jpCtx)
    assert.ok(jpCtx.replies.some(r => r.includes('dengan negara JP') && r.includes('Zona waktu disesuaikan: Asia/Tokyo')),
      'balasan: ' + jpCtx.replies.join(' | '))
    assert.equal(jpState.fp.tz, 'Asia/Tokyo')
  } finally {
    if (previous === undefined) delete globalThis.__traceCountry
    else globalThis.__traceCountry = previous
  }
})

await scenario('Diagnostik melaporkan negara proxy dalam satu pesan yang diedit', async () => {
  const diagState = session({
    fp: { tz: 'Europe/Berlin', active: 0, proxies: [{ server: 'http://res-id:gp_x@1.2.3.4:8080', label: '1.2.3.4:8080', username: 'res-id', password: 'gp_x' }] }
  })
  const diagCtx = makeCtx(diagState, { chat: { id: 555001, type: 'private' } })
  globalThis.__traceCountry = 'DE'
  try {
    await bot.registry.action.get('fp_diag')(diagCtx)
  } finally {
    delete globalThis.__traceCountry
  }
  assert.ok(diagCtx.replies.some(r => r.includes('🔍 Diagnostik…')), 'balasan: ' + diagCtx.replies.join(' | '))
  assert.ok(diagCtx.replies.some(r => r.includes('🔍 Diagnostik browser') && r.includes('Negara keluar: DE')),
    'balasan: ' + diagCtx.replies.join(' | '))
})

await scenario('Diagnostik memakai build channel dan membaca profil setelah halaman idea.ai terbuka', async () => {
  const diagState = session({ fp: { tz: 'Europe/Berlin', active: 0, proxies: [] } })
  const buildCtx = makeCtx(diagState, { chat: { id: 555002, type: 'private' } })
  globalThis.__visited = []
  await bot.registry.action.get('fp_diag')(buildCtx)
  const report = buildCtx.replies.find(r => r.includes('🔍 Diagnostik browser')) || ''
  assert.ok(report.includes('Build: channel chromium'), 'laporan: ' + report)
  assert.ok(report.includes('Client Hints: Chromium/Google Chrome'), 'laporan: ' + report)
  assert.ok(!report.includes('Client Hints tidak ada'), 'laporan: ' + report)
  assert.ok(!report.includes('HeadlessChrome'), 'laporan: ' + report)
  // Chrome asli melaporkan webdriver false dan plugins berisi lima entri; keduanya
  // tidak boleh muncul sebagai masalah.
  assert.ok(report.includes('webdriver: false'), 'laporan: ' + report)
  assert.ok(!report.includes('navigator.webdriver'), 'laporan: ' + report)
  assert.ok(report.includes('plugins: 5'), 'laporan: ' + report)
  // Layar desktop 1920x1080 dengan jendela 1456x986: screen dan outer tidak boleh
  // sama dengan viewport, dan WebGL harus ada.
  assert.ok(report.includes('Layar 1920x1080') && report.includes('outer 1456x986'), 'laporan: ' + report)
  assert.ok(!report.includes('layar = viewport'), 'laporan: ' + report)
  assert.ok(!report.includes('WebGL tidak ada'), 'laporan: ' + report)
  // Probe sebelumnya jalan di about:blank, yang selalu melaporkan Client Hints hilang.
  const visited = globalThis.__visited || []
  const traceAt = visited.findIndex(u => u.includes('cdn-cgi/trace'))
  assert.ok(traceAt >= 0, 'kunjungan: ' + visited.join(' | '))
  assert.ok(visited.slice(traceAt + 1).some(u => u.includes('idea.ai')), 'kunjungan: ' + visited.join(' | '))
  delete globalThis.__visited
})

await scenario('Diagnostik menandai WebGL yang hilang di container', async () => {
  const noGlState = session({ fp: { tz: 'Europe/Berlin', active: 0, proxies: [] } })
  const noGlCtx = makeCtx(noGlState, { chat: { id: 555004, type: 'private' } })
  process.env.STUB_NO_WEBGL = '1'
  try {
    await bot.registry.action.get('fp_diag')(noGlCtx)
  } finally {
    delete process.env.STUB_NO_WEBGL
  }
  const noGlReport = noGlCtx.replies.find(r => r.includes('🔍 Diagnostik browser')) || ''
  assert.ok(noGlReport.includes('WebGL tidak ada'), 'laporan: ' + noGlReport)
})

const state = session()
const ctx = makeCtx(state)

await scenario('jalur kritis: Set Akun -> email|password mengisi form login', async () => {
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(ctx)
  ctx.message = { text: 'nama@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(ctx)
  assert.equal(state.email, 'nama@example.com')
  assert.equal(state.login?.email, 'nama@example.com')
  assert.equal(state.account, 'login')
  assert.ok(ctx.replies.some(r => r.includes('🔐 Login dari VPS')))
  assert.ok(ctx.replies.some(r => r.includes('🔐 Login dari VPS')))
})

await scenario('jalur kritis: Login + Daftar -> situs meminta OTP', async () => {
  visible('otp')
  const before = Date.now()
  await bot.registry.action.get('account_submit')(ctx)
  assert.equal(state.account, 'otp')
  assert.equal(state.login.step, 'otp')
  assert.ok(state.login.deadline >= before + 9 * 60_000)
  assert.ok(ctx.replies.some(r => r.includes('Situs meminta verifikasi OTP')))
})

await scenario('OTP 3 digit ditolak (batas bawah)', async () => {
  const before = ctx.replies.length
  ctx.message = { text: '123', message_id: 1 }
  await bot.registry.on.get('text')(ctx)
  assert.equal(last(ctx), 'Kirim kode sebagai angka saja, 4–8 digit.')
  assert.equal(ctx.replies.length, before + 1)
})

await scenario('OTP 9 digit ditolak (batas atas)', async () => {
  ctx.message = { text: '123456789', message_id: 1 }
  await bot.registry.on.get('text')(ctx)
  assert.equal(last(ctx), 'Kirim kode sebagai angka saja, 4–8 digit.')
})

await scenario('OTP bukan angka ditolak', async () => {
  ctx.message = { text: '12ab', message_id: 1 }
  await bot.registry.on.get('text')(ctx)
  assert.equal(last(ctx), 'Kirim kode sebagai angka saja, 4–8 digit.')
})

await scenario('OTP 4 digit diterima dan percobaan dihitung', async () => {
  visible('otp,submit')
  ctx.message = { text: '1234', message_id: 1 }
  await bot.registry.on.get('text')(ctx)
  assert.ok(ctx.replies.some(r => r.includes('Mengirim OTP 1/3')))
  assert.equal(state.login.attempt, 1)
  assert.match(last(ctx), /❌ OTP belum diterima \\(1\\/3\\)/)
})

await scenario('/batal menutup penautan yang berjalan', async () => {
  await bot.registry.command.get('batal')(ctx)
  assert.equal(state.login, null)
  assert.match(last(ctx), /Penautan dibatalkan\\. Sesi VPS akun ini tetap tersimpan/)
})

await scenario('/batal tanpa penautan memberi info', async () => {
  const idle = makeCtx(session())
  await bot.registry.command.get('batal')(idle)
  assert.equal(last(idle), 'Tidak ada penautan akun yang berjalan.')
})

await scenario('/lepaskan mengosongkan email akun', async () => {
  const leave = makeCtx(session({ email: 'nama@example.com', dir: '.sessions/12345', account: 'manual' }))
  await bot.registry.command.get('lepaskan')(leave)
  assert.equal(leave.session.email, null)
  assert.equal(leave.session.account, false)
  assert.equal(last(leave), 'Sesi VPS akun ini dilepas.')
})

// Regresi: dulu openLogin membaca login.dir yang tidak pernah diisi sehingga
// launchPersistentContext menerima undefined dan gagal sebelum halaman terbuka.
await scenario('folder sesi dikirim sebagai string ke launchPersistentContext', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  delete globalThis.__stubContextDir
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  assert.equal(globalThis.__stubContextDir, '.sessions/12345')
  assert.equal(fresh.login.dir, '.sessions/12345')
  assert.equal(fresh.login.chatId, 12345)
  assert.ok(!link.replies.some(r => r.includes('Gagal membuka halaman login')), link.replies.join(' / '))
  assert.ok(link.replies.some(r => r.includes('🔐 Login dari VPS')))
})

// Regresi: --disable-gpu + --disable-software-rasterizer mematikan SwiftShader sehingga
// getContext('webgl') null — pola server yang jelas. Diuji di container tanpa GPU:
// dengan keduanya WebGL null, tanpanya ANGLE/SwiftShader hidup.
await scenario('bendera Chromium tidak mematikan WebGL', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  const args = globalThis.__stubLaunch?.args || []
  assert.ok(!args.includes('--disable-gpu'), args.join(' '))
  assert.ok(!args.includes('--disable-software-rasterizer'), args.join(' '))
  assert.ok(args.includes('--enable-unsafe-swiftshader'), args.join(' '))
  assert.ok(args.includes('--use-angle=swiftshader'), args.join(' '))
})

await scenario('ganti mode ke Daftar mengisi ulang form dan mencentang persetujuan', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,dialog,agree')
  await bot.registry.action.get('account_mode_register')(link)
  assert.equal(fresh.login.mode, 'register')
  assert.equal(fresh.login.page.agreeChecked, true)
  assert.ok(link.replies.some(r => r.includes('Mode diganti ke Daftar')), link.replies.join(' / '))
})

await scenario('penolakan situs diteruskan apa adanya dan akun jadi manual', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_NOTICE = 'The password you entered for the email address is incorrect.'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  assert.equal(fresh.account, 'manual')
  assert.equal(fresh.login.step, 'error')
  assert.ok(link.replies.some(r => r.includes('Situs menolak form') && r.includes('is incorrect')), link.replies.join(' / '))
})

await scenario('penolakan anti-bot dijelaskan berbeda dari salah sandi', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_NOTICE = 'We could not verify that you are human. Please try again.'
  process.env.STUB_TURNSTILE = 'none'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  delete process.env.STUB_TURNSTILE
  assert.equal(fresh.account, 'manual')
  assert.ok(link.replies.some(r => r.includes('pemeriksaan anti-bot')), link.replies.join(' / '))
  assert.ok(link.replies.some(r => r.includes('Proxy: tidak ada') && r.includes('IP datacenter')), link.replies.join(' / '))
  assert.ok(link.replies.some(r => r.includes('Cloudflare TIDAK memberi token')), link.replies.join(' / '))
})

await scenario('modal tertutup setelah kirim dianggap berhasil login', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_LOGGED_IN = '1'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_LOGGED_IN
  assert.equal(fresh.account, 'confirmed')
  assert.ok(link.replies.some(r => r.includes('Berhasil login ke akun akun.uji@example.com')), link.replies.join(' / '))
})

await scenario('fingerprint: tombol menampilkan zona waktu dan proxy aktif', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.hears.get('🧬 Fingerprint')(link)
  const text = last(link)
  assert.match(text, /Fingerprint/)
  assert.match(text, /Zona waktu: /)
  assert.match(text, /Proxy: tanpa proxy/)
})

await scenario('fingerprint: zona waktu valid disimpan, yang salah ditolak', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.action.get('fp_tz')(link)
  assert.equal(fp.fpSetup, 'tz')
  link.message = { text: 'Bukan/Zona', message_id: 1 }
  await bot.registry.on.get('text')(link)
  assert.match(last(link), /tidak dikenal/)
  assert.equal(fp.fpSetup, 'tz')
  link.message = { text: 'Asia/Jakarta', message_id: 2 }
  await bot.registry.on.get('text')(link)
  assert.equal(fp.fpSetup, null)
  assert.equal((await loadFp(link)).tz, 'Asia/Jakarta')
})

await scenario('fingerprint: proxy valid disimpan, baris rusak diabaikan', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://user:rahasia@1.2.3.4:8080\\nbukan-proxy\\nsocks5://5.6.7.8:1080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  const saved = await loadFp(link)
  assert.equal(saved.proxies.length, 2)
  assert.equal(saved.proxies[0].server, 'http://1.2.3.4:8080')
  assert.equal(saved.proxies[0].username, 'user')
  assert.equal(saved.proxies[1].server, 'socks5://5.6.7.8:1080')
})

await scenario('rotasi proxy otomatis saat situs menandai browser sebagai bot', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://1.1.1.1:8080\\nhttp://2.2.2.2:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_NOTICE = 'We could not verify that you are human. Please try again.'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  assert.equal((await loadFp(link)).active, 1)
  assert.ok(fp.login.retries >= 1)
  assert.ok(link.replies.some(r => r.includes('Browser terdeteksi situs. Proxy diganti ke #2/2')), link.replies.join(' / '))
})

await scenario('situs minta verifikasi email: akun dibuat, bukan dianggap gagal', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,dialog,submit')
  process.env.STUB_NOTICE = 'Check your inbox to verify your email address.'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  assert.equal(fresh.login.step, 'verify')
  assert.equal(fresh.account, 'manual')
  assert.ok(link.replies.some(r => r.includes('verifikasi email')), link.replies.join(' / '))
})

await scenario('proses ulang menghapus folder sesi browser lalu login ulang dari awal', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  const fs = await import('node:fs/promises')
  await fs.writeFile('.sessions/12345/marker.txt', 'sisa sesi lama')
  delete globalThis.__stubContextDir
  await bot.registry.action.get('account_refill')(link)
  const kept = await fs.access('.sessions/12345/marker.txt').then(() => true, () => false)
  assert.equal(kept, false, 'folder sesi lama belum dihapus')
  assert.equal(globalThis.__stubContextDir, '.sessions/12345')
  assert.equal(fresh.login.step, 'filled')
  assert.ok(link.replies.some(r => r.includes('Sesi browser baru dibuat')), link.replies.join(' / '))
})

await scenario('daftar proxy tetap utuh setelah proses ulang', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://1.1.1.1:8080\\nhttp://2.2.2.2:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  await bot.registry.action.get('account_refill')(link)
  const saved = await loadFp(link)
  assert.equal(saved.proxies.length, 2)
  assert.equal(saved.proxies[1].server, 'http://2.2.2.2:8080')
})

await scenario('proxy dipulihkan dari salinan cadangan saat file utama hilang', async () => {
  const fp = session()
  const link = makeCtx(fp)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://9.9.9.9:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  const fs = await import('node:fs/promises')
  await fs.rm('data/fingerprint-12345.json')
  const again = makeCtx(session())
  await bot.registry.hears.get('🧬 Fingerprint')(again)
  assert.match(last(again), /9\\.9\\.9\\.9:8080/)
  assert.equal((await loadFp(again)).proxies.length, 1)
})

// ── Klaim trial (Mulai Proses), kontrol proxy manual, OTP ulang, status akun ──
// Kode di bawah ini hidup di dalam template literal: garis miring dan baris baru
// ditulis lewat includes() dan SEP supaya tidak perlu escape.
const SEP = String.fromCharCode(10)
const joined = ctx => ctx.replies.join(SEP)
// checkTrial memperbarui pesan (caption foto) alih-alih membalas, jadi edit ikut dicatat.
function captureEdits(ctx) {
  ctx.telegram = {
    ...bot.telegram,
    editMessageText: async (chatId, id, extra, text) => { ctx.replies.push(String(text)); return true },
    editMessageMedia: async (chatId, id, extra, media) => { ctx.replies.push(String((media && media.caption) || '')); return true }
  }
  return ctx
}

await scenario('Mulai Proses tanpa VCC hanya menampilkan menu, browser tidak dijalankan', async () => {
  const ctx = makeCtx(session())
  await bot.registry.hears.get('▶️ Mulai Proses')(ctx)
  assert.ok(last(ctx).includes('Persiapan 0/2'), last(ctx))
  assert.equal(joined(ctx).includes('Cek penawaran'), false)
})

await scenario('Mulai Proses menolak saat penautan akun masih berjalan', async () => {
  const ctx = makeCtx(session({ card: true, account: 'login', login: { step: 'otp' } }))
  await bot.registry.hears.get('▶️ Mulai Proses')(ctx)
  assert.ok(last(ctx).includes('Penautan akun belum selesai'), last(ctx))
  assert.equal(joined(ctx).includes('Cek penawaran'), false)
})

await scenario('cek trial gagal di tahap 2 dilaporkan gagal, bukan sukses', async () => {
  process.env.STUB_GOTO_FAIL = '1'
  try {
    const ctx = captureEdits(makeCtx(session({ card: true, account: 'confirmed' })))
    await bot.registry.command.get('trial')(ctx)
    const text = joined(ctx)
    assert.ok(text.includes('Gagal di tahap 2/4'), text)
    assert.equal(text.includes('Tawaran trial terlihat'), false)
  } finally { delete process.env.STUB_GOTO_FAIL }
})

await scenario('cek trial 4/4 melaporkan tawaran terlihat lalu melepas kunci browser', async () => {
  process.env.STUB_OFFER = '1'
  try {
    const ctx = captureEdits(makeCtx(session({ card: true, account: 'manual' })))
    await bot.registry.hears.get('▶️ Mulai Proses')(ctx)
    const text = joined(ctx)
    assert.ok(text.includes('4/4'), text)
    assert.ok(text.includes('Tawaran trial terlihat'), text)
    const again = makeCtx(session({ card: true, account: 'manual' }))
    await bot.registry.command.get('trial')(again)
    assert.equal(joined(again).includes('Browser lagi dipakai'), false)
  } finally { delete process.env.STUB_OFFER }
})

await scenario('proxy berikutnya memutar #1 ke #2 lalu kembali ke #1', async () => {
  const link = makeCtx(session())
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: ['http://5.5.5.5:8080', 'http://6.6.6.6:8080'].join(SEP), message_id: 1 }
  await bot.registry.on.get('text')(link)
  const next = makeCtx(session())
  await bot.registry.action.get('fp_next')(next)
  assert.ok(last(next).includes('#2/2'), last(next))
  assert.equal((await loadFp(next)).active, 1)
  await bot.registry.action.get('fp_next')(next)
  assert.ok(last(next).includes('#1/2'), last(next))
  assert.equal((await loadFp(next)).active, 0)
})

await scenario('proxy berikutnya menolak saat proxy kurang dari dua', async () => {
  const link = makeCtx(session())
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://7.7.7.7:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  const next = makeCtx(session())
  await bot.registry.action.get('fp_next')(next)
  assert.ok(last(next).includes('minimal 2 proxy'), last(next))
  assert.equal((await loadFp(next)).active, 0)
})

await scenario('baris proxy tidak valid diabaikan dan tidak menyimpan apa pun', async () => {
  const link = makeCtx(session())
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: ['ftp://1.2.3.4:21', '1.2.3.4', 'http://user:sandi@host.tanpa.port'].join(SEP), message_id: 1 }
  await bot.registry.on.get('text')(link)
  assert.ok(last(link).includes('Tidak ada proxy yang valid'), last(link))
  const saved = await loadFp(link)
  assert.equal(saved.proxies.length, 1, 'daftar lama tidak boleh berubah')
  assert.equal(saved.proxies[0].server, 'http://7.7.7.7:8080')
})

await scenario('hapus semua proxy mengosongkan daftar dan mengembalikan tanpa proxy', async () => {
  const link = makeCtx(session())
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: ['http://8.8.8.8:8080', 'http://8.8.4.4:8080'].join(SEP), message_id: 1 }
  await bot.registry.on.get('text')(link)
  await bot.registry.action.get('fp_clear')(link)
  assert.ok(last(link).includes('Daftar proxy dihapus'), last(link))
  const saved = await loadFp(link)
  assert.deepEqual(saved.proxies, [])
  assert.equal(saved.active, 0)
})

await scenario('kirim ulang OTP mereset percobaan hanya saat OTP diminta', async () => {
  const login = { step: 'otp', attempt: 2, mode: 'login' }
  const ctx = makeCtx(session({ account: 'otp', login }))
  await bot.registry.action.get('account_resend')(ctx)
  assert.equal(login.attempt, 0)
  assert.equal(ctx.session.account, 'otp')
  assert.ok(last(ctx).includes('Kirim form untuk meminta kode baru'), last(ctx))

  const idle = makeCtx(session())
  const answers = []
  idle.answerCbQuery = async text => { answers.push(String(text || '')); return true }
  await bot.registry.action.get('account_resend')(idle)
  assert.ok(answers.join(' ').includes('OTP tidak sedang diminta'), answers.join(' '))
  assert.equal(idle.replies.length, 0, 'tidak boleh membalas saat OTP tidak diminta')
})

await scenario('OTP keempat ditolak saat batas IDEA_OTP_MAX sudah tercapai', async () => {
  const login = { step: 'otp', attempt: 3, mode: 'login' }
  const ctx = makeCtx(session({ account: 'otp', login }), { text: '1234' })
  await bot.registry.on.get('text')(ctx)
  assert.ok(last(ctx).includes('Batas 3 kali kirim OTP tercapai'), last(ctx))
  assert.equal(login.attempt, 3, 'percobaan tidak boleh bertambah setelah batas')
  assert.equal(ctx.session.account, 'otp')
  assert.equal(joined(ctx).includes('Mengirim OTP 4/3'), false)
})

await scenario('tandai sudah login menandai akun manual tanpa verifikasi bot', async () => {
  const ctx = makeCtx(session({ account: 'login' }))
  await bot.registry.action.get('account_done')(ctx)
  assert.equal(ctx.session.account, 'manual')
  assert.ok(last(ctx).includes('Ditandai sudah login oleh user'), last(ctx))
})

await scenario('batal penautan mengembalikan status akun ke email', async () => {
  const ctx = makeCtx(session({ account: 'login', email: 'akun.uji@example.com' }))
  await bot.registry.action.get('account_cancel')(ctx)
  assert.equal(ctx.session.account, 'email')
  assert.ok(last(ctx).includes('Penautan dibatalkan'), last(ctx))
})

await scenario('penolakan anti-bot menyebut proxy yang dipakai, bukan menyuruh menambah proxy', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://1.1.1.1:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_NOTICE = 'We could not verify that you are human. Please try again.'
  process.env.STUB_TURNSTILE = 'token'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  delete process.env.STUB_TURNSTILE
  const caption = link.replies.find(r => r.includes('pemeriksaan anti-bot')) || ''
  assert.ok(caption.includes('Proxy: 1.1.1.1:8080 (#1/1)'), link.replies.join(' / '))
  assert.ok(caption.includes('Cloudflare sudah memberi token'), caption)
  assert.ok(caption.includes('Tambah minimal satu proxy lagi'), caption)
  assert.ok(!caption.includes('IP datacenter'), caption)
  // Fingerprint tersimpan per chat id dan semua skenario memakai chat 12345, jadi file
  // yang dibuat di sini dibersihkan lagi supaya skenario sesudahnya mulai tanpa proxy.
  const fs = await import('node:fs/promises')
  await fs.rm('data/fingerprint-' + link.chat.id + '.json', { force: true })
  delete fresh.session
  delete fresh.fp
})

await scenario('token Cloudflare muncul belakangan, form dikirim ulang sekali tanpa ganti proxy', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://1.1.1.1:8080', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  await bot.registry.hears.get('Set Akun')(link)
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  visible('email,password,submit')
  process.env.STUB_NOTICE = 'We could not verify that you are human. Please try again.'
  process.env.STUB_TURNSTILE = 'late'
  await bot.registry.action.get('account_submit')(link)
  delete process.env.STUB_NOTICE
  delete process.env.STUB_TURNSTILE
  assert.equal(fresh.login.reshot, true, 'form tidak dikirim ulang')
  assert.equal(fresh.login.turnstile?.token, true, 'status token tidak diperbarui')
  // Proxy tidak diputar untuk kasus ini: tokennya akhirnya ada, jadi bukan IP yang ditolak.
  assert.equal(fresh.fp?.active || 0, 0)
})

await scenario('proxy menolak koneksi (ERR_TUNNEL): bot lanjut tanpa proxy dan memberi tahu', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  visible('email,password') 
  await bot.registry.action.get('fp_proxy')(link)
  link.message = { text: 'http://127.0.0.1:9', message_id: 1 }
  await bot.registry.on.get('text')(link)
  await bot.registry.hears.get('Set Akun')(link)
  process.env.STUB_TUNNEL_FAIL = '1'
  link.message = { text: 'akun.uji@example.com|rahasia123', message_id: 1 }
  await bot.registry.on.get('text')(link)
  delete process.env.STUB_TUNNEL_FAIL
  assert.ok(link.replies.some(r => r.includes('menolak koneksi') && r.includes('TANPA proxy')), link.replies.join(' / '))
  assert.equal(fresh.login.directFallback, true, 'fallback tanpa proxy tidak dipakai')
  assert.equal(fresh.login.step !== 'error', true, link.replies.join(' / '))
})

// Skenario queue/monitoring diuji langsung pada modul bot (butir 15): antrean menolak
// job kelebihan, batas env dibaca, dan /batal mengosongkan antrean.
await scenario('antrean browser: job kelebihan ditolak, statsLine melaporkan job dan RAM', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  const leaking = []
  for (let i = 0; i < 6; i += 1) {
    const p = helpers().scheduleJob(link.chat.id, 'uji-' + i, async () => {
      await new Promise(resolve => setTimeout(resolve, 300))
      return 'ok-' + i
    })
    if (i < 5) leaking.push(p)
    else await assert.rejects(p, /antrean penuh|sibuk/i, 'job ke-6 harus ditolak')
  }
  const done = await Promise.all(leaking)
  assert.deepEqual(done, ['ok-0', 'ok-1', 'ok-2', 'ok-3', 'ok-4'])
  const stats = helpers().statsLine()
  assert.ok(stats.includes('MB · heap') && stats.includes('job 0 aktif/0 antre'), 'statsLine salah: ' + stats)
})

await scenario('job yang menggantung dipotong batas waktu IDEA_JOB_TIMEOUT_MIN', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  const slow = helpers().scheduleJob(link.chat.id, 'lambat', () => new Promise(() => {}))
  await assert.rejects(slow, /melebihi batas waktu/, 'job harus dibatalkan oleh timeout')
})

await scenario('cancelJobs mengosongkan antrean untuk satu chat', async () => {
  const fresh = session()
  const link = makeCtx(fresh)
  const first = helpers().scheduleJob(link.chat.id, 'a', () => new Promise(() => {}))
  const second = helpers().scheduleJob(link.chat.id, 'b', () => 'fine').catch(error => 'ditolak: ' + error.message)
  await new Promise(resolve => setTimeout(resolve, 30))
  helpers().cancelJobs(link.chat.id)
  assert.equal((await second).includes('dibatalkan'), true, 'job antrean harus batal')
  await assert.rejects(first, /dibatalkan/, 'job aktif yang menggantung dibatalkan timeoutnya')
})

for (const timer of timers) clearInterval(timer)
for (const line of results) console.log('RESULT ' + JSON.stringify(line))
process.exit(0)
`)

writeFileSync(join(WORK, 'start.mjs'), `
await import('./bot.js')
console.log('STARTED')
process.exit(0)
`)

after(() => rmSync(WORK, { recursive: true, force: true }))

function spawn(file, env = {}) {
  const out = spawnSync('node', ['--import', join(WORK, 'hooks.mjs'), join(WORK, file)], {
    cwd: WORK,
    // Penantian hasil form dipersingkat: yang diuji logikanya, bukan durasi tunggu.
    // Batas job 12 detik: cukup di atas jeda pengetikan human-like, tapi tetap jauh
    // di bawah 15 menit sehingga skenario "job menggantung" cepat selesai.
    env: { ...process.env, BOT_TOKEN: TOKEN, IDEA_RESULT_TIMEOUT_S: '0', IDEA_TURNSTILE_WAIT_S: '0', IDEA_DATA_BACKUP_DIR: join(WORK, 'backup'), IDEA_JOB_TIMEOUT_MIN: '0.2', ...env },
    encoding: 'utf8',
    timeout: 180000
  })
  return { status: out.status, out: (out.stdout || '') + (out.stderr || '') }
}

const run = spawn('runner.mjs')
const results = new Map(
  run.out.split('\n')
    .filter(line => line.startsWith('RESULT '))
    .map(line => { const r = JSON.parse(line.slice(7)); return [r.name, r] })
)

for (const name of [...results.keys()]) {
  test(name, () => {
    const result = results.get(name)
    assert.ok(result, 'skenario tidak dijalankan:\n' + run.out)
    assert.ok(result.ok, result.detail)
  })
}

test('seluruh skenario handler selesai tanpa error', () => {
  assert.equal(run.status, 0, run.out)
  assert.equal(results.size, 55, 'jumlah skenario berubah:\n' + run.out)
})

// Batas keamanan URL: hanya HTTPS resmi idea.ai yang diterima.
for (const [label, env, expected] of [
  ['IDEA_TRIAL_URL http ditolak', { IDEA_TRIAL_URL: 'http://www.idea.ai/' }, /IDEA_TRIAL_URL harus berupa URL HTTPS resmi Idea\.ai/],
  ['IDEA_TRIAL_URL domain tiruan ditolak', { IDEA_TRIAL_URL: 'https://idea.ai.evil.example/' }, /IDEA_TRIAL_URL harus berupa URL HTTPS resmi Idea\.ai/],
  ['IDEA_LOGIN_URL domain lain ditolak', { IDEA_LOGIN_URL: 'https://evil.example/masuk' }, /IDEA_LOGIN_URL harus berupa URL HTTPS resmi Idea\.ai/],
  ['IDEA_LOGIN_URL dengan port ditolak', { IDEA_LOGIN_URL: 'https://www.idea.ai:8443/masuk' }, /IDEA_LOGIN_URL harus berupa URL HTTPS resmi Idea\.ai/]
]) {
  test(label, () => {
    const result = spawn('start.mjs', env)
    assert.notEqual(result.status, 0, result.out)
    assert.match(result.out, expected)
  })
}

test('IDEA_LOGIN_URL resmi diterima', () => {
  const result = spawn('start.mjs', { IDEA_LOGIN_URL: 'https://www.idea.ai/masuk' })
  assert.equal(result.status, 0, result.out)
  assert.match(result.out, /STARTED/)
})

test('BOT_TOKEN kosong menghentikan startup', () => {
  const result = spawn('start.mjs', { BOT_TOKEN: '' })
  assert.notEqual(result.status, 0, result.out)
  assert.match(result.out, /Isi BOT_TOKEN di \.env/)
})

import { Telegraf, Markup, session } from 'telegraf'
import { chromium } from 'playwright'

// Alur auth idea.ai diperiksa langsung ke situs (2026-12-10): login bukan halaman
// terpisah, melainkan modal div[role=dialog] di beranda yang dibuka tombol "Log in".
// Modal selalu terbuka dalam mode Daftar; mode Masuk dipilih lewat span di paragraf
// "Already have an account? Log in". Pesan kesalahan situs muncul di paragraf yang sama.
// Semua selector bisa ditimpa dari .env tanpa menyentuh kode ini.
const dialog = '[role=dialog]'
const sel = {
  dialog,
  openAuth: process.env.IDEA_SEL_OPEN_AUTH || 'header button:has-text("Log in"):visible, button:has-text("Log in"):visible',
  modeLogin: process.env.IDEA_SEL_MODE_LOGIN || dialog + ' p span:has-text("Log in"), ' + dialog + ' p button:has-text("Log in")',
  modeRegister: process.env.IDEA_SEL_MODE_REGISTER || dialog + ' p span:has-text("Register"), ' + dialog + ' p button:has-text("Register")',
  submitLogin: process.env.IDEA_SEL_SUBMIT_LOGIN || dialog + ' button[type=submit]:has-text("Log in")',
  submitRegister: process.env.IDEA_SEL_SUBMIT_REGISTER || dialog + ' button[type=submit]:has-text("Register")',
  notice: process.env.IDEA_SEL_NOTICE || dialog + ' p',
  email: process.env.IDEA_SEL_EMAIL || dialog + ' input[name=email], input[type=email], input[autocomplete=email]',
  password: process.env.IDEA_SEL_PASSWORD || dialog + ' input[name=password], input[type=password]',
  agree: process.env.IDEA_SEL_AGREE || dialog + ' input[type=checkbox]',
  agreeRegister: process.env.IDEA_SEL_AGREE_REGISTER || dialog + ' label:has-text("Privacy Policy")',
  agreeRemember: process.env.IDEA_SEL_AGREE_REMEMBER || dialog + ' label:has-text("Remember me")',
  otp: process.env.IDEA_SEL_OTP || 'input[autocomplete=one-time-code], input[name*=otp i], input[name*=code i], input[inputmode=numeric]',
  submit: process.env.IDEA_SEL_SUBMIT || dialog + ' button[type=submit]:has-text("Register"), ' + dialog + ' button[type=submit]:has-text("Log in"), ' + dialog + ' button[type=submit]'
}
// Mode form: "login" memakai akun yang sudah ada, "register" membuat akun baru.
const AUTH_MODE = process.env.IDEA_AUTH_MODE === 'register' ? 'register' : 'login'
// Kalimat kesalahan yang dipakai situs (mis. "The password you entered ... is incorrect").
const AUTH_ERROR_RE = /(incorrect|wrong password|not registered|no account|already (?:registered|exists|in use)|invalid|opps|something went wrong|required|at least \d+|too short|blocked|suspended|could ?n[o']t|could not)/i
// Situs menolak bukan karena kredensial, tapi karena proteksi anti-bot (reCAPTCHA/Cloudflare).
const HUMAN_CHECK_RE = /(verify that you are human|verify you are human|are you human|unusual traffic|captcha)/i
// Proxy mati atau kredensialnya salah muncul sebagai error tunnel Chromium, bukan error situs.
const PROXY_TUNNEL_RE = /(ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_SOCKS_CONNECTION_FAILED|ERR_INVALID_AUTH_CREDENTIALS|ERR_MANDATORY_PROXY_CONFIGURATION_FAILED|ERR_PROXY_AUTH_UNSUPPORTED)/i
// Chromium headless bawaan menuliskan "HeadlessChrome" di user agent dan itu langsung
// ditandai bot. Channel "chromium" memakai headless baru dengan profil yang lebih wajar.
const BROWSER_CHANNEL = process.env.IDEA_BROWSER_CHANNEL === 'none' ? '' : (process.env.IDEA_BROWSER_CHANNEL || 'chromium')
const BROWSER_UA = process.env.IDEA_BROWSER_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
const LAUNCH_OPTIONS = {
  headless: true,
  viewport: { width: 1440, height: 900 },
  locale: 'en-US',
  timezoneId: process.env.IDEA_BROWSER_TZ || 'Europe/Berlin',
  userAgent: BROWSER_UA,
  // --enable-unsafe-swiftshader: tanpa ini Chrome baru menolak WebGL di container tanpa
  // GPU, sehingga WebGL hilang sama sekali — penanda server yang jelas.
  args: ['--disable-blink-features=AutomationControlled', '--no-sandbox', '--disable-dev-shm-usage',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
}
const OTP_TIMEOUT = Number(process.env.IDEA_OTP_TIMEOUT_MIN || 10) * 60_000
const OTP_MAX = Number(process.env.IDEA_OTP_MAX || 3)
const OTP_RE = /^\d{4,8}$/
const DEBUG = Boolean(process.env.DEBUG_SCREENSHOT)
// Setelah form dikirim, situs kadang butuh puluhan detik (validasi akun, kirim email)
// tanpa mengubah URL. Bot menunggu tanda pasti sampai batas ini, tidak berhenti
// setelah networkidle seperti sebelumnya sehingga sempat "tidak terdeteksi berhasil".
const rawResultTimeout = process.env.IDEA_RESULT_TIMEOUT_S
const RESULT_TIMEOUT = (rawResultTimeout === undefined || rawResultTimeout === '' ? 45 : Math.max(0, Number(rawResultTimeout) || 0)) * 1000
const POLL_MS = 600
// Situs menutup alur daftar dengan permintaan verifikasi email, bukan modal hilang.
const VERIFY_RE = /((?:verify|confirm|activate|check)\s+your\s+(?:e-?mail|inbox)|we(?:'ve| have)?\s+sent\s+(?:you\s+)?(?:a\s+|an\s+)?(?:verification|confirmation|code|link|e-?mail)[^.!?]{0,90})/i

const url = new URL(process.env.IDEA_TRIAL_URL || 'https://www.idea.ai/')
if (url.protocol !== 'https:' || !['idea.ai', 'www.idea.ai'].includes(url.hostname) || url.username || url.password || url.port) {
  throw new Error('IDEA_TRIAL_URL harus berupa URL HTTPS resmi Idea.ai')
}
let loginUrl = url
if (process.env.IDEA_LOGIN_URL) {
  loginUrl = new URL(process.env.IDEA_LOGIN_URL)
  if (loginUrl.protocol !== 'https:' || !['idea.ai', 'www.idea.ai'].includes(loginUrl.hostname) || loginUrl.username || loginUrl.password || loginUrl.port) {
    throw new Error('IDEA_LOGIN_URL harus berupa URL HTTPS resmi Idea.ai')
  }
}
if (!process.env.BOT_TOKEN) throw new Error('Isi BOT_TOKEN di .env')
const bot = new Telegraf(process.env.BOT_TOKEN)
const buttons = Markup.inlineKeyboard([
  [Markup.button.url('Buka Idea.ai', url.href)],
  [Markup.button.callback('Cek ulang', 'check')]
])
let busy = false
// ── Antrean job browser (butir 13.D) ─────────────────────────────────────────
// Maksimal satu pekerjaan Chromium pada satu waktu; pekerjaan lain masuk antrean dan
// diberi tahu. Tidak ada dua job yang memakai sesi/folder browser yang sama karena
// kuncinya per chat id. Batas lewat env agar tidak mengasumsikan RAM panel.
const MAX_ACTIVE_JOBS = Math.max(1, parseInt(process.env.IDEA_MAX_BROWSER_JOBS || '1', 10) || 1)
const MAX_QUEUE = Math.max(1, parseInt(process.env.IDEA_MAX_JOB_QUEUE || '4', 10) || 1)
// Boleh pecahan menit (mis. 0.05) supaya pengujian tidak menunggu 15 menit.
const JOB_TIMEOUT_MS = Math.max(1000, Math.round((parseFloat(process.env.IDEA_JOB_TIMEOUT_MIN || '15') || 15) * 60000))
const JOB_TIMEOUT_LABEL = JOB_TIMEOUT_MS >= 60000
  ? Math.round(JOB_TIMEOUT_MS / 60000) + ' menit'
  : Math.round(JOB_TIMEOUT_MS / 1000) + ' detik'
const jobs = new Map() // id -> { chatId, label, startedAt }
const queue = []       // { id, chatId, label, run, resolve, reject, timer }
let jobSeq = 0

function resourceStats() {
  const mem = process.memoryUsage()
  return {
    rssMb: Math.round(mem.rss / 1048576),
    heapMb: Math.round(mem.heapUsed / 1048576),
    browsers: openBrowsers.size,
    active: jobs.size,
    queued: queue.length
  }
}

function statsLine() {
  const s = resourceStats()
  return 'RSS ' + s.rssMb + ' MB · heap ' + s.heapMb + ' MB · Chromium ' + s.browsers + ' · job ' + s.active + ' aktif/' + s.queued + ' antre'
}

// Monitoring ringan: satu pencatatan tiap 60 detik ke terminal, tanpa polling berat.
const MONITOR_INTERVAL_MS = Math.max(30000, parseInt(process.env.IDEA_MONITOR_S || '60', 10) * 1000 || 60000)
const monitorTimer = setInterval(() => {
  if (!jobs.size && !queue.length && !openBrowsers.size) return
  say('[monitor] ' + statsLine())
}, MONITOR_INTERVAL_MS)
monitorTimer.unref?.()
// Timer monitoring tercatat agar dihapus saat shutdown bersama timer OTP.
const processTimers = [monitorTimer]

function scheduleJob(chatId, label, run) {
  return new Promise((resolve, reject) => {
    if (jobs.size + queue.length >= MAX_ACTIVE_JOBS + MAX_QUEUE) {
      reject(new Error('Server sedang sibuk: antrean penuh (' + (MAX_ACTIVE_JOBS + MAX_QUEUE) + ' job). Coba lagi sebentar.'))
      return
    }
    const id = ++jobSeq
    queue.push({ id, chatId, label, run, resolve, reject })
    pumpJobs()
  })
}

function pumpJobs() {
  while (jobs.size < MAX_ACTIVE_JOBS && queue.length) {
    const job = queue.shift()
    job.timer = setTimeout(() => {
      if (!jobs.has(job.id)) return
      jobs.delete(job.id)
      job.reject(new Error('Job ' + job.label + ' melebihi batas waktu ' + JOB_TIMEOUT_LABEL + ' dan dihentikan.'))
      pumpJobs()
    }, JOB_TIMEOUT_MS)
    jobs.set(job.id, job)
    Promise.resolve()
      .then(() => job.run())
      .then(value => {
        clearTimeout(job.timer)
        jobs.delete(job.id)
        job.resolve(value)
        pumpJobs()
      }, error => {
        clearTimeout(job.timer)
        jobs.delete(job.id)
        job.reject(error)
        pumpJobs()
      })
  }
}

// Membatalkan job milik satu chat (mis. /batal atau proses ulang): job di antrean dan
// job aktif sama-sama ditolak, agar panggilan yang menggantung tidak menahan slot.
function cancelJobs(chatId) {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].chatId === chatId) {
      queue[i].reject(new Error('Job dibatalkan oleh user.'))
      queue.splice(i, 1)
    }
  }
  for (const job of [...jobs.values()]) {
    if (job.chatId !== chatId) continue
    clearTimeout(job.timer)
    jobs.delete(job.id)
    job.reject(new Error('Job ' + job.label + ' dibatalkan oleh user.'))
  }
  pumpJobs()
}

// Ekspos untuk pengujian (butir 15) tanpa mengubah perilaku runtime.
globalThis.__helpers = { scheduleJob, cancelJobs, statsLine, resourceStats }
// Browser/context yang sedang terbuka, ditutup lagi saat proses dihentikan.
const openBrowsers = new Set()
function trackBrowser(browser) {
  openBrowsers.add(browser)
  for (const event of ['disconnected', 'close']) browser.on(event, () => openBrowsers.delete(browser))
  return browser
}

function terminalProgress(step, label, state = 'running') {
  const bar = '■'.repeat(step) + '·'.repeat(4 - step)
  const line = 'HRS Idea Auto  [' + bar + ']  ' + step + '/4  ' + label
  if (!process.stdout.isTTY) return console.log(line)
  const color = state === 'failed' ? 31 : state === 'done' ? 32 : 36
  process.stdout.write('\r\x1b[2K\x1b[' + color + 'm' + line + '\x1b[0m' + (state === 'running' ? '' : '\n'))
}

function say(text) {
  console.log(text.replace(/pw=\S+/g, 'pw=***'))
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const random = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
// Manusia tidak mengetik dengan jeda tetap, tidak mengklik tanpa menggerakkan kursor,
// dan berhenti sebentar seolah membaca sebelum menekan tombol.
async function humanPause(min = 180, max = 520) {
  await sleep(random(min, max))
}

async function moveTo(locator) {
  const page = typeof locator.page === 'function' ? locator.page() : null
  const box = typeof locator.boundingBox === 'function' ? await locator.boundingBox().catch(() => null) : null
  if (!page?.mouse || !box) return false
  const x = box.x + box.width * (0.25 + Math.random() * 0.5)
  const y = box.y + box.height * (0.25 + Math.random() * 0.5)
  await page.mouse.move(x, y, { steps: random(6, 18) }).catch(() => {})
  await humanPause(90, 260)
  return true
}

async function humanClick(locator) {
  await humanPause(120, 400)
  await moveTo(locator)
  await locator.click({ timeout: 5000 })
}

async function humanType(field, value) {
  await humanClick(field)
  await field.fill('').catch(() => {})
  await humanPause(140, 320)
  for (const character of String(value)) {
    await field.type(character, { delay: random(40, 110) }).catch(() => {})
    if (character === ' ' || Math.random() < 0.08) await humanPause(120, 380)
  }
  await humanPause(80, 220)
}

// ── Dashboard satu pesan (butir 14) ─────────────────────────────────────────
// Setiap proses memakai satu pesan Telegram yang diedit, bukan dikirim baru. Update
// dibatasi (throttle), MESSAGE_NOT_MODIFIED dan 429 ditangani, dan status lama tidak
// pernah menimpa status yang lebih baru (nomor tahap naik terus).
const EDIT_THROTTLE_MS = Math.max(800, parseInt(process.env.IDEA_EDIT_THROTTLE_MS || '1500', 10) || 1500)

function telegramEdit(ctx) {
  let pending = null
  let lastStage = -1
  let lastSent = 0
  let lastError = null
  async function flush() {
    pending = null
    if (!lastError) return
    const { chatId, messageId, text, extra, isCaption } = lastError
    lastError = null
    return editNow(chatId, messageId, text, extra, isCaption)
  }
  async function editNow(chatId, messageId, text, extra, isCaption) {
    const method = isCaption ? 'editMessageCaption' : 'editMessageText'
    try {
      await ctx.telegram[method](chatId, messageId, undefined, text, extra)
      lastSent = Date.now()
      return true
    } catch (error) {
      const desc = String(error.description || error.message || error)
      // Pesan sama persis atau sudah dihapus user bukan kegagalan proses.
      if (/message is not modified/i.test(desc)) return true
      if (/message (?:to (?:edit|forward)|to delete|identified) not found|message can'?t be edited/i.test(desc)) return false
      // Rate limit Telegram: tunggu retry_after, jangan spam ulang.
      if (error.code === 429 || /too many requests/i.test(desc)) {
        const after = Math.max(1000, (error.parameters?.retry_after || 3) * 1000)
        lastError = { chatId, messageId, text, extra, isCaption }
        setTimeout(flush, after).unref?.()
        return false
      }
      say('edit pesan gagal: ' + desc.slice(0, 80))
      return false
    }
  }
  return {
    async update(state, text, extra = {}) {
      // Tahap lebih rendah (update basi yang datang terlambat) dibuang.
      if (typeof state?.stage === 'number') {
        if (state.stage < lastStage) return false
        lastStage = state.stage
      }
      if (!state?.messageId) return false
      if (Date.now() - lastSent < EDIT_THROTTLE_MS) {
        lastError = { chatId: state.chatId, messageId: state.messageId, text, extra: { ...extra, disable_web_page_preview: true }, isCaption: state.isCaption }
        return false
      }
      return editNow(state.chatId, state.messageId, text, { ...extra, disable_web_page_preview: true }, state.isCaption)
    }
  }
}

// Satu job browser untuk seluruh siklus Set Akun (buka form, OTP, kirim, isi ulang),
// supaya folder sesi dan dashboard tidak pernah dipakai dua job bersamaan.
async function runBrowserJob(ctx, label, run) {
  if (ctx.chat?.type !== 'private') throw new Error('Buka chat pribadi bot.')
  const chatId = ctx.chat.id
  // Hanya tolak bila sesi lain benar-benar menunggu (bukan sesi job ini sendiri yang
  // baru dibuat), atau antrean sudah penuh.
  if (jobs.size + queue.length >= MAX_ACTIVE_JOBS + MAX_QUEUE) {
    throw new Error('Server sedang sibuk, coba lagi sebentar. ' + statsLine())
  }
  return scheduleJob(chatId, label, async () => {
    busy = true
    try {
      return await run()
    } finally {
      busy = false
    }
  }).catch(error => {
    if (/antrean penuh/i.test(String(error.message || error))) {
      throw new Error('Server sedang sibuk, coba lagi sebentar. ' + statsLine())
    }
    throw error
  })
}

async function checkTrial(ctx) {
  if (ctx.chat?.type !== 'private') return ctx.reply('Buka chat pribadi bot untuk cek trial.')
  if (busy) return ctx.reply('Browser lagi dipakai. Coba lagi sebentar.')
  if (ctx.session.login) return ctx.reply('Sesi penautan akun sedang menunggu. Selesaikan atau kirim /batal, lalu coba lagi.')
  busy = true
  let browser
  let page
  // A retry edits the result that contains the retry button.
  let message = ctx.callbackQuery?.message
  let step = 0
  let lastEdit = 0
  async function update(text, extra = {}) {
    if (!message) {
      message = await ctx.reply(text, extra)
    } else {
      const edit = message.photo ? 'editMessageCaption' : 'editMessageText'
      await ctx.telegram[edit](ctx.chat.id, message.message_id, undefined, text, extra)
    }
    lastEdit = Date.now()
  }
  async function stage(number, label) {
    step = number
    terminalProgress(step, label)
    if (lastEdit && Date.now() - lastEdit < 1200) return
    await update('⏳ Cek penawaran Idea.ai · ' + step + '/4\n' + label)
  }
  async function finish(caption, photo) {
    if (photo && message) {
      try {
        await ctx.telegram.editMessageMedia(ctx.chat.id, message.message_id, undefined,
          { type: 'photo', media: { source: photo, filename: 'idea.png' }, caption }, buttons)
        return
      } catch {
        caption += '\nScreenshot gagal diperbarui.'
      }
    }
    await update(caption, buttons)
  }
  try {
    await stage(1, 'Menjalankan Chromium')
    browser = trackBrowser(await chromium.launch())
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await stage(2, 'Membuka halaman Idea.ai')
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25000 })
    if (!response?.ok()) throw new Error('page')
    await stage(3, 'Mencari penawaran trial')
    const offer = page.getByText(/start (?:your |a )?free trial|try for free/i).first()
    const visible = await offer.waitFor({ timeout: 8000 }).then(() => true, () => false)
    await stage(4, 'Mengambil screenshot')
    const photo = await page.screenshot({ timeout: 5000 })
    const result = visible ? 'Tawaran trial terlihat di halaman publik. Kelayakan akun dan biaya saat checkout belum diperiksa.' : 'Tawaran trial belum terlihat di halaman ini.'
    await finish('✅ Pemeriksaan selesai · 4/4\n' + result, photo)
    terminalProgress(4, 'Pemeriksaan selesai', 'done')
  } catch {
    terminalProgress(step, 'Pemeriksaan gagal', 'failed')
    const photo = await page?.screenshot({ timeout: 3000 }).catch(() => null)
    await finish('❌ Gagal di tahap ' + step + '/4. Tekan Cek ulang untuk mencoba lagi.', photo)
  } finally {
    try { await browser?.close() } finally { busy = false }
  }
}
const menu = Markup.keyboard([['Set VCC', 'Set Akun'], ['🧬 Fingerprint'], ['▶️ Mulai Proses']]).resize()
bot.use(session({ defaultSession: () => ({ card: false, account: false, login: null }) }))

const ACCOUNT_LABEL = {
  email: '⬜ Email disetel · login belum dimulai',
  login: '🟡 Login berjalan di VPS',
  otp: '🟠 OTP diminta · tunggu kiriman user',
  manual: '🟠 Dikonfirmasi user · belum diverifikasi bot',
  confirmed: '✅ Login terverifikasi oleh bot'
}

function isAccountDone(account) {
  return account === 'manual' || account === 'confirmed'
}

function menuText(card, account, count = Number(card) + Number(isAccountDone(account))) {
  return [
    'HRS Idea Auto',
    'Persiapan ' + count + '/2',
    (card ? '✅' : '⬜') + ' VCC siap',
    (isAccountDone(account) ? '✅' : '⬜') + ' Login akun · ' + (ACCOUNT_LABEL[account] || ACCOUNT_LABEL.email),
    count === 2 ? 'Tekan Mulai Proses untuk cek halaman penawaran.' : 'Konfirmasi kedua tahap dulu.'
  ].join('\n')
}

function showMenu(ctx) {
  const { card, account } = ctx.session
  return ctx.reply(menuText(card, account), menu)
}

async function retry(fn, times = 3) {
  let last
  for (let i = 0; i < times; i++) {
    try { return await fn() } catch (error) { last = error }
  }
  throw last
}

async function pick(page, selector, label) {
  // Strict mode fails when a selector matches many nodes; the first match is enough here.
  const found = await retry(async () => {
    const locator = page.locator(selector).first()
    if (!(await locator.isVisible().catch(() => false))) throw new Error('belum tampil')
    return locator
  }, 12)
  say('picker ' + label + ' siap')
  return found
}

async function typeInto(page, selector, value, label) {
  const field = await pick(page, selector, label)
  await humanType(field, value)
  return field
}

async function submit(page) {
  const button = page.locator(sel.submit).first()
  if (await button.isVisible().catch(() => false)) {
    // Berhenti sebentar sebelum menekan, seperti orang yang selesai mengisi form.
    await humanPause(300, 900)
    await humanClick(button)
    return
  }
  // No submit button, fall back to pressing Enter in the last field.
  const password = page.locator(sel.password).first()
  if (await password.isVisible().catch(() => false)) {
    await humanPause(200, 500)
    return password.press('Enter')
  }
  const email = page.locator(sel.email).first()
  return email.press('Enter')
}

function isVisible(page, selector) {
  return page.locator(selector).first().isVisible().catch(() => false)
}

// idea.ai membuka form auth sebagai modal di beranda, bukan di halaman /login terpisah.
// Tombol "Log in" baru dirender setelah bundle JavaScript jalan, jadi ditunggu dulu.
async function openAuthDialog(page) {
  if (await isVisible(page, sel.email)) return
  for (let i = 0; i < 15; i++) {
    const opener = page.locator(sel.openAuth).first()
    if (await opener.isVisible().catch(() => false)) {
      await humanClick(opener).catch(() => say('tombol Log in tidak bisa diklik'))
      if (await isVisible(page, sel.email)) return
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  await pick(page, sel.email, 'email di modal')
}

// Modal idea.ai berganti mode lewat tautan kecil, bukan halaman baru: span di mode
// Daftar, button di mode Masuk. Setelah diklik, tombol submit harus ikut berubah;
// kalau tidak, form akan terisi di mode yang salah dan ditolak situs.
async function applyMode(page, mode) {
  const toggle = page.locator(mode === 'register' ? sel.modeRegister : sel.modeLogin).first()
  if (await toggle.isVisible().catch(() => false)) {
    await humanClick(toggle).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, 900))
  }
  await pick(page, sel.password, 'password')
  const wanted = mode === 'register' ? sel.submitRegister : sel.submitLogin
  if (typeof page.evaluate !== 'function') return
  for (let i = 0; i < 12; i++) {
    if (await isVisible(page, wanted)) return
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('modal situs tidak mau pindah ke mode ' + mode)
}

// Kotak centang idea.ai memakai input transparan (opacity 0, pointer-events none),
// jadi harus diklik lewat labelnya: Privacy Policy saat Daftar, Remember me saat Masuk.
async function agreeTerms(page, mode) {
  const box = page.locator(sel.agree).first()
  const label = page.locator(mode === 'register' ? sel.agreeRegister : sel.agreeRemember).first()
  // Tanpa isChecked() (mis. stub/engine lain) cukup satu klik dan selesai.
  if (typeof box.isChecked !== 'function') {
    if (await label.isVisible().catch(() => false)) await humanClick(label).catch(() => {})
    else if (await box.isVisible().catch(() => false)) await box.click({ timeout: 5000 }).catch(() => {})
    return
  }
  const checked = () => box.isChecked().catch(() => null)
  if (await checked() === true) return
  const labelShown = await label.isVisible().catch(() => false)
  // Tidak ada kotak centang di layar (mis. mode yang tidak memintanya): tidak ada
  // yang perlu ditunggu, jadi jangan menahan alur.
  if (!labelShown && !(await box.isVisible().catch(() => false))) return
  // React memperbarui status centang beberapa saat setelah klik, jadi ditunggu
  // dan dicoba ulang: cek langsung setelah klik membuat "Ganti mode" gagal.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (labelShown) await label.click({ timeout: 5000 }).catch(() => {})
    else await box.check({ timeout: 5000, force: true }).catch(() => {})
    for (let wait = 0; wait < 6; wait++) {
      if (await checked() === true) return
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  }
  if (mode === 'register') say('kotak persetujuan Privacy Policy belum tercentang')
}

async function enterEmail(page) {
  await openAuthDialog(page)
  await typeInto(page, sel.email, ctxEnterprise(), 'email')
}

let ctxSession
function ctxEnterprise() {
  return ctxSession.login?.email || ''
}

async function enterPassword(page) {
  await typeInto(page, sel.password, ctxSession.login?.password || '', 'password')
}

async function shot(page) {
  return page.screenshot({ timeout: 6000 }).catch(() => null)
}

// Butir 13.C: bendera Chromium hemat CPU/RAM untuk container kecil (3 GB / 180%).
// --disable-gpu dan --disable-software-rasterizer sengaja tidak dipakai: keduanya
// mematikan SwiftShader sehingga WebGL hilang total — penanda server yang jelas.
// Diuji di container ini: dengan keduanya getContext('webgl') null, tanpanya
// ANGLE (SwiftShader) hidup. --single-process juga dihindari karena Chromium
// jadi mudah mati.
const CHEAP_FLAGS = [
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--no-first-run',
  '--mute-audio',
  '--blink-settings=imageLoadingDefaultOnly=disabled' // hemat: gambar dimuat saat dibutuhkan saja
].filter(flag => !String(process.env.IDEA_DISABLE_CHEAP_FLAGS || '').includes(flag.replace('--', '')))

if (CHEAP_FLAGS.length) LAUNCH_OPTIONS.args = [...new Set([...(LAUNCH_OPTIONS.args || []), ...CHEAP_FLAGS])]

// ── Fingerprint: zona waktu + daftar proxy, tersimpan per chat ───────────────
// data/ bisa ikut terhapus saat panel melakukan redeploy/reinstall. Karena itu setiap
// simpanan juga ditulis ke salinan cadangan di folder home (bertahan antar restart dan
// tidak ikut git clone), lalu dipulihkan otomatis saat file utama hilang.
const FP_DIR = process.env.IDEA_DATA_DIR || 'data'
const FP_BACKUP_DIR = process.env.IDEA_DATA_BACKUP_DIR || (process.env.HOME || '.') + '/.hrs-idea'
const FP_DEFAULT = { tz: process.env.IDEA_BROWSER_TZ || 'Europe/Berlin', proxies: [], active: 0 }
const fpPath = (chatId, dir = FP_DIR) => dir + '/fingerprint-' + chatId + '.json'

function validTimeZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

// Menerima host:port, http(s)://, socks4/5://, dengan atau tanpa user:sandi@.
function parseProxy(line) {
  const text = String(line || '').trim()
  if (!text) return null
  try {
    const url = new URL(text.includes('://') ? text : 'http://' + text)
    if (!['http:', 'https:', 'socks4:', 'socks5:'].includes(url.protocol)) return null
    if (!url.hostname || !url.port) return null
    return {
      server: url.protocol + '//' + url.hostname + ':' + url.port,
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      label: url.hostname + ':' + url.port
    }
  } catch {
    return null
  }
}

function fingerprintFrom(raw) {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw)
    // Proxy tersimpan sebagai objek {server,username,password}; dulu objek itu diumpankan
    // lagi ke parseProxy (yang hanya menerima teks) sehingga semua proxy terbuang dan
    // daftarnya kosong setiap kali bot dimuat ulang / panel di-restart.
    const proxies = (Array.isArray(saved.proxies) ? saved.proxies : []).map(item => {
      if (typeof item === 'string') return parseProxy(item)
      if (!item || !item.server) return null
      const parsed = parseProxy(item.server)
      if (!parsed) return null
      parsed.username = item.username || undefined
      parsed.password = item.password || undefined
      parsed.label = item.label || parsed.label
      return parsed
    }).filter(Boolean)
    return {
      tz: validTimeZone(saved.tz) ? saved.tz : FP_DEFAULT.tz,
      proxies,
      active: Math.min(Number(saved.active) || 0, Math.max(proxies.length - 1, 0))
    }
  } catch {
    return null
  }
}

async function loadFingerprint(chatId) {
  const fs = await import('node:fs/promises')
  for (const dir of [FP_DIR, FP_BACKUP_DIR]) {
    const raw = await fs.readFile(fpPath(chatId, dir), 'utf8').catch(() => '')
    const fp = fingerprintFrom(raw)
    if (fp) {
      // Salinan di folder home ditemukan lebih dulu? Tulis ulang ke file utama.
      if (dir !== FP_DIR) await saveFingerprint(chatId, fp).catch(() => {})
      return fp
    }
  }
  return { ...FP_DEFAULT, proxies: [] }
}

// Tulis ke file sementara lalu rename, supaya file tidak rusak bila panel mematikan
// proses tepat saat menyimpan.
async function writeAtomic(file, text) {
  const fs = await import('node:fs/promises')
  const temp = file + '.tmp'
  await fs.writeFile(temp, text)
  await fs.rename(temp, file)
}

async function saveFingerprint(chatId, fp) {
  const fs = await import('node:fs/promises')
  const body = JSON.stringify({ tz: fp.tz, proxies: fp.proxies, active: fp.active }, null, 2)
  const errors = []
  for (const dir of [FP_DIR, FP_BACKUP_DIR]) {
    try {
      await fs.mkdir(dir, { recursive: true })
      await writeAtomic(fpPath(chatId, dir), body)
    } catch (error) {
      errors.push(dir + ': ' + String(error.message || error).slice(0, 60))
    }
  }
  if (errors.length === 2) throw new Error('fingerprint tidak tersimpan (' + errors.join('; ') + ')')
  if (errors.length === 1) say('salinan cadangan fingerprint gagal: ' + errors[0])
}

async function fingerprint(ctx) {
  if (!ctx.session.fp) ctx.session.fp = await loadFingerprint(ctx.chat.id)
  return ctx.session.fp
}

function proxyOf(fp) {
  const entry = fp?.proxies?.[fp.active]
  if (!entry) return undefined
  return { server: entry.server, username: entry.username, password: entry.password }
}

function fpText(fp) {
  const proxied = fp.proxies.length ? fp.proxies[fp.active]?.label + ' (#' + (fp.active + 1) + '/' + fp.proxies.length + ')' : 'tanpa proxy'
  return '🧬 Fingerprint\nZona waktu: ' + fp.tz + '\nProxy: ' + proxied
}

// Proxy berikutnya dipakai saat situs menandai browser sebagai bot.
async function rotateProxy(ctx) {
  const fp = await fingerprint(ctx)
  if (fp.proxies.length < 2) return false
  fp.active = (fp.active + 1) % fp.proxies.length
  await saveFingerprint(ctx.chat.id, fp).catch(() => say('gagal menyimpan fingerprint'))
  return true
}

// Channel "chromium" = headless baru dengan user agent wajar; kalau build-nya belum
// terpasang di server, kembali ke headless shell bawaan supaya bot tetap jalan.
async function launchBrowser(dir, fp) {
  const options = { ...LAUNCH_OPTIONS, timezoneId: fp?.tz || LAUNCH_OPTIONS.timezoneId }
  const proxy = proxyOf(fp)
  if (proxy) options.proxy = proxy
  if (BROWSER_CHANNEL) {
    try {
      const context = await chromium.launchPersistentContext(dir, { ...options, channel: BROWSER_CHANNEL })
      // Ditandai supaya diagnostik bisa melaporkan build mana yang benar-benar dipakai.
      context.browserChannel = BROWSER_CHANNEL
      return context
    } catch (error) {
      say('channel ' + BROWSER_CHANNEL + ' tidak tersedia (' + String(error.message || error).slice(0, 80) + '), memakai headless bawaan')
    }
  }
  const context = await chromium.launchPersistentContext(dir, options)
  context.browserChannel = ''
  return context
}

async function sendShot(ctx, caption, extra = {}) {
  const login = ctxSession.login
  const photo = await shot(login?.page)
  // Butir 14.A: bila dashboard sudah ada, potret baru dikirim sebagai edit media di
  // pesan yang sama, bukan pesan foto tambahan yang menumpuk chat.
  if (login?.messageId && photo) {
    const isCaption = true
    const edited = await editNowSafe(ctx, login, caption, extra, isCaption, photo)
    if (edited) return
  }
  if (!photo) return ctx.reply(caption, extra)
  const sent = await ctx.replyWithPhoto({ source: photo, filename: 'idea.png' }, { caption, ...extra })
  if (login && !login.messageId) login.messageId = sent.message_id
  return sent
}

// Edit caption/media di pesan dashboard, dengan penanganan MESSAGE_NOT_MODIFIED, pesan
// terhapus, dan 429 (retry_after). Mengembalikan true bila pesan berhasil diperbarui.
async function editNowSafe(ctx, login, caption, extra, isCaption, photo) {
  const method = photo ? 'editMessageMedia' : isCaption ? 'editMessageCaption' : 'editMessageText'
  const media = photo ? { type: 'photo', media: { source: photo, filename: 'idea.png' }, caption, parse_mode: extra?.parse_mode } : undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (photo) await ctx.telegram.editMessageMedia(ctx.chat.id, login.messageId, undefined, media, extra)
      else await ctx.telegram[method](ctx.chat.id, login.messageId, undefined, caption, extra)
      return true
    } catch (error) {
      const desc = String(error.description || error.message || error)
      if (/message is not modified/i.test(desc)) return true
      if (/message (?:to (?:edit|forward)|identified) not found|message can'?t be edited/i.test(desc)) {
        // Dashboard dihapus user: kirim pesan baru supaya alur tidak buntu.
        login.messageId = null
        return false
      }
      if (error.code === 429 || /too many requests/i.test(desc)) {
        await sleep(Math.max(1000, (error.parameters?.retry_after || 3) * 1000))
        continue
      }
      say('edit pesan gagal: ' + desc.slice(0, 80))
      return false
    }
  }
  return false
}

// Chromium resmi tetap menandai dirinya lewat navigator.webdriver dan bahasa bawaan.
// Skrip kecil ini membuat browser terbaca seperti Chrome desktop biasa.
const STEALTH_SCRIPT = () => {
  // Chrome sungguhan melaporkan false, bukan undefined: nilai undefined justru selisih
  // yang bisa dibandingkan dengan Chrome asli.
  Object.defineProperty(navigator, 'webdriver', { get: () => false })
  Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] })
  // PluginArray berisi lima plugin PDF standar Chromium — nama dan urutan diambil dari
  // browser yang sama, bukan array angka atau entri kembar yang tidak mungkin ada.
  const plugin = (name, length) => Object.freeze({ name, filename: 'internal-pdf-viewer', description: 'Portable Document Format', length })
  const plugins = Object.freeze([
    plugin('PDF Viewer', 2),
    plugin('Chrome PDF Viewer', 2),
    plugin('Chromium PDF Viewer', 2),
    plugin('Microsoft Edge PDF Viewer', 2),
    plugin('WebKit built-in PDF', 2)
  ])
  const pluginArray = Object.create(PluginArray && PluginArray.prototype || Object.prototype)
  Object.defineProperty(pluginArray, 'length', { get: () => plugins.length })
  pluginArray.item = index => plugins[index] || null
  pluginArray.namedItem = name => plugins.find(plugin => plugin.name === name) || null
  pluginArray.refresh = () => {}
  for (const [index, plugin] of plugins.entries()) pluginArray[index] = plugin
  Object.defineProperty(navigator, 'plugins', { get: () => pluginArray })
  Object.defineProperty(navigator, 'platform', { get: () => 'Win32' })
  Object.defineProperty(navigator, 'vendor', { get: () => 'Google Inc.' })
  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 })
  Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 })
  window.chrome = window.chrome || { runtime: {} }
  window.chrome.app = window.chrome.app || { isInstalled: false }
  // Headless menyamakan layar dengan viewport dan outer dengan inner; Chrome desktop
  // tidak pernah begitu. Layar 1920x1080 datang dari CDP (alignScreen), sisanya di sini:
  // 40px taskbar Windows dan bingkai jendela 16x86 — angka yang saling konsisten.
  try {
    Object.defineProperty(Screen.prototype, 'availWidth', { configurable: true, get: () => screen.width })
    Object.defineProperty(Screen.prototype, 'availHeight', { configurable: true, get: () => (screen.height > 1040 ? screen.height - 40 : screen.height) })
  } catch {}
  Object.defineProperty(window, 'outerWidth', { configurable: true, get: () => innerWidth + 16 })
  Object.defineProperty(window, 'outerHeight', { configurable: true, get: () => innerHeight + 86 })
  // WebGL tidak lagi mengaku kartu khusus: nilai palsu yang bertentangan dengan limit
  // renderer software (mis. MAX_TEXTURE_SIZE 8192 vs 16384 pada RTX 3060) lebih mudah
  // dipakai mendeteksi daripada renderer software itu sendiri. Konsistensi dulu.
}

// User agent Chrome Windows, tetapi Chromium di server melaporkan platform Linux dan
// brand "Chromium" lewat Client Hints. Selisih itu sendiri sudah jadi tanda bot, jadi
// keduanya diselaraskan lewat CDP. Server tanpa CDP hanya kehilangan satu lapis ini.
const CHROME_MAJOR = (BROWSER_UA.match(/Chrome\/(\d+)/) || [])[1] || '159'
const CLIENT_HINTS = {
  brands: [
    { brand: 'Chromium', version: CHROME_MAJOR },
    { brand: 'Google Chrome', version: CHROME_MAJOR },
    { brand: 'Not?A_Brand', version: '8' }
  ],
  fullVersionList: [
    { brand: 'Chromium', version: CHROME_MAJOR + '.0.0.0' },
    { brand: 'Google Chrome', version: CHROME_MAJOR + '.0.0.0' },
    { brand: 'Not?A_Brand', version: '8.0.0.0' }
  ],
  platform: 'Windows',
  platformVersion: '15.0.0',
  architecture: 'x86',
  bitness: '64',
  model: '',
  mobile: false,
  wow64: false
}

async function alignFingerprint(page) {
  const context = page?.context?.()
  if (typeof context?.newCDPSession !== 'function') return false
  try {
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setUserAgentOverride', {
      userAgent: BROWSER_UA,
      acceptLanguage: 'en-US,en',
      platform: 'Win32',
      userAgentMetadata: CLIENT_HINTS
    })
    // Headless selalu melaporkan layar sebesar viewport. Layar desktop 1920x1080 ini
    // yang membuat screen != viewport, seperti Chrome di komputer biasa.
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: LAUNCH_OPTIONS.viewport.width,
      height: LAUNCH_OPTIONS.viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: 1920,
      screenHeight: 1080,
      positionX: 60,
      positionY: 40
    })
    return true
  } catch (error) {
    say('Sidik jari layar/Client Hints tidak bisa diselaraskan: ' + String(error.message || error).slice(0, 60))
    return false
  }
}

// Cloudflare Turnstile di idea.ai mengisi input cf-turnstile-response lebih dulu, lalu
// aplikasinya mengirim token itu sebagai header X-Turnstile-Token. Bila token tidak ada,
// situs menjawab "We could not verify that you are human" — jadi status token dipakai
// untuk membedakan "ditolak sebelum pemeriksaan" dari "token dikirim tapi ditolak".
async function turnstileState(page) {
  if (typeof page.evaluate !== 'function') return null
  const state = await page.evaluate(() => {
    const input = document.querySelector('input[name="cf-turnstile-response"]')
    const widget = document.querySelector('iframe[src*="challenges.cloudflare.com"]')
    return { token: Boolean(input && input.value), widget: Boolean(widget) }
  }).catch(() => null)
  if (!state || typeof state !== 'object') return null
  return { token: Boolean(state.token), widget: Boolean(state.widget) }
}

// Gerakan kursor dan gulir kecil sebelum form dikirim: Turnstile menilai ada tidaknya
// interaksi manusia, dan form yang diisi lalu langsung dikirim tanpa gerakan apa pun
// mudah dicurigai.
async function warmUp(page) {
  try {
    for (let step = 0; step < 3; step += 1) {
      await page.mouse.move(520 + step * 90, 340 + step * 45, { steps: 12 })
      await humanPause(120, 320)
    }
    await page.mouse.wheel(0, 120)
  } catch {
    // Stub test dan engine tanpa mouse cukup dilewati.
  }
  await humanPause(150, 400)
}

// Cloudflare membutuhkan waktu untuk menilai pengunjung sebelum memberi token; form
// yang dikirim sebelum token siap selalu dijawab "could not verify that you are human".
// Karena itu bot menunggu token sampai batas ini sebelum menekan tombol submit.
const TURNSTILE_WAIT_MS = (parseInt(process.env.IDEA_TURNSTILE_WAIT_S || '25', 10) || 0) * 1000

async function waitForTurnstile(page, waitMs) {
  const state = await turnstileState(page)
  if (!state || state.token || waitMs <= 0 || process.env.IDEA_TURNSTILE_WAIT_S === '0') return state
  const deadline = Date.now() + waitMs
  let now = state
  while (!now.token && Date.now() < deadline) {
    await sleep(1000)
    now = await turnstileState(page)
    if (!now) return state
  }
  return now
}

// Ditolak Turnstile bukan berarti email atau sandi salah, jadi pesan galat menyebut
// datanya: proxy mana yang dipakai dan apakah Cloudflare sempat memberi token.
function antiBotHint(ctx) {
  const fp = ctx.session.fp || {}
  const proxies = fp.proxies || []
  const active = proxies[fp.active] || null
  const proxyText = active ? active.label + ' (#' + (fp.active + 1) + '/' + proxies.length + ')' : 'tidak ada'
  const turnstile = ctx.session.login?.turnstile
  const tokenText = !turnstile
    ? 'status token Cloudflare tidak terbaca'
    : turnstile.token ? 'Cloudflare sudah memberi token' : 'Cloudflare TIDAK memberi token'
  const lines = ['Proxy: ' + proxyText + ' · ' + tokenText]
  if (!proxies.length) {
    lines.push('Tanpa proxy, IP datacenter hosting hampir selalu ditolak. Tambahkan proxy residential lewat tombol Fingerprint.')
  } else if (proxies.length < 2) {
    lines.push('Tambah minimal satu proxy lagi supaya bot bisa memutar proxy otomatis saat ditolak.')
  } else {
    lines.push('Bot sudah memutar semua proxy yang ada. Tambah proxy baru atau pakai mode Masuk bila akunnya sudah ada.')
  }
  if (turnstile && !turnstile.token) {
    lines.push('Pemeriksaan gagal di sisi browser/IP sebelum token terbentuk, jadi email dan sandi tidak salah.')
  }
  return lines.join('\n')
}

// Membuka Chromium, beranda idea.ai, modal auth, dan mengisi email+sandi.
// Dipakai awal Set Akun maupun saat mengulang dengan proxy berikutnya.
async function startSession(ctx) {
  const login = ctx.session.login
  // Sebelumnya folder sesi dibaca dari login.dir yang tidak pernah diisi, sehingga
  // launchPersistentContext gagal dengan "The 'path' argument must be of type string".
  const dir = login.dir || ctx.session.dir
  if (!dir) throw new Error('folder sesi browser belum disiapkan')
  login.dir = dir
  // Viewport desktop: di bawah ~1100px navigasi idea.ai menyusut jadi menu dan
  // tombol "Log in" tidak terlihat sehingga modal auth tidak pernah terbuka.
  for (let attempt = 0; ; attempt += 1) {
    const fp = await fingerprint(ctx)
    login.context = trackBrowser(await launchBrowser(dir, fp))
    // Browser lama (dan stub test) belum tentu punya addInitScript.
    if (typeof login.context.addInitScript === 'function') await login.context.addInitScript(STEALTH_SCRIPT).catch(() => {})
    const page = login.context.pages()[0] || await login.context.newPage()
    login.page = page
    await alignFingerprint(page)
    page.on('crash', () => say('page crash'))
    let response
    try {
      response = await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    } catch (error) {
      // Proxy yang sudah mati membuat beranda tidak terbuka; pindah ke proxy berikutnya.
      const tunnel = PROXY_TUNNEL_RE.test(String(error.message || error))
      const rotated = fp.proxies.length > 1 && attempt < fp.proxies.length - 1 && (await rotateProxy(ctx))
      if (rotated) {
        await login.context?.close().catch(() => {})
        terminalProgress(2, 'Proxy gagal, mencoba proxy berikutnya', 'running')
        continue
      }
      if (tunnel && fp.proxies.length && !login.directFallback) {
        // Proxy terakhir juga menolak koneksi (kuota habis atau kredensial salah). Daftar
        // proxy pengguna tidak dihapus; hanya sesi ini yang lanjut tanpa proxy supaya
        // Set Akun tidak berhenti total.
        login.directFallback = true
        const label = fp.proxies[fp.active]?.label || 'proxy'
        fp.proxies = []
        fp.active = 0
        await login.context?.close().catch(() => {})
        terminalProgress(2, 'Proxy tidak bisa dihubungi, lanjut tanpa proxy', 'running')
        await ctx.reply('⚠️ Proxy ' + label + ' menolak koneksi (kuota habis atau kredensial salah). Sesi ini dilanjutkan TANPA proxy; daftar proxy Anda tetap tersimpan.').catch(() => {})
        continue
      }
      throw error
    }    if (!response?.ok()) throw new Error('halaman login tidak merespons normal')
    break
  }
  terminalProgress(2, 'Beranda terbuka, mencari tombol Log in')
  if (DEBUG) await sendShot(ctx, 'Debug · beranda')
  await openAuthDialog(login.page)
  await applyMode(login.page, login.mode)
  terminalProgress(3, 'Modal auth terbuka, mengisi email')
  await enterEmail(login.page)
  await enterPassword(login.page)
  await agreeTerms(login.page, login.mode)
}

// Proses ulang selalu dimulai dari profil browser kosong: folder sesi dihapus, Chromium
// dijalankan ulang, lalu login/daftar dikerjakan dari awal (bukan melanjutkan sisa sesi).
async function restartSession(ctx) {
  const login = ctx.session.login
  const fs = await import('node:fs/promises')
  await login.context?.close().catch(() => {})
  login.context = null
  login.page = null
  if (login.dir) {
    await fs.rm(login.dir, { recursive: true, force: true })
      .catch(error => say('folder sesi lama tidak bisa dihapus: ' + String(error.message || error).slice(0, 60)))
    await fs.mkdir(login.dir, { recursive: true })
  }
  login.retries = login.retries || 0
  login.attempt = 0
  await startSession(ctx)
}

// Zona waktu IANA per kode negara ISO (Cloudflare loc). Hanya zona yang benar-benar
// dipakai; negara lain memakai bawaan IDEA_BROWSER_TZ dan dilaporkan tidak selaras.
const COUNTRY_TZ = {
  DE: 'Europe/Berlin', AT: 'Europe/Vienna', CH: 'Europe/Zurich', NL: 'Europe/Amsterdam',
  FR: 'Europe/Paris', ES: 'Europe/Madrid', IT: 'Europe/Rome', PL: 'Europe/Warsaw',
  SE: 'Europe/Stockholm', NO: 'Europe/Oslo', DK: 'Europe/Copenhagen', FI: 'Europe/Helsinki',
  IE: 'Europe/Dublin', PT: 'Europe/Lisbon', CZ: 'Europe/Prague', RO: 'Europe/Bucharest',
  GB: 'Europe/London', US: 'America/New_York', CA: 'America/Toronto', BR: 'America/Sao_Paulo',
  MX: 'America/Mexico_City', AR: 'America/Argentina/Buenos_Aires', AU: 'Australia/Sydney',
  NZ: 'Pacific/Auckland', JP: 'Asia/Tokyo', KR: 'Asia/Seoul', IN: 'Asia/Kolkata',
  SG: 'Asia/Singapore', HK: 'Asia/Hong_Kong', MY: 'Asia/Kuala_Lumpur', PH: 'Asia/Manila',
  TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh', ID: 'Asia/Jakarta', TR: 'Europe/Istanbul',
  UA: 'Europe/Kyiv', IL: 'Asia/Jerusalem', AE: 'Asia/Dubai', ZA: 'Africa/Johannesburg'
}

// Cek proxy sebelum login: satu halaman /cdn-cgi/trace milik idea.ai sendiri dibuka
// lewat proxy untuk membaca negara keluar (loc) dan IP-nya. Browser kecil langsung
// ditutup; tidak menyentuh sesi login, fingerprint, atau daftar proxy pengguna.
const TRACE_URL = new URL('/cdn-cgi/trace', url.origin)
async function checkProxyCountry(fp) {
  const proxy = proxyOf(fp)
  if (!proxy) return null
  const options = { ...LAUNCH_OPTIONS, proxy }
  const browser = trackBrowser(await chromium.launch(BROWSER_CHANNEL ? { ...options, channel: BROWSER_CHANNEL } : options))
  try {
    const page = await browser.newPage()
    const response = await page.goto(TRACE_URL.href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    if (!response?.ok()) throw new Error('trace idea.ai menjawab HTTP ' + (response?.status() || '?'))
    const body = typeof response.text === 'function' ? await response.text() : ''
    const fields = Object.fromEntries(String(body).split('\n')
      .map(line => line.split('='))
      .filter(part => part.length === 2)
      .map(([key, value]) => [key.trim(), value.trim()]))
    return { country: fields.loc || null, ip: fields.ip || '?' }
  } finally {
    await browser.close().catch(() => {})
  }
}

// Satu pesan Telegram yang diedit: "proxy login ke idea.ai dengan negara ...".
// Kegagalan cek tidak menghentikan login; startSession tetap menangani proxy mati.
async function precheckProxy(ctx) {
  const fp = await fingerprint(ctx)
  const entry = fp.proxies?.[fp.active]
  if (!entry) return
  const label = entry.label + ' (#' + (fp.active + 1) + '/' + fp.proxies.length + ')'
  const message = await ctx.reply('🌐 Memeriksa proxy ' + label + ' …').catch(() => null)
  if (!message?.message_id) return
  const edit = text => ctx.telegram.editMessageText(ctx.chat.id, message.message_id, undefined, text).catch(() => {})
  let result
  try {
    result = await checkProxyCountry(fp)
  } catch (error) {
    await edit('⚠️ Cek proxy ' + label + ' gagal: ' + String(error.message || error).slice(0, 120) +
      '\nLogin tetap dicoba dengan proxy ini; bila proxy menolak koneksi, bot memutar ke proxy berikutnya.')
    return
  }
  if (!result?.country) {
    await edit('🌐 Proxy ' + label + ' login ke idea.ai dengan negara tidak terbaca (IP ' + (result?.ip || '?') + ').')
    return
  }
  // Zona waktu mengikuti negara proxy bila diketahui; perbedaan dilaporkan, bukan diam-diam.
  const tzForCountry = COUNTRY_TZ[result.country]
  if (tzForCountry && tzForCountry !== fp.tz) {
    fp.tz = tzForCountry
    await saveFingerprint(ctx.chat.id, fp).catch(() => say('gagal menyimpan fingerprint'))
    await edit('🌐 Proxy ' + label + ' login ke idea.ai dengan negara ' + result.country + ' (IP ' + result.ip + ').' +
      '\n⏱ Zona waktu disesuaikan: ' + tzForCountry + ' (sebelumnya ' + fp.tz + ' tidak selaras dengan negara proxy).')
    return
  }
  const mismatch = !tzForCountry ? ' · zona waktu ' + fp.tz + ' belum dipetakan untuk negara ini' : ''
  await edit('🌐 Proxy ' + label + ' login ke idea.ai dengan negara ' + result.country + ' (IP ' + result.ip + ').' + mismatch)
}

// ── Diagnostik read-only: apa yang bisa dilihat situs dari browser ini ───────
// Tidak mengubah sidik jari, proxy, sesi, atau pengaturan. Satu pesan, diedit.
const DIAG_PROBE = () => {
  const out = {}
  const nav = navigator
  out.userAgent = nav.userAgent
  out.webdriver = String(nav.webdriver)
  out.platform = nav.platform
  out.languages = (nav.languages || []).join(', ')
  out.cores = nav.hardwareConcurrency
  out.memory = nav.deviceMemory || null
  out.plugins = nav.plugins ? nav.plugins.length : 0
  out.pluginItem = !!(nav.plugins && typeof nav.plugins.item === 'function')
  out.uaData = nav.userAgentData && nav.userAgentData.brands
    ? nav.userAgentData.brands.map(brand => brand.brand + ' ' + brand.version).join(', ')
    : null
  out.screen = screen.width + 'x' + screen.height
  out.avail = screen.availWidth + 'x' + screen.availHeight
  out.viewport = innerWidth + 'x' + innerHeight
  out.outer = outerWidth + 'x' + outerHeight
  out.dpr = window.devicePixelRatio
  out.chrome = !!(window.chrome && window.chrome.runtime)
  out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  out.offset = new Date().getTimezoneOffset()
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info')
      out.glVendor = gl.getParameter(gl.VENDOR)
      out.glRenderer = gl.getParameter(gl.RENDERER)
      out.glUnmasked = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null
      out.glMaxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    }
  } catch {}
  try {
    out.audio = new (window.AudioContext || window.webkitAudioContext)().sampleRate
  } catch {}
  return out
}

function diagText(fp, label, probe, trace, build = '') {
  const lines = ['🔍 Diagnostik browser', 'Proxy: ' + label,
    'Build: ' + (build ? 'channel ' + build : '❌ headless shell bawaan')]
  if (trace?.country) lines.push('Negara keluar: ' + trace.country + ' · IP ' + trace.ip)
  else if (trace?.error) lines.push('⚠️ Koneksi proxy: ' + trace.error)
  else lines.push('Negara keluar: tidak terbaca')
  if (!probe) {
    lines.push('Profil browser: tidak terbaca')
    return lines.join('\n')
  }
  lines.push('Zona waktu browser: ' + probe.tz + ' (offset ' + probe.offset + ')')
  lines.push('UA: ' + String(probe.userAgent).slice(0, 120))
  lines.push('webdriver: ' + (probe.webdriver === 'undefined' ? 'tidak ada ✓' : probe.webdriver))
  lines.push('Client Hints: ' + (probe.uaData || '❌ tidak ada'))
  lines.push('platform: ' + probe.platform + ' · cpu ' + probe.cores + ' · memori ' + probe.memory + ' GB')
  lines.push('plugins: ' + probe.plugins + ' · item(): ' + (probe.pluginItem ? 'ada ✓' : '❌ tidak ada'))
  lines.push('Layar ' + probe.screen + ' · avail ' + probe.avail + ' · viewport ' + probe.viewport + ' · outer ' + probe.outer)
  lines.push('WebGL: ' + (probe.glUnmasked || probe.glRenderer || 'tidak ada') + ' · maks tekstur ' + (probe.glMaxTex || '?'))
  lines.push('Audio: ' + (probe.audio || '?') + ' Hz · chrome.runtime: ' + (probe.chrome ? 'ada ✓' : 'tidak ada'))
  const issues = []
  // Headless shell menulis HeadlessChrome di UA; channel chromium dengan user agent
  // pilihan tidak. Jadi UA yang memuat HeadlessChrome berarti opsi userAgent tidak
  // terpakai — peluncur yang salah, bukan sekadar build headless.
  if (!build) issues.push('channel ' + (BROWSER_CHANNEL || 'chromium') + ' tidak terpakai — jalankan npx playwright install chromium di server')
  if (/HeadlessChrome/i.test(String(probe.userAgent))) issues.push('UA masih memuat HeadlessChrome — user agent pilihan tidak terpakai')
  if (!probe.uaData) issues.push('Client Hints tidak ada — penanda headless yang kuat')
  // Chrome desktop selalu punya WebGL; tidak ada sama sekali berarti SwiftShader ditolak
  // (Chrome baru butuh --enable-unsafe-swiftshader) dan itu penanda server yang jelas.
  if (!probe.glUnmasked && !probe.glRenderer) issues.push('WebGL tidak ada — Chrome desktop selalu punya WebGL')
  // Chrome sungguhan melaporkan webdriver false; true menandai otomasi, dan undefined
  // adalah nilai yang tidak pernah ada di Chrome asli.
  if (probe.webdriver === 'true') issues.push('navigator.webdriver true — browser terbaca sebagai otomasi')
  if (probe.webdriver === 'undefined') issues.push('navigator.webdriver undefined — Chrome asli melaporkan false')
  if (!probe.pluginItem) issues.push('plugins bukan PluginArray asli')
  // Sehat berarti layar dan jendela lebih besar dari viewport; sama persis = headless.
  if (probe.screen === probe.viewport || probe.outer === probe.viewport) issues.push('layar = viewport (pola headless)')
  if (/SwiftShader|llvmpipe|software/i.test(String(probe.glUnmasked || probe.glRenderer))) issues.push('renderer software (container tanpa GPU) — konsisten, tapi khas server')
  if (trace?.country && COUNTRY_TZ[trace.country] && COUNTRY_TZ[trace.country] !== probe.tz) issues.push('zona waktu browser tidak cocok dengan negara proxy')
  if (trace?.error) issues.push('proxy bermasalah: ' + trace.error)
  lines.push('', issues.length
    ? 'Hasil: ' + issues.length + ' hal perlu diperhatikan\n- ' + issues.join('\n- ')
    : 'Hasil: tidak ada kontradiksi konfigurasi yang terlihat.')
  return lines.join('\n')
}

async function runDiagnostics(ctx) {
  if (ctx.chat?.type !== 'private') return
  const fp = await fingerprint(ctx)
  const entry = fp.proxies?.[fp.active]
  const label = entry ? entry.label + ' (#' + (fp.active + 1) + '/' + fp.proxies.length + ')' : 'tanpa proxy'
  const card = await ctx.reply('🔍 Diagnostik…\nMembuka browser sementara (proxy: ' + label + ', zona waktu: ' + fp.tz + ')').catch(() => null)
  if (!card?.message_id) return
  const edit = text => ctx.telegram.editMessageText(ctx.chat.id, card.message_id, undefined, text).catch(() => {})
  await runBrowserJob(ctx, 'Diagnostik', async () => {
    // Peluncur yang sama dengan sesi login: chromium.launch() mengabaikan
    // userAgent/viewport/locale/timezoneId (itu opsi konteks), sehingga laporan lama
    // mengukur browser mentah dan bukan yang dilihat idea.ai.
    const fs = await import('node:fs/promises')
    const dir = (ctx.session.dir || '.sessions/diag-' + (ctx.chat?.id || 'anon')) + '-diag'
    await fs.mkdir(dir, { recursive: true }).catch(() => {})
    let context
    try {
      context = trackBrowser(await launchBrowser(dir, fp))
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
      await edit('⚠️ Diagnostik gagal membuka browser: ' + String(error.message || error).slice(0, 160))
      return
    }
    try {
      // Browser lama (dan stub test) belum tentu punya addInitScript.
      if (typeof context.addInitScript === 'function') await context.addInitScript(STEALTH_SCRIPT).catch(() => {})
      const page = context.pages()[0] || await context.newPage()
      await alignFingerprint(page)
      let trace = null
      try {
        const response = await page.goto(TRACE_URL.href, { waitUntil: 'domcontentloaded', timeout: 20000 })
        const body = typeof response?.text === 'function' ? await response.text() : ''
        const fields = Object.fromEntries(String(body).split('\n').map(line => line.split('='))
          .filter(part => part.length === 2).map(([key, value]) => [key.trim(), value.trim()]))
        trace = { country: fields.loc || null, ip: fields.ip || '?' }
      } catch (error) {
        trace = { error: String(error.message || error).slice(0, 120) }
      }
      // Profil dibaca setelah halaman idea.ai terbuka: navigator.userAgentData tidak
      // ada di about:blank, jadi probe di halaman kosong selalu melaporkan Client
      // Hints hilang padahal browser aslinya punya.
      let probe = null
      try {
        await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
        if (typeof page.evaluate === 'function') probe = await page.evaluate(DIAG_PROBE).catch(() => null)
      } catch (error) {
        if (!trace?.error) trace = { ...trace, error: String(error.message || error).slice(0, 120) }
      }
      await edit(diagText(fp, label, probe, trace, context.browserChannel))
    } finally {
      await context?.close().catch(() => {})
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }).catch(error => edit('⚠️ Diagnostik gagal: ' + String(error.message || error).slice(0, 160)))
}

async function openLogin(ctx) {
  const login = ctx.session.login
  login.step = 'open'
  ctx.session.account = 'login'
  // Kartu login pertama: tanpa ini editMessageText di tahap berikutnya tidak punya
  // pesan untuk diedit dan chat tampak diam setelah email|password dikirim.
  if (!login.messageId) {
    const card = await ctx.reply(loginText('open'), formKeyboard()).catch(() => null)
    if (card?.message_id) login.messageId = card.message_id
  }
  // Seluruh siklus Set Akun adalah satu job antrean (butir 13.D); cek proxy, startSession
  // dan sisa alurnya berjalan di dalam job yang sama, bukan membuat job lagi.
  await runBrowserJob(ctx, 'Set Akun', async () => {
    await precheckProxy(ctx)
    return startSession(ctx)
  })
}

function loginText(stage = ctxSession.login?.step) {
  const lines = {
    open: 'Login dari VPS',
    filled: 'Email dan password sudah terisi di browser VPS.',
    submit: 'Mengirim form login/daftar…',
    otp: 'OTP diperlukan',
    check: 'Memeriksa halaman…'
  }
  const tail = {
    open: 'Tekan tombol di bawah bila layar tidak bergerak.',
    filled: 'Tombol Daftar/Masuk akan menekan form di situs.',
    submit: 'Tunggu, biasanya beberapa detik.',
    otp: 'Kirim kode OTP dari email sebagai angka. Kode berlaku sampai 10 menit.',
    check: 'Jangan tutup chat.'
  }
  return '🔐 ' + (lines[stage] || lines.open) + '\n' + (tail[stage] || tail.open) + '\nMode: ' + modeLabel() + '.'
}

function modeLabel(mode = ctxSession.login?.mode || AUTH_MODE) {
  return mode === 'register' ? 'Daftar akun baru' : 'Masuk akun lama'
}

function formKeyboard(mode = ctxSession.login?.mode || AUTH_MODE) {
  const mark = current => (current === mode ? '● ' : '○ ')
  return Markup.inlineKeyboard([
    [Markup.button.callback(mark('login') + 'Masuk', 'account_mode_login'), Markup.button.callback(mark('register') + 'Daftar', 'account_mode_register')],
    [Markup.button.callback('Kirim form', 'account_submit')],
    [Markup.button.callback('Coba isi ulang', 'account_refill')],
    [Markup.button.callback('Batal', 'account_cancel')]
  ])
}

function otpKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Kirim ulang lewat situs', 'account_resend')],
    [Markup.button.callback('Batal', 'account_cancel')]
  ])
}

async function success(ctx) {
  const login = ctx.session.login
  login.step = 'success'
  ctx.session.account = 'confirmed'
  terminalProgress(4, 'Login terverifikasi', 'done')
  await sendShot(ctx, '✅ Berhasil login ke akun ' + login.email + '. Sesi VPS untuk akun ini tersimpan.', menu)
  await closeLogin(ctx)
}

async function closeLogin(ctx) {
  const login = ctx.session.login
  if (!login) return
  await login.context?.close().catch(() => {})
  ctx.session.login = null
}

// Situs tidak berpindah URL setelah form dikirim; modal auth hanya hilang bila berhasil.
async function signedIn(page) {
  if (typeof page.evaluate !== 'function') return null
  return page.evaluate(s => {
    if (document.querySelector(s.dialog)) return false
    return !document.querySelector(s.email)
  }, { dialog: sel.dialog, email: sel.email }).catch(() => null)
}

// Pesan kesalahan situs tampil di paragraf modal, bukan di elemen role=alert.
async function authNotice(page) {
  if (typeof page.evaluate !== 'function') return ''
  return page.evaluate(s => [...document.querySelectorAll(s)].map(p => (p.textContent || '').trim()).filter(Boolean).join(' | ').slice(0, 300), sel.notice).catch(() => '')
}

// Modal yang masih terbuka bisa berisi permintaan verifikasi email: akunnya sudah
// dibuat tetapi belum aktif, jadi bukan berarti form gagal.
async function dialogText(page) {
  if (typeof page.evaluate !== 'function') return ''
  return page.evaluate(s => ((document.querySelector(s)?.innerText) || '').replace(/\s+/g, ' ').slice(0, 600), sel.dialog).catch(() => '')
}

async function verifyPrompt(page) {
  const text = await dialogText(page)
  const found = String(text || '').match(VERIFY_RE)
  return found ? found[0].trim() : ''
}

async function checkOutcome(ctx, page) {
  if (await page.locator(sel.otp).first().isVisible().catch(() => false)) {
    ctx.session.login.step = 'otp'
    ctx.session.account = 'otp'
    terminalProgress(3, 'Halaman meminta OTP')
    await sendShot(ctx, '📨 Situs meminta verifikasi OTP.\nKirim kode dari email sebagai angka. Kode jadi kedaluwarsa dalam 10 menit.', otpKeyboard())
    ctx.session.login.deadline = Date.now() + OTP_TIMEOUT
    return 'otp'
  }
  const notice = await authNotice(page)
  const login = ctx.session.login
  if (notice && HUMAN_CHECK_RE.test(notice) && AUTH_ERROR_RE.test(notice)) {
    const later = await turnstileState(page)
    if (later?.token && !login.turnstile?.token && !login.reshot) {
      // Token bisa saja terbentuk belakangan saat form sudah ditolak: kirim ulang
      // sekali di sesi yang sama sebelum menyimpulkan proxy/IP ditolak.
      login.reshot = true
      login.turnstile = later
      terminalProgress(3, 'Token Cloudflare muncul, form dikirim ulang')
      await submit(page)
      return 'tetap'
    }
  }
  if (notice && AUTH_ERROR_RE.test(notice)) {
    if (HUMAN_CHECK_RE.test(notice) && (ctx.session.login.retries || 0) < 3 && (await rotateProxy(ctx))) {
      ctx.session.login.step = 'open'
      ctx.session.login.notice = notice
      terminalProgress(3, 'Browser terdeteksi, mengganti proxy', 'running')
      await ctx.reply('🔁 Browser terdeteksi situs. Proxy diganti ke #' + (ctx.session.fp.active + 1) + '/' + ctx.session.fp.proxies.length + ' (' + ctx.session.fp.proxies[ctx.session.fp.active].label + '), lalu login diulang.')
      return 'retry'
    }
    ctx.session.login.step = 'error'
    ctx.session.login.notice = notice
    ctx.session.account = 'manual'
    terminalProgress(4, 'Situs menolak form', 'failed')
    const caption = HUMAN_CHECK_RE.test(notice)
      ? '🤖 Situs menolak karena pemeriksaan anti-bot Cloudflare (Turnstile), bukan karena email/sandi:\n' + notice + '\n' + antiBotHint(ctx)
      : '❌ Situs menolak form: ' + notice
    await sendShot(ctx, caption, Markup.inlineKeyboard([
      [Markup.button.callback('Coba isi ulang', 'account_refill')],
      [Markup.button.callback('Batal', 'account_cancel')]
    ]))
    return 'error'
  }
  if (await signedIn(page) === true) {
    await success(ctx)
    return 'success'
  }
  const verify = await verifyPrompt(page)
  if (verify) {
    ctx.session.login.step = 'verify'
    ctx.session.login.notice = verify
    ctx.session.account = 'manual'
    terminalProgress(4, 'Situs meminta verifikasi email', 'running')
    await sendShot(ctx, '📧 Akun dibuat, situs minta verifikasi email:\n' + verify +
      '\nBuka inbox ' + ctx.session.login.email + ' (cek juga folder spam), klik tautan verifikasinya, lalu tekan Sudah login.', Markup.inlineKeyboard([
      [Markup.button.callback('Sudah login', 'account_done')],
      [Markup.button.callback('Coba isi ulang', 'account_refill')],
      [Markup.button.callback('Batal', 'account_cancel')]
    ]))
    return 'verify'
  }
  return 'tetap'
}

// Situs tidak mengubah URL dan kadang butuh puluhan detik untuk menjawab (validasi
// akun, kirim email). Periksa berulang sampai ada tanda pasti atau batas waktu habis.
async function waitForResult(ctx, page) {
  const started = Date.now()
  const deadline = started + RESULT_TIMEOUT
  let told = false
  for (;;) {
    const outcome = await checkOutcome(ctx, page)
    if (outcome !== 'tetap') return outcome
    const now = Date.now()
    if (now >= deadline) return 'tetap'
    if (!told && now - started > 15000 && ctx.session.login?.messageId) {
      told = true
      await ctx.telegram.editMessageText(ctx.chat.id, ctx.session.login.messageId, undefined,
        '🔐 Memeriksa halaman… situs masih memproses. Bot menunggu sampai ada tanda pasti.', formKeyboard()).catch(() => {})
    }
    await sleep(POLL_MS)
  }
}

async function submitForm(ctx) {
  const login = ctx.session.login
  login.retries = login.retries || 0
  for (;;) {
    login.step = 'submit'
    await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('submit'), formKeyboard()).catch(() => {})
    await agreeTerms(login.page, login.mode)
    login.turnstile = await waitForTurnstile(login.page, TURNSTILE_WAIT_MS)
    await warmUp(login.page)
    await submit(login.page)
    await login.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
    await sleep(1200)
    login.turnstile = (await turnstileState(login.page)) || login.turnstile
    login.step = 'check'
    const outcome = await waitForResult(ctx, login.page)
    if (outcome === 'retry' && login.retries < 3) {
      login.retries += 1
      // Sesi lama dibuang dulu: profil browser baru membuat situs tidak mengenali
      // bot yang sama, lalu login/daftar diulang dari awal dengan proxy berikutnya.
      await restartSession(ctx)
      await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('filled'), formKeyboard()).catch(() => {})
      continue
    }
    if (outcome === 'otp' || outcome === 'error' || outcome === 'success' || outcome === 'verify') return
    if (outcome === 'tetap' || outcome === 'retry') {
      login.step = 'manual'
      ctx.session.account = 'manual'
      terminalProgress(4, 'Hasil form tidak pasti', 'failed')
      return sendShot(ctx, '❓ Situs belum memberi jawaban yang jelas setelah ' + Math.round(RESULT_TIMEOUT / 1000) +
        ' detik: tidak ada OTP, tidak ada pesan berhasil, dan modal login masih terbuka.\nPeriksa layar di atas. Bila tombolnya masih berputar, tunggu sebentar lalu tekan Coba isi ulang — bot akan menghapus sesi browser dan mengulang login/daftar dari awal.', Markup.inlineKeyboard([
        [Markup.button.callback('Coba isi ulang', 'account_refill')],
        [Markup.button.callback('Sudah login', 'account_done')],
        [Markup.button.callback('Batal', 'account_cancel')]
      ]))
    }
    return
  }
}

async function sendOtp(ctx, code) {
  const login = ctx.session.login
  login.attempt = login.attempt || 0
  if (login.attempt >= OTP_MAX) return ctx.reply('Batas ' + OTP_MAX + ' kali kirim OTP tercapai. Kirim /batal lalu ulang Set Akun.', menu)
  await ctx.deleteMessage().catch(() => {})
  login.step = 'submit'
  ctx.session.account = 'otp'
  terminalProgress(3, 'OTP dikirim ke situs')
  const message = await ctx.reply('⏳ Mengirim OTP ' + (login.attempt + 1) + '/' + OTP_MAX + '…', menu)
  login.messageId = message.message_id
  await typeInto(login.page, sel.otp, code, 'otp')
  await submit(login.page)
  await login.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  await sleep(1200)
  const outcome = await waitForResult(ctx, login.page)
  if (outcome === 'otp') {
    login.attempt += 1
    return
  }
  if (outcome === 'error' || outcome === 'success' || outcome === 'verify') return
  if (outcome === 'tetap') {
    login.attempt += 1
    if (login.attempt >= OTP_MAX) {
      ctx.session.account = 'manual'
      return sendShot(ctx, '❌ OTP ' + login.attempt + ' kali ditolak atau hasil belum terbaca. Coba isi ulang atau urungkan dengan /batal.', Markup.inlineKeyboard([
        [Markup.button.callback('Coba isi ulang', 'account_refill')],
        [Markup.button.callback('Sudah login', 'account_done')]
      ]))
    }
    return sendShot(ctx, '❌ OTP belum diterima (' + login.attempt + '/' + OTP_MAX + '). Periksa layar, kirim kode terbaru dari email.', otpKeyboard())
  }
}

bot.start(ctx => ctx.chat.type === 'private' ? showMenu(ctx) : ctx.reply('Buka bot di chat pribadi.'))

bot.command('status', async ctx => {
  if (ctx.chat?.type !== 'private') return
  const { card, account, email } = ctx.session
  const tail = ctx.session.login ? 'Login berjalan, tunggu arahan bot.' : (busy ? 'Cek trial berjalan.' : 'Browser VPS bebas.')
  return ctx.reply('Status akun: ' + (ACCOUNT_LABEL[account] || ACCOUNT_LABEL.email) + '\nEmail: ' + (email || 'belum diisi') + '\nVCC: ' + (card ? '✅ siap' : '⬜ belum') + '\n' + tail, menu)
})

bot.command('batal', async ctx => {
  if (ctx.chat?.type !== 'private') return
  if (ctx.session.fpSetup) {
    ctx.session.fpSetup = null
    return ctx.reply('Pengaturan fingerprint dibatalkan.', menu)
  }
  cancelJobs(ctx.chat.id)
  if (!ctx.session.login) return ctx.reply('Tidak ada penautan akun yang berjalan.' + (queue.length ? ' ' + statsLine() : ''), menu)
  await closeLogin(ctx)
  ctx.session.account = ctx.session.email ? 'email' : false
  return ctx.reply('Penautan dibatalkan. Sesi VPS akun ini tetap tersimpan, sandi dilepas dari memori.', menu)
})

bot.command('lepaskan', async ctx => {
  if (ctx.chat?.type !== 'private') return
  if (ctx.session.login || busy) return ctx.reply('Tunggu sampai tidak ada proses berjalan.')
  const fs = await import('node:fs/promises')
  await fs.rm(ctx.session.dir || '', { recursive: true, force: true }).catch(() => {})
  ctx.session.account = false
  ctx.session.email = null
  return ctx.reply('Sesi VPS akun ini dilepas.', menu)
})

bot.hears('Set Akun', async ctx => {
  if (ctx.chat.type !== 'private') return
  if (ctx.session.login) return ctx.reply('Penautan masih berjalan. Kirim /batal untuk mengulang.', menu)
  ctx.session.account = 'email'
  ctx.session.email = null
  ctx.session.accountSetup = { stage: 'askEmail' }
  return ctx.reply([
    'Set Akun · kirim email dan sandi dalam satu pesan',
    'Format: email|password',
    'Contoh: nama@example.com|rahasia123',
    'Pesan berisi email|sandi dihapus otomatis setelah dibaca.',
    'Sandi hanya di memori proses, tidak ditulis ke disk.'
  ].join('\n'), menu)
})

bot.hears('Set VCC', ctx => {
  if (ctx.chat.type !== 'private') return
  return ctx.reply('Siapkan kartu untuk diisi langsung di checkout resmi.', Markup.inlineKeyboard([
    [Markup.button.callback('Sudah siap', 'ready_card')]
  ]))
})

// ── Fingerprint: zona waktu + daftar proxy ───────────────────────────────────
function fpKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Atur zona waktu', 'fp_tz'), Markup.button.callback('Tambah proxy', 'fp_proxy')],
    [Markup.button.callback('Proxy berikutnya', 'fp_next'), Markup.button.callback('Hapus semua proxy', 'fp_clear')],
    [Markup.button.callback('🔍 Diagnostik', 'fp_diag')]
  ])
}

async function showFingerprint(ctx) {
  const fp = await fingerprint(ctx)
  return ctx.reply(fpText(fp) + '\n\nRotasi: bila situs menandai browser sebagai bot, bot otomatis pindah ke proxy berikutnya (maksimal 3 kali ulang).', fpKeyboard())
}

bot.hears('🧬 Fingerprint', ctx => {
  if (ctx.chat.type !== 'private') return
  return showFingerprint(ctx)
})

bot.action('fp_tz', async ctx => {
  await ctx.answerCbQuery()
  if (ctx.chat?.type !== 'private') return
  ctx.session.fpSetup = 'tz'
  const fp = await fingerprint(ctx)
  return ctx.reply('Kirim zona waktu IANA, contoh: Asia/Jakarta, Europe/Berlin, America/New_York.\nSekarang: ' + fp.tz + '\nKetik /batal untuk membatalkan.')
})

bot.action('fp_proxy', async ctx => {
  await ctx.answerCbQuery()
  if (ctx.chat?.type !== 'private') return
  ctx.session.fpSetup = 'proxy'
  return ctx.reply('Kirim satu atau beberapa proxy, satu per baris (atau dipisah koma).\nFormat: http://user:sandi@host:port, socks5://host:port, atau host:port\nContoh:\nhttp://user:pass@1.2.3.4:8080\nsocks5://5.6.7.8:1080\nKetik /batal untuk membatalkan.')
})

bot.action('fp_next', async ctx => {
  await ctx.answerCbQuery()
  if (ctx.chat?.type !== 'private') return
  const fp = await fingerprint(ctx)
  if (fp.proxies.length < 2) return ctx.reply('Perlu minimal 2 proxy untuk memutar. Tambah dulu lewat Tambah proxy.')
  fp.active = (fp.active + 1) % fp.proxies.length
  await saveFingerprint(ctx.chat.id, fp)
  return ctx.reply(fpText(fp) + '\nProxy aktif diganti. Berlaku pada Set Akun berikutnya.')
})

bot.action('fp_clear', async ctx => {
  await ctx.answerCbQuery()
  if (ctx.chat?.type !== 'private') return
  const fp = await fingerprint(ctx)
  fp.proxies = []
  fp.active = 0
  await saveFingerprint(ctx.chat.id, fp)
  return ctx.reply('Daftar proxy dihapus. Browser kembali berjalan tanpa proxy.')
})

bot.action('fp_diag', async ctx => {
  await ctx.answerCbQuery()
  return runDiagnostics(ctx)
})

bot.action('ready_card', async ctx => {
  await ctx.answerCbQuery()
  if (ctx.chat?.type !== 'private') return
  ctx.session.card = true
  return showMenu(ctx)
})

bot.hears('▶️ Mulai Proses', ctx => {
  if (ctx.chat.type !== 'private') return
  if (ctx.session.login) {
    return ctx.reply('Penautan akun belum selesai. Kirim OTP, atau /batal untuk membatalkan.', menu)
  }
  if (!ctx.session.card || !isAccountDone(ctx.session.account)) return showMenu(ctx)
  return checkTrial(ctx)
})
bot.command('trial', checkTrial)
bot.action('check', async ctx => {
  await ctx.answerCbQuery()
  return checkTrial(ctx)
})

bot.action('account_submit', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  const login = ctx.session.login
  if (!login || login.step === 'submit' || login.step === 'otp') return ctx.answerCbQuery('Tunggu proses berjalan.')
  await ctx.answerCbQuery()
  try {
    await submitForm(ctx)
  } catch (error) {
    say(String(error))
    ctx.session.account = 'manual'
    await sendShot(ctx, '❌ Form tidak berhasil dikirim: ' + String(error.message || error).slice(0, 120), formKeyboard())
  }
})

bot.action('account_refill', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  const login = ctx.session.login
  if (!login) return ctx.answerCbQuery('Tidak ada penautan berjalan.')
  await ctx.answerCbQuery()
  try {
    login.attempt = 0
    login.step = 'open'
    ctx.session.account = 'login'
    await ctx.reply('🔁 Mengulang dari awal: folder sesi browser dihapus, Chromium dijalankan ulang, lalu login/daftar diisi kembali.')
    // Bukan sekadar memuat ulang halaman: sesi lama dibuang supaya situs tidak
    // mengenali browser yang sama dan alurnya benar-benar mulai dari nol.
    await restartSession(ctx)
    login.step = 'filled'
    await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('filled'), formKeyboard()).catch(() => {})
    return sendShot(ctx, '🔁 Sesi browser baru dibuat dan form diisi ulang (mode ' + modeLabel() + '). Tekan Kirim form.', formKeyboard())
  } catch (error) {
    say(String(error))
    return sendShot(ctx, '❌ Isi ulang gagal: ' + String(error.message || error).slice(0, 120), formKeyboard())
  }
})

// Ganti mode tanpa mengulang Set Akun: modal berganti ke form Masuk atau Daftar.
for (const mode of ['login', 'register']) {
  bot.action('account_mode_' + mode, async ctx => {
    if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
    const login = ctx.session.login
    if (!login) return ctx.answerCbQuery('Tidak ada penautan berjalan.')
    if (login.step === 'submit') return ctx.answerCbQuery('Tunggu proses berjalan.')
    await ctx.answerCbQuery()
    try {
      login.mode = mode
      login.step = 'filled'
      await applyMode(login.page, mode)
      await enterEmail(login.page)
      await enterPassword(login.page)
      await agreeTerms(login.page, mode)
      await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('filled'), formKeyboard()).catch(() => {})
      return sendShot(ctx, '🔀 Mode diganti ke ' + modeLabel(mode) + '. Tekan Kirim form.', formKeyboard())
    } catch (error) {
      say(String(error))
      return sendShot(ctx, '❌ Ganti mode gagal: ' + String(error.message || error).slice(0, 120), formKeyboard())
    }
  })
}

bot.action('account_resend', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  const login = ctx.session.login
  if (!login || login.step !== 'otp') return ctx.answerCbQuery('OTP tidak sedang diminta.')
  await ctx.answerCbQuery()
  login.attempt = 0
  ctx.session.account = 'otp'
  return ctx.reply('Tekan Kirim form untuk meminta kode baru.', formKeyboard())
})

bot.action('account_done', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  await ctx.answerCbQuery()
  ctx.session.account = 'manual'
  const login = ctx.session.login
  if (login) await closeLogin(ctx)
  return ctx.reply('Ditandai sudah login oleh user. Belum diverifikasi bot.', menu)
})

bot.action('account_cancel', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  await ctx.answerCbQuery()
  if (ctx.session.login) await closeLogin(ctx)
  cancelJobs(ctx.chat.id)
  ctx.session.account = ctx.session.email ? 'email' : false
  return ctx.reply('Penautan dibatalkan.' + (queue.length ? ' (' + queue.length + ' job batal dari antrean)' : ''), menu)
})

bot.on('text', async ctx => {
  if (ctx.chat.type !== 'private') return
  if (ctx.session.fpSetup) {
    const text = ctx.message.text.trim()
    const fp = await fingerprint(ctx)
    if (ctx.session.fpSetup === 'tz') {
      if (!validTimeZone(text)) return ctx.reply('Zona waktu tidak dikenal: ' + text.slice(0, 40) + '\nContoh yang benar: Asia/Jakarta, Europe/Berlin.')
      fp.tz = text
      ctx.session.fpSetup = null
      await saveFingerprint(ctx.chat.id, fp)
      return ctx.reply(fpText(fp) + '\nZona waktu disimpan. Berlaku pada Set Akun berikutnya.')
    }
    const parsed = text.split(/[\n,]+/).map(parseProxy).filter(Boolean)
    if (!parsed.length) return ctx.reply('Tidak ada proxy yang valid. Contoh: http://user:sand@1.2.3.4:8080 atau socks5://5.6.7.8:1080')
    fp.proxies = parsed.slice(0, 20)
    fp.active = 0
    ctx.session.fpSetup = null
    await saveFingerprint(ctx.chat.id, fp)
    return ctx.reply(fpText(fp) + '\n' + parsed.length + ' proxy disimpan.')
  }
  const login = ctx.session.login
  if (login && login.step === 'otp') {
    const code = ctx.message.text.trim()
    if (!OTP_RE.test(code)) return ctx.reply('Kirim kode sebagai angka saja, 4–8 digit.')
    return sendOtp(ctx, code)
  }
  const setup = ctx.session.accountSetup
  if (!setup || setup.stage !== 'askEmail') return
  const raw = ctx.message.text.trim()
  const email = raw.split('|')[0]?.trim()
  const password = raw.split('|').slice(1).join('|')
  if (!/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(email || '') || !password) {
    return ctx.reply('Format: email|password. Contoh: nama@example.com|rahasia123')
  }
  await ctx.deleteMessage().catch(() => {})
  ctx.session.email = email
  ctx.session.dir = '.sessions/' + ctx.chat.id
  ctx.session.login = { email, password, mode: AUTH_MODE, dir: ctx.session.dir, chatId: ctx.chat.id, step: 'open', attempt: 0, deadline: 0 }
  ctxSession = ctx.session
  const fs = await import('node:fs/promises')
  await fs.mkdir(ctx.session.dir, { recursive: true })
  setup.stage = 'done'
  return openLogin(ctx).catch(async error => {
    say(String(error))
    await closeLogin(ctx)
    ctx.session.account = 'manual'
    const raw = String(error.message || error)
    if (PROXY_TUNNEL_RE.test(raw)) {
      return ctx.reply('❌ Proxy menolak koneksi ke idea.ai (' + raw.slice(0, 100) + ').\nPeriksa kuota/kredensial proxy di tombol Fingerprint, atau hapus proxy untuk login tanpa proxy.', menu)
    }
    return ctx.reply('❌ Gagal membuka halaman login: ' + raw.slice(0, 140) + '\nCoba Set Akun lagi atau isi selector di .env.', menu)
  })
})

const otpTimer = setInterval(async () => {
  for (const login of activeLogins()) {
    if (login.step !== 'otp' || !login.deadline) continue
    if (Date.now() < login.deadline) continue
    login.step = 'expired'
    login.deadline = 0
    terminalProgress(3, 'OTP kedaluwarsa', 'failed')
    await login.ctx.reply('⌛ OTP kedaluwarsa 10 menit. Kirim /batal lalu ulangi, atau tekan Coba isi ulang bila halaman masih terbuka.', Markup.inlineKeyboard([
      [Markup.button.callback('Coba isi ulang', 'account_refill')],
      [Markup.button.callback('Batal', 'account_cancel')]
    ])).catch(() => {})
  }
}, 30_000)

function activeLogins() {
  const list = []
  // chatId disimpan di data login: ctx.session sendiri tidak punya field chatId,
  // sehingga pengingat kedaluwarsa OTP dulu dikirim ke tujuan undefined.
  if (ctxSession?.login && ctxSession.login.step === 'otp' && ctxSession.login.chatId) {
    list.push({ ...ctxSession.login, ctx: { reply: (...a) => bot.telegram.sendMessage(ctxSession.login.chatId, ...a) } })
  }
  return list
}

// Pesan error Telegraf bisa memuat URL bot yang berisi token; jangan sampai masuk log VPS.
function redactToken(message) {
  const token = process.env.BOT_TOKEN || ''
  let safe = String(message)
  if (token) safe = safe.split(token).join('<BOT_TOKEN>')
  return safe.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot<disembunyikan>')
}

// Kesalahan handler tidak boleh mematikan proses, cukup dicatat di log VPS.
bot.catch(error => {
  console.error('Gagal menangani permintaan Telegram: ' + redactToken(error?.message || error))
})

let stopping = false
async function shutdown(signal) {
  if (stopping) return
  stopping = true
  console.log('\nMenerima ' + signal + '. Menutup bot dan browser…')
  clearInterval(otpTimer)
  for (const handle of processTimers) clearInterval(handle)
  cancelJobs('shutdown')
  try { bot.stop(signal) } catch {}
  await Promise.all([...openBrowsers].map(browser => browser.close().catch(() => {})))
  openBrowsers.clear()
  console.log('Bot berhenti.')
  process.exit(0)
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { shutdown(signal) })

try {
  await bot.launch()
  console.log('HRS Idea Auto aktif. Kirim /start lewat chat pribadi bot.')
} catch (error) {
  console.error('Gagal menjalankan bot Telegram: ' + redactToken(error?.message || error))
  process.exit(1)
}

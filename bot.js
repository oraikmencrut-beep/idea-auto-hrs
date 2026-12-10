import { Telegraf, Markup, session } from 'telegraf'
import { chromium } from 'playwright'

// TODO VERIFIKASI: rute login/register, iframe, dan Cloudflare Idea.ai belum terbukti.
// Semua selector bisa ditimpa dari .env tanpa menyentuh kode ini.
const sel = {
  email: process.env.IDEA_SEL_EMAIL || 'input[type=email], input[autocomplete=email], input[name*=email i]',
  password: process.env.IDEA_SEL_PASSWORD || 'input[type=password], input[name*=password i]',
  otp: process.env.IDEA_SEL_OTP || 'input[autocomplete=one-time-code], input[name*=otp i], input[name*=code i], input[inputmode=numeric]',
  submit: process.env.IDEA_SEL_SUBMIT || 'button[type=submit], input[type=submit]',
  register: process.env.IDEA_SEL_REGISTER || 'text=/^(daftar|register|sign ?up)$/i',
  login: process.env.IDEA_SEL_LOGIN || 'text=/^(masuk|login|sign ?in)$/i'
}
const OTP_TIMEOUT = Number(process.env.IDEA_OTP_TIMEOUT_MIN || 10) * 60_000
const OTP_MAX = Number(process.env.IDEA_OTP_MAX || 3)
const OTP_RE = /^\d{4,8}$/
const DEBUG = Boolean(process.env.DEBUG_SCREENSHOT)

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
    page = await browser.newPage({ viewport: { width: 1100, height: 820 } })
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
const menu = Markup.keyboard([['Set VCC', 'Set Akun'], ['▶️ Mulai Proses']]).resize()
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
  await field.click({ timeout: 5000 })
  await field.fill('')
  await field.fill(value).catch(() => field.type(value, { delay: 25 }))
  return field
}

async function submit(page) {
  const button = page.locator(sel.submit).first()
  if (await button.isVisible().catch(() => false)) {
    await button.click({ timeout: 5000 })
    return
  }
  // No submit button, fall back to pressing Enter in the last field.
  const password = page.locator(sel.password).first()
  if (await password.isVisible().catch(() => false)) return password.press('Enter')
  const email = page.locator(sel.email).first()
  return email.press('Enter')
}

async function enterEmail(page) {
  const email = page.locator(sel.login).first()
  if (await email.isVisible().catch(() => false)) await email.click({ timeout: 5000 }).catch(() => {})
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

async function sendShot(ctx, caption, extra = {}) {
  const photo = await shot(ctxSession.login.page)
  if (!photo) return ctx.reply(caption, extra)
  return ctx.replyWithPhoto({ source: photo, filename: 'idea.png' }, { caption, ...extra })
}

async function openLogin(ctx) {
  const login = ctx.session.login
  login.step = 'open'
  ctx.session.account = 'login'
  await ctx.reply('Membuka halaman login di VPS. Progress juga terlihat di terminal.')
  terminalProgress(1, 'Chromium persisten dijalankan')
  login.context = trackBrowser(await chromium.launchPersistentContext(login.dir, { headless: true, viewport: { width: 1000, height: 760 } }))
  const page = login.context.pages()[0] || await login.context.newPage()
  login.page = page
  page.on('crash', () => say('page crash'))
  const response = await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
  if (!response?.ok()) throw new Error('halaman login tidak merespons normal')
  terminalProgress(2, 'Halaman login terbuka')
  if (DEBUG) await sendShot(ctx, 'Debug · halaman login')
  await enterEmail(page)
  terminalProgress(3, 'Email terisi, password menunggu')
  login.messageId = (await ctx.reply(loginText(), formKeyboard())).message_id
  if (!(await page.locator(sel.password).first().isVisible().catch(() => false))) {
    try { await page.locator(sel.login).first().click({ timeout: 3000 }) } catch {}
    await pick(page, sel.password, 'password')
  }
  await enterPassword(page)
  terminalProgress(4, 'Email dan password terisi, siap dikirim')
  await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText(), formKeyboard())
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
  return '🔐 ' + (lines[stage] || lines.open) + '\n' + (tail[stage] || tail.open)
}

function formKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Login + Daftar', 'account_submit')],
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

async function notLoggedIn(page) {
  // Password field still on screen means the form is back, so do not claim success.
  return page.locator(sel.password).first().isVisible().catch(() => false)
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
  if (urlChanged(page) && !(await notLoggedIn(page))) return success(ctx)
  return 'tetap'
}

function urlChanged(page) {
  try {
    const now = new URL(page.url())
    if (process.env.IDEA_AUTH_PATH && !now.pathname.includes(process.env.IDEA_AUTH_PATH.replace(/^\//, ''))) return false
    return now.pathname !== loginUrl.pathname
  } catch {
    return false
  }
}

async function submitForm(ctx) {
  const login = ctx.session.login
  login.step = 'submit'
  await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('submit'), formKeyboard()).catch(() => {})
  await submit(login.page)
  await login.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 1500))
  login.step = 'check'
  const outcome = await checkOutcome(ctx, login.page)
  if (outcome === 'otp') return
  if (outcome === 'tetap') {
    login.step = 'manual'
    ctx.session.account = 'manual'
    terminalProgress(4, 'Hasil form tidak pasti', 'failed')
    return sendShot(ctx, '❓ Tidak ada OTP dan tidak terdeteksi berhasil.\nPeriksa layar di atas. Kirim OTP bila situs ternyata memintanya, atau tekan Coba isi ulang.', Markup.inlineKeyboard([
      [Markup.button.callback('Coba isi ulang', 'account_refill')],
      [Markup.button.callback('Sudah login', 'account_done')],
      [Markup.button.callback('Batal', 'account_cancel')]
    ]))
  }
}

async function sendOtp(ctx, code) {
  const login = ctx.session.login
  login.attempt = login.attempt || 0
  if (login.attempt > OTP_MAX) return ctx.reply('Batas ' + OTP_MAX + ' kali kirim OTP tercapai. Kirim /batal lalu ulang Set Akun.', menu)
  await ctx.deleteMessage().catch(() => {})
  login.step = 'submit'
  ctx.session.account = 'otp'
  terminalProgress(3, 'OTP dikirim ke situs')
  const message = await ctx.reply('⏳ Mengirim OTP ' + (login.attempt + 1) + '/' + OTP_MAX + '…', menu)
  login.messageId = message.message_id
  await typeInto(login.page, sel.otp, code, 'otp')
  await submit(login.page)
  await login.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 1500))
  const outcome = await checkOutcome(ctx, login.page)
  if (outcome === 'otp') {
    login.attempt += 1
    return
  }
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
  if (!ctx.session.login) return ctx.reply('Tidak ada penautan akun yang berjalan.', menu)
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
    await login.page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await enterEmail(login.page)
    await enterPassword(login.page)
    login.step = 'filled'
    await ctx.telegram.editMessageText(ctx.chat.id, login.messageId, undefined, loginText('filled'), formKeyboard()).catch(() => {})
    return sendShot(ctx, '🔁 Form diisi ulang. Tekan Login + Daftar.', formKeyboard())
  } catch (error) {
    say(String(error))
    return sendShot(ctx, '❌ Isi ulang gagal: ' + String(error.message || error).slice(0, 120), formKeyboard())
  }
})

bot.action('account_resend', async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  const login = ctx.session.login
  if (!login || login.step !== 'otp') return ctx.answerCbQuery('OTP tidak sedang diminta.')
  await ctx.answerCbQuery()
  login.attempt = 0
  ctx.session.account = 'otp'
  return ctx.reply('Isi lewat tombol: tekan Login + Daftar untuk meminta kode baru.', formKeyboard())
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
  ctx.session.account = ctx.session.email ? 'email' : false
  return ctx.reply('Penautan dibatalkan.', menu)
})

bot.on('text', async ctx => {
  if (ctx.chat.type !== 'private') return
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
  ctx.session.login = { email, password, step: 'open', attempt: 0, deadline: 0 }
  ctxSession = ctx.session
  const fs = await import('node:fs/promises')
  await fs.mkdir(ctx.session.dir, { recursive: true })
  setup.stage = 'done'
  return openLogin(ctx).catch(async error => {
    say(String(error))
    await closeLogin(ctx)
    ctx.session.account = 'manual'
    return ctx.reply('❌ Gagal membuka halaman login: ' + String(error.message || error).slice(0, 140) + '\nCoba Set Akun lagi atau isi selector di .env.', menu)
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
  if (ctxSession?.login && ctxSession.login.step === 'otp') {
    list.push({ ...ctxSession.login, ctx: { reply: (...a) => bot.telegram.sendMessage(ctxSession.chatId || ctxSession.from?.id, ...a) } })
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

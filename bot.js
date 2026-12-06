import { Telegraf, Markup, session } from 'telegraf'
import { chromium } from 'playwright'

const url = new URL(process.env.IDEA_TRIAL_URL || 'https://www.idea.ai/')
if (url.protocol !== 'https:' || !['idea.ai', 'www.idea.ai'].includes(url.hostname) || url.username || url.password || url.port) {
  throw new Error('IDEA_TRIAL_URL harus berupa URL HTTPS resmi Idea.ai')
}
if (!process.env.BOT_TOKEN) throw new Error('Isi BOT_TOKEN di .env')
const bot = new Telegraf(process.env.BOT_TOKEN)
const buttons = Markup.inlineKeyboard([
  [Markup.button.url('Buka Idea.ai', url.href)],
  [Markup.button.callback('Cek ulang', 'check')]
])
let busy = false

function terminalProgress(step, label, state = 'running') {
  const bar = '■'.repeat(step) + '·'.repeat(4 - step)
  const line = 'HRS Idea Auto  [' + bar + ']  ' + step + '/4  ' + label
  if (!process.stdout.isTTY) return console.log(line)
  const color = state === 'failed' ? 31 : state === 'done' ? 32 : 36
  process.stdout.write('\r\x1b[2K\x1b[' + color + 'm' + line + '\x1b[0m' + (state === 'running' ? '' : '\n'))
}

async function checkTrial(ctx) {
  if (ctx.chat?.type !== 'private') return ctx.reply('Buka chat pribadi bot untuk cek trial.')
  if (busy) return ctx.reply('Browser lagi dipakai. Coba lagi sebentar.')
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
    browser = await chromium.launch()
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
bot.use(session({ defaultSession: () => ({ card: false, account: false }) }))

function showMenu(ctx) {
  const { card, account } = ctx.session
  const count = Number(card) + Number(account)
  return ctx.reply(menuText(card, account, count), menu)
}

function menuText(card, account, count = Number(card) + Number(account)) {
  return [
    'HRS Idea Auto',
    'Persiapan ' + count + '/2',
    (card ? '✅' : '⬜') + ' VCC siap',
    (account ? '✅' : '⬜') + ' Login akun dikonfirmasi user',
    count === 2 ? 'Tekan Mulai Proses untuk cek halaman penawaran.' : 'Konfirmasi kedua tahap dulu.'
  ].join('\n')
}

bot.start(ctx => ctx.chat.type === 'private' ? showMenu(ctx) : ctx.reply('Buka bot di chat pribadi.'))
bot.hears('Set Akun', async ctx => {
  if (ctx.chat.type !== 'private') return
  await ctx.reply('Kirim alamat email akun lu saja. Password dan OTP diisi langsung di situs Idea.ai.')
  ctx.session.accountSetup = { step: 'email' }
  ctx.session.account = false
})

bot.action(['account_email', 'account_done', 'ready_account'], async ctx => {
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery()
  const setup = ctx.session.accountSetup
  const emailStep = ctx.callbackQuery.data === 'account_email'
  if (!setup || setup.id !== ctx.callbackQuery.message?.message_id ||
      ctx.callbackQuery.data === 'ready_account' || setup.step !== (emailStep ? 1 : 2)) {
    return ctx.answerCbQuery('Pakai langkah terbaru dari Set Akun.')
  }
  await ctx.answerCbQuery()
  if (emailStep) {
    await ctx.editMessageText('2/2 · Cek inbox email, lalu masukkan OTP di halaman Idea.ai yang tadi. Setelah berhasil masuk, konfirmasi di sini.', Markup.inlineKeyboard([
      [Markup.button.callback('Saya sudah berhasil masuk', 'account_done')]
    ]))
    setup.step = 2
    return
  }
  await ctx.editMessageText(menuText(ctx.session.card, true))
  ctx.session.account = true
  delete ctx.session.accountSetup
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
  if (!ctx.session.card || !ctx.session.account) return showMenu(ctx)
  return checkTrial(ctx)
})
bot.command('trial', checkTrial)
bot.action('check', async ctx => {
  await ctx.answerCbQuery()
  return checkTrial(ctx)
})
bot.on('text', async ctx => {
  if (ctx.chat.type !== 'private' || ctx.session.accountSetup?.step !== 'email') return
  const email = ctx.message.text.trim()
  if (!/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(email) || email.length > 254) {
    if (email.includes('|')) await ctx.deleteMessage().catch(() => {})
    return ctx.reply('Kirim satu alamat email saja, misalnya nama@example.com.')
  }
  const message = await ctx.reply('Email sudah disetel untuk sesi ini. Buka Idea.ai dan masukkan email yang sama. Kalau situs meminta kode, tekan tombol di bawah.', Markup.inlineKeyboard([
    [Markup.button.url('Buka Idea.ai', url.href)],
    [Markup.button.callback('Situs sudah meminta OTP', 'account_email')]
  ]))
  ctx.session.email = email
  ctx.session.accountSetup = { id: message.message_id, step: 1 }
})
bot.catch(() => console.error('Gagal menangani permintaan Telegram'))
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => bot.stop(signal))
await bot.launch()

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

async function checkTrial(ctx) {
  if (ctx.chat?.type !== 'private') return ctx.reply('Buka chat pribadi bot untuk cek trial.')
  if (busy) return ctx.reply('Browser lagi dipakai. Coba lagi sebentar.')
  busy = true
  let browser
  let page
  try {
    await ctx.reply('Lagi cek halaman trial Idea.ai…')
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1100, height: 820 } })
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25000 })
    if (!response?.ok()) throw new Error('page')
    const offer = page.getByText(/start (?:your |a )?free trial|try for free/i).first()
    const visible = await offer.waitFor({ timeout: 8000 }).then(() => true, () => false)
    const caption = visible ? 'Tawaran trial terlihat di halaman publik. Kelayakan akun dan biaya saat checkout belum diperiksa.' : 'Tawaran trial belum terlihat di halaman ini.'
    await ctx.replyWithPhoto({ source: await page.screenshot({ timeout: 5000 }) }, { caption, ...buttons })
  } catch {
    const photo = await page?.screenshot({ timeout: 3000 }).catch(() => null)
    const caption = 'Gagal memeriksa halaman Idea.ai. Tekan Cek ulang untuk membuka sesi baru.'
    if (photo) await ctx.replyWithPhoto({ source: photo }, { caption, ...buttons })
    else await ctx.reply(caption, buttons)
  } finally {
    try { await browser?.close() } finally { busy = false }
  }
}
const menu = Markup.keyboard([['Set VCC', 'Set Akun'], ['▶️ Mulai Proses']]).resize()
bot.use(session({ defaultSession: () => ({ card: false, account: false }) }))

function showMenu(ctx) {
  const { card, account } = ctx.session
  const count = Number(card) + Number(account)
  return ctx.reply([
    'HRS Idea Auto',
    'Persiapan ' + count + '/2',
    (card ? '✅' : '⬜') + ' VCC siap',
    (account ? '✅' : '⬜') + ' Akun siap',
    count === 2 ? 'Tekan Mulai Proses untuk cek halaman penawaran.' : 'Konfirmasi kedua tahap dulu.'
  ].join('\n'), menu)
}

bot.start(ctx => ctx.chat.type === 'private' ? showMenu(ctx) : ctx.reply('Buka bot di chat pribadi.'))
for (const [label, key, prompt] of [
  ['Set VCC', 'card', 'Siapkan kartu untuk diisi langsung di checkout resmi.'],
  ['Set Akun', 'account', 'Siapkan akun untuk login langsung di Idea.ai.']
]) {
  bot.hears(label, ctx => {
    if (ctx.chat.type !== 'private') return
    return ctx.reply(prompt, Markup.inlineKeyboard([[Markup.button.callback('Sudah siap', 'ready_' + key)]]))
  })
  bot.action('ready_' + key, async ctx => {
    await ctx.answerCbQuery()
    if (ctx.chat?.type !== 'private') return
    ctx.session[key] = true
    return showMenu(ctx)
  })
}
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
bot.catch(() => console.error('Gagal menangani permintaan Telegram'))
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => bot.stop(signal))
await bot.launch()

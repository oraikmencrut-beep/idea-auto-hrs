import { Telegraf, Markup } from 'telegraf'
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
bot.start(ctx => ctx.reply('HRS Idea Auto • Pakai /trial buat cek halaman trial Idea.ai.', buttons))
bot.command('trial', checkTrial)
bot.action('check', async ctx => {
  await ctx.answerCbQuery()
  return checkTrial(ctx)
})
bot.catch(() => console.error('Gagal menangani permintaan Telegram'))
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => bot.stop(signal))
await bot.launch()

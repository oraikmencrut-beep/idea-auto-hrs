import { parseArgs } from 'node:util'
import { LocalStore, UserError, settings, webUrl } from './src/config.js'
import { Runtime } from './src/runtime.js'
import { loginIdea, registerIdea } from './src/register.js'
import { terminal } from './src/terminal.js'

function dashboard(ui, runtime) {
  const { config, browser, health } = runtime
  const proxy = config.proxy ? config.proxy + ' · ' + (health || 'belum diperiksa') : 'langsung'
  const mode = config.headless ? 'headless' : 'headed'
  ui.print(ui.paint(36, '\n━━ IDEA HRS  /  Terminal ━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  ui.print('  Chromium ' + mode + ' · ' + (browser.origin || (browser.active ? 'siap' : 'mati')) +
    ' · RSS Node ' + Math.round(process.memoryUsage().rss / 1048576) + ' MB')
  ui.print('  Koneksi ' + proxy + ' · timeout ' + config.timeoutMs + ' ms\n')
  ui.print('  1  Buka URL          2  Klik elemen       3  Isi kolom')
  ui.print('  4  Login             5  OTP manual        6  Screenshot')
  ui.print('  7  Pengaturan        8  Cek proxy         9  Tutup sesi')
  ui.print(' 10  Cek trial        11  Daftar Idea.ai   12  Login Idea.ai')
  ui.print('  0  Keluar           Menu 11/12 memakai email|password\n')
}

async function configure(ui, runtime, store, saved) {
  ui.print('Perubahan menutup sesi aktif. Hanya gunakan proxy tepercaya.')
  ui.print('1  Mode browser    2  Timeout    3  Proxy    4  Koneksi langsung    0  Batal')
  const action = await ui.ask('Pengaturan')
  let patch
  switch (action) {
    case '0': return
    case '1': {
      const mode = await ui.ask('1 headless / 2 headed')
      if (!['1', '2'].includes(mode)) throw new UserError('Mode tidak dikenal.')
      patch = { headless: mode === '1' }
      break
    }
    case '2':
      patch = { timeoutMs: Number(await ui.ask('Timeout dalam ms (1000–60000)')) }
      break
    case '3': {
      const proxy = (await ui.secret('Alamat http(s)://host:port tanpa kredensial')).trim()
      if (!proxy) throw new UserError('Alamat wajib diisi.')
      const auth = (await ui.ask('Proxy memerlukan pengguna dan sandi? [y/t]')).toLowerCase()
      if (!['y', 't'].includes(auth)) throw new UserError('Pilih y atau t.')
      patch = { proxy, proxyAuth: auth === 'y' }
      break
    }
    case '4': patch = { proxy: '', proxyAuth: false }; break
    default: throw new UserError('Pengaturan tidak dikenal.')
  }
  const next = settings({ ...saved, ...patch })
  await store.save(next)
  Object.assign(saved, next)
  await runtime.close()
  runtime.config = settings({ ...runtime.config, ...patch })
  ui.log('Pengaturan tersimpan.')
}

async function execute(choice, ui, runtime, store, saved) {
  if (choice === '11') return registerIdea(await runtime.ready(), ui)
  if (choice === '12') return loginIdea(await runtime.ready(), ui)
  if (choice === '7') return configure(ui, runtime, store, saved)
  if (choice === '8') return runtime.checkProxy()
  if (choice === '9') {
    await runtime.close()
    return ui.log('Sesi ditutup.')
  }
  if (choice === '1') {
    const url = webUrl((await ui.ask('URL [https://www.idea.ai/]')).trim() || 'https://www.idea.ai/')
    const browser = await runtime.ready()
    const status = await ui.progress('Membuka halaman', () => browser.navigate(url.href))
    return ui.log('Halaman terbuka · HTTP ' + status)
  }

  if (!['2', '3', '4', '5', '6', '10'].includes(choice)) throw new UserError('Pilih nomor menu yang tersedia.')
  const origin = runtime.browser.origin
  if (!origin) throw new UserError('Gunakan menu 1 untuk membuka halaman.')
  const browser = await runtime.ready()
  const field = async label => (await ui.ask(label)).trim()
  const required = async label => {
    const value = await field(label)
    if (!value) throw new UserError('Selector wajib diisi.')
    return value
  }
  switch (choice) {
    case '2': {
      const selector = await required('Selector untuk diklik')
      await ui.progress('Mengklik', () => browser.click(selector))
      return ui.log('Elemen diklik.')
    }
    case '3': {
      const selector = await required('Selector kolom')
      const value = await ui.secret('Nilai')
      await ui.progress('Mengisi kolom', () => browser.fill(selector, value, origin))
      return ui.log('Kolom terisi.')
    }
    case '4': {
      ui.print('Tujuan ' + origin + ' · Enter memakai selector bawaan. Hanya login ke akun Anda.')
      const userField = await field('Selector pengguna [email]')
      const passwordField = await field('Selector sandi [password]')
      const submit = await field('Tombol login [submit]')
      const username = await ui.secret('Email atau nama pengguna')
      const password = await ui.secret('Sandi')
      const otp = await ui.progress('Mengirim login', () =>
        browser.login({ username, password, userField, passwordField, submit, origin }))
      return ui.log(otp ? 'Situs meminta OTP. Gunakan menu 5.' : 'Form dikirim. Periksa hasil lewat menu 6.')
    }
    case '5': {
      ui.print('Tujuan ' + origin)
      const selector = await field('Selector OTP [otomatis]')
      const submit = await field('Tombol konfirmasi [kosong = hanya isi]')
      const code = await ui.secret('OTP 4–8 digit')
      await ui.progress('Mengisi OTP', () => browser.otp({ code, field: selector, submit, origin }))
      return ui.log(submit ? 'OTP dikirim. Periksa hasil lewat menu 6.' : 'OTP terisi.')
    }
    case '6': {
      const path = await ui.progress('Menyimpan PNG', async () => store.screenshot(await browser.screenshot()))
      return ui.log('Screenshot privat · ' + path)
    }
    case '10': {
      const visible = await ui.progress('Memeriksa penawaran pada halaman', () => browser.trial())
      return ui.log(visible ? 'Tawaran trial terlihat.' : 'Tawaran trial belum terlihat.')
    }
  }
}

// Playwright errors may contain selectors, typed values and URLs.
function report(error) {
  if (error instanceof UserError) return error.message
  if (error.name === 'TimeoutError') return 'Waktu habis. Periksa selector, halaman, atau koneksi.'
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return 'Gunakan --headed, --headless, --login atau --register.'
  if (['EACCES', 'ENOSPC', 'EPERM'].includes(error.code)) return 'Periksa izin direktori dan ruang penyimpanan.'
  return 'Aksi gagal. Periksa koneksi, status browser, dan keunikan selector.'
}

const controller = new AbortController()
const { signal } = controller
const stop = () => controller.abort()
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
for (const name of signals) process.on(name, stop)
const ui = terminal(process.stdin, process.stdout, stop, signal)
const store = new LocalStore()
let runtime
let closing
try {
  const { values } = parseArgs({ options: {
    headed: { type: 'boolean' }, headless: { type: 'boolean' }, register: { type: 'boolean' }, login: { type: 'boolean' }
  } })
  if (values.headed && values.headless) throw new UserError('Pilih satu mode browser.')
  if (values.login && values.register) throw new UserError('Pilih satu tindakan, login atau daftar.')
  const saved = await store.load()
  const config = { ...saved }
  if (values.headed || values.headless) config.headless = !!values.headless
  runtime = new Runtime(config, ui, signal)
  signal.addEventListener('abort', () => {
    closing = runtime.close().catch(() => { process.exitCode = 1 })
  }, { once: true })
  ui.print('Gunakan hanya pada situs yang mengizinkan. Hentikan jika ada CAPTCHA atau pembatasan akses.')
  let choice = values.register ? '11' : values.login ? '12' : ''
  while (!signal.aborted) {
    if (!choice) {
      dashboard(ui, runtime)
      runtime.resumeIdle()
      choice = (await ui.ask('Pilih menu')).trim()
      runtime.pauseIdle()
    }
    if (choice === '0') break
    try { await execute(choice, ui, runtime, store, saved) }
    catch (error) { if (!signal.aborted) ui.log(report(error), true) }
    choice = ''
  }
} catch (error) {
  if (!signal.aborted) { ui.log(report(error), true); process.exitCode = 1 }
} finally {
  ui.close()
  try {
    await closing
    await runtime?.close()
  }
  catch { ui.log('Gagal menutup sesi.', true); process.exitCode = 1 }
  for (const name of signals) process.off(name, stop)
  ui.print('Idea HRS berhenti.')
}

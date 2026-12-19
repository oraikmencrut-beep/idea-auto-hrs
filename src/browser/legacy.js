import { chromium } from 'playwright'
import { sel, trialVisible } from './idea.js'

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
// Browser/context yang sedang terbuka, ditutup lagi saat proses dihentikan.
const openBrowsers = new Set()
function trackBrowser(browser) {
  openBrowsers.add(browser)
  for (const event of ['disconnected', 'close']) browser.on(event, () => openBrowsers.delete(browser))
  return browser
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

async function shot(login) {
  return login?.page?.screenshot({ timeout: 6000 }).catch(() => null)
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

function proxyOf(fp) {
  const entry = fp?.proxies?.[fp.active]
  if (!entry) return undefined
  return { server: entry.server, username: entry.username, password: entry.password }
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

export async function inspectTrial(stage) {
  let browser, page
  try {
    await stage(1, 'Menjalankan Chromium')
    browser = trackBrowser(await chromium.launch())
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await stage(2, 'Membuka halaman Idea.ai')
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25000 })
    if (!response?.ok()) throw new Error('page')
    await stage(3, 'Mencari penawaran trial')
    const visible = await trialVisible(page)
    await stage(4, 'Mengambil screenshot')
    const photo = await page.screenshot({ timeout: 5000 })
    return { visible, photo }
  } catch {
    const photo = await page?.screenshot({ timeout: 3000 }).catch(() => null)
    return { failed: true, photo }
  } finally {
    await browser?.close()
  }
}

export async function diagnose(dir, fp) {
  const fs = await import('node:fs/promises')
  await fs.mkdir(dir, { recursive: true }).catch(() => {})
  let context
  try {
    context = trackBrowser(await launchBrowser(dir, fp))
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
    return { probe, trace, build: context.browserChannel }
  } finally {
    await context?.close().catch(() => {})
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function openSession(login, fp) {
  const { dir } = login
  login.context = trackBrowser(await launchBrowser(dir, fp))
  // Browser lama (dan stub test) belum tentu punya addInitScript.
  if (typeof login.context.addInitScript === 'function') await login.context.addInitScript(STEALTH_SCRIPT).catch(() => {})
  const page = login.context.pages()[0] || await login.context.newPage()
  login.page = page
  await alignFingerprint(page)
  page.on('crash', () => say('page crash'))
  const response = await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
  if (!response?.ok()) throw new Error('halaman login tidak merespons normal')
}

export async function fillAccount({ page, mode, email, password }) {
  await openAuthDialog(page)
  await applyMode(page, mode)
  await typeInto(page, sel.email, email, 'email')
  await typeInto(page, sel.password, password, 'password')
  await agreeTerms(page, mode)
}

export async function sendForm(login, code) {
  if (code) await typeInto(login.page, sel.otp, code, 'otp')
  else await agreeTerms(login.page, login.mode)
  await submit(login.page)
  await login.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  await sleep(1200)
  login.turnstile = (await turnstileState(login.page)) || login.turnstile
}

// Kalimat kesalahan yang dipakai situs (mis. "The password you entered ... is incorrect").
const AUTH_ERROR_RE = /(incorrect|wrong password|not registered|no account|already (?:registered|exists|in use)|invalid|opps|something went wrong|required|at least \d+|too short|blocked|suspended|could ?n[o']t|could not)/i
// Situs menolak bukan karena kredensial, tapi karena proteksi anti-bot (reCAPTCHA/Cloudflare).
const HUMAN_CHECK_RE = /(verify that you are human|verify you are human|are you human|unusual traffic|captcha)/i
// Setelah form dikirim, situs kadang butuh puluhan detik (validasi akun, kirim email)
// tanpa mengubah URL. Bot menunggu tanda pasti sampai batas ini, tidak berhenti
// setelah networkidle seperti sebelumnya sehingga sempat "tidak terdeteksi berhasil".
const rawResultTimeout = process.env.IDEA_RESULT_TIMEOUT_S
const RESULT_TIMEOUT = (rawResultTimeout === undefined || rawResultTimeout === '' ? 45 : Math.max(0, Number(rawResultTimeout) || 0)) * 1000
const POLL_MS = 600

export async function waitForOutcome({ page }, onWaiting) {
  const started = Date.now()
  let told = false
  for (;;) {
    const notice = await authNotice(page)
    const challenge = HUMAN_CHECK_RE.test(notice)
    if (challenge) return { status: 'error', notice, challenge }
    if (await isVisible(page, sel.otp)) return { status: 'otp' }
    if (notice && AUTH_ERROR_RE.test(notice)) return { status: 'error', notice }
    if (await signedIn(page)) return { status: 'success' }
    const verify = await verifyPrompt(page)
    if (verify) return { status: 'verify', verify }
    const elapsed = Date.now() - started
    if (elapsed >= RESULT_TIMEOUT) return { status: 'tetap' }
    if (!told && elapsed > 15000) {
      told = true
      await onWaiting?.()
    }
    await sleep(POLL_MS)
  }
}

export async function closeSession(login) {
  await login.context?.close().catch(() => {})
  login.context = null
  login.page = null
}

export async function closeAll() {
  await Promise.all([...openBrowsers].map(browser => browser.close().catch(() => {})))
  openBrowsers.clear()
}

export { openBrowsers, url, BROWSER_CHANNEL, checkProxyCountry, shot, RESULT_TIMEOUT }

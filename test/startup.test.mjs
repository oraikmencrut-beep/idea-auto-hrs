// Startup, error handling dan shutdown bot.js diuji dengan stub telegraf/playwright.
// Stub ditulis ke folder sementara saat test berjalan, jadi tidak ada dependensi tambahan.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, copyFileSync, cpSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import test, { after } from 'node:test'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const WORK = mkdtempSync(join(tmpdir(), 'hrs-startup-'))
const TRACE = join(WORK, 'trace.log')
const HOOKS = pathToFileURL(join(WORK, 'hooks.mjs'))
const TOKEN = '999888:dummy-token-uji'
const tracePath = JSON.stringify(TRACE)

cpSync(join(REPO, 'src'), join(WORK, 'src'), { recursive: true })
copyFileSync(join(REPO, 'bot.js'), join(WORK, 'bot.js'))
writeFileSync(join(WORK, 'package.json'), JSON.stringify({ name: 'hrs-startup-run', private: true, type: 'module' }))
writeFileSync(HOOKS, `
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
const map = { telegraf: ${JSON.stringify(join(WORK, 'telegraf.mjs'))}, playwright: ${JSON.stringify(join(WORK, 'playwright.mjs'))} }
registerHooks({
  resolve(spec, ctx, next) {
    if (map[spec]) return { url: pathToFileURL(map[spec]).href, shortCircuit: true }
    return next(spec, ctx)
  }
})
`)
writeFileSync(join(WORK, 'telegraf.mjs'), `
import { appendFileSync } from 'node:fs'
const trace = m => appendFileSync(${tracePath}, m + '\\n')

export const Markup = {
  keyboard: rows => {
    const markup = { reply_markup: { keyboard: rows, resize_keyboard: true } }
    markup.resize = () => markup
    return markup
  },
  inlineKeyboard: rows => ({ reply_markup: { inline_keyboard: rows } }),
  button: { url: (t, u) => ({ text: t, url: u }), callback: (t, d) => ({ text: t, callback_data: d }) }
}
export const session = () => (ctx, next) => { ctx.session ??= {}; return next() }

const anyFn = async () => ({ message_id: 1 })
const fake = () => new Proxy({}, {
  get(t, k) {
    if (k === 'chat') return { id: 12345, type: 'private' }
    if (k === 'message') return { message_id: 1 }
    if (k === 'from') return { id: 12345 }
    if (k === 'telegram') return new Proxy({}, { get: () => anyFn })
    if (k === 'session') return (t.session ??= {})
    if (k === 'callbackQuery') return { message: { message_id: 1 } }
    if (typeof k === 'symbol') return undefined
    return anyFn
  }
})

export class Telegraf {
  constructor(token) {
    this.token = token
    this.telegram = { sendMessage: async () => true, getMe: async () => ({ id: 1, username: 'stub' }) }
    this.actions = new Map()
    trace('construct token=' + (token === 'dummy-token-uji' ? 'set(dummy)' : 'other'))
  }
  use() { trace('use'); return this }
  on(ev) { trace('on ' + ev); return this }
  hears() { trace('hears'); return this }
  command(c) { trace('command ' + c); return this }
  action(a, fn) { trace('action ' + a); this.actions.set(a, fn); return this }
  start() { trace('start'); return this }
  catch(fn) { trace('catch registered'); this._catch = fn; return this }
  launch() {
    trace('launch called')
    if (process.env.STUB_LAUNCH_FAIL) return Promise.reject(new Error('401: Unauthorized (stub)'))
    this._running = true
    if (process.env.STUB_THROW) setTimeout(() => this._catch?.(new Error(process.env.STUB_THROW_TOKEN ? 'gagal memanggil https://api.telegram.org/bot' + process.env.BOT_TOKEN + '/sendMessage' : 'handler meledak (stub)')), 100)
    if (process.env.STUB_SIMULATE_CHECK) setTimeout(() => { trace('simulate checkTrial'); this.actions.get('check')(fake()).catch(e => trace('checkTrial rejected: ' + e.message)) }, 150)
    return new Promise(r => setTimeout(() => { trace('launch resolved'); r() }, 50))
  }
  stop(signal) { trace('stop ' + signal); if (!this._running) throw new Error('Bot is not running!'); this._running = false; return this }
}
`)
writeFileSync(join(WORK, 'playwright.mjs'), `
import { appendFileSync } from 'node:fs'
const trace = m => appendFileSync(${tracePath}, m + '\\n')

class FakePage {
  async goto() {
    if (process.env.STUB_HANG_GOTO) { trace('page.goto hang'); return new Promise(() => {}) }
    return { ok: () => true }
  }
  async waitForTimeout() {}
  getByText() { return { first: () => ({ waitFor: () => new Promise(() => {}) }) } }
  async screenshot() { return Buffer.from('') }
}
class FakeBrowser {
  constructor(name) { this.name = name; this.handlers = {}; this.closed = false }
  on(ev, fn) { this.handlers[ev] = fn; trace('track ' + this.name + ' listen ' + ev); return this }
  async close() {
    if (this.closed) return true
    this.closed = true
    trace('close ' + this.name)
    this.handlers.close?.()
    this.handlers.disconnected?.()
    return true
  }
  async newPage() { trace('newPage'); return new FakePage() }
  async newContext() { return { newPage: async () => new FakePage() } }
}

export const chromium = {
  async launch() { trace('chromium.launch'); return new FakeBrowser('browser') },
  async launchPersistentContext(dir) { trace('chromium.launchPersistentContext ' + dir); return new FakeBrowser('context') }
}
`)
writeFileSync(join(WORK, 'run-signal.mjs'), `
const signal = process.env.TEST_SIGNAL || 'SIGINT'
const delay = Number(process.env.TEST_DELAY_MS || 1200)
const handles = []
const realSetInterval = globalThis.setInterval
globalThis.setInterval = (fn, ms) => { const h = realSetInterval(fn, ms); handles.push(h); return h }
await import('./bot.js')
const realClear = globalThis.clearInterval
globalThis.clearInterval = h => {
  console.log('[test] clearInterval dipanggil; handle cocok=' + handles.includes(h) + '; jumlah interval=' + handles.length)
  return realClear(h)
}
setTimeout(() => { console.log('[test] intervallistener SIGINT=' + process.listenerCount('SIGINT') + ' SIGTERM=' + process.listenerCount('SIGTERM')); if (process.platform === 'win32') process.emit(signal); else process.kill(process.pid, signal) }, delay)
setTimeout(() => { console.log('[test] GAGAL: proses masih hidup setelah ' + signal); process.exit(9) }, delay + 4000)
`)

after(() => rmSync(WORK, { recursive: true, force: true }))

function resetTrace() { rmSync(TRACE, { force: true }) }
function trace() { return existsSync(TRACE) ? readFileSync(TRACE, 'utf8') : '' }

function run(file, env = {}, cwd = WORK, extraArgs = []) {
  const out = spawnSync('node', [...extraArgs, file], {
    cwd,
    env: { ...process.env, BOT_TOKEN: TOKEN, ...env },
    encoding: 'utf8',
    timeout: 60000
  })
  return { status: out.status, signal: out.signal, out: (out.stdout || '') + (out.stderr || '') }
}

// 1. startup + SIGINT
resetTrace()
const sigint = run('run-signal.mjs', { TEST_SIGNAL: 'SIGINT' }, WORK, ['--import', HOOKS.href])
const sigintTrace = trace()

// 2. SIGTERM
resetTrace()
const sigterm = run('run-signal.mjs', { TEST_SIGNAL: 'SIGTERM' }, WORK, ['--import', HOOKS.href])
const sigtermTrace = trace()

// 3. browser terbuka saat shutdown
resetTrace()
const withBrowser = run('run-signal.mjs', { TEST_SIGNAL: 'SIGINT', TEST_DELAY_MS: '1500', STUB_SIMULATE_CHECK: '1', STUB_HANG_GOTO: '1' }, WORK, ['--import', HOOKS.href])
const browserTrace = trace()

// 4. launch gagal (token ditolak)
const launchFail = run('bot.js', { STUB_LAUNCH_FAIL: '1' }, WORK, ['--import', HOOKS.href])

// 5. error handler -> bot.catch
resetTrace()
const handlerThrow = run('run-signal.mjs', { STUB_THROW: '1', TEST_DELAY_MS: '800' }, WORK, ['--import', HOOKS.href])

// 6. kebocoran token dengan dependensi asli.
// Telegraf sudah mengganti token dengan [REDACTED] di pesan errornya (lib/core/network/client.js),
// jadi yang diuji di sini: token mentah tidak muncul, dan ada penanda penyamaran.
// Simulasikan kegagalan jaringan sebelum node-fetch membuka soket.
const offline = pathToFileURL(join(WORK, 'offline.mjs'))
writeFileSync(offline, "import https from 'node:https'; https.request = options => { throw new Error(options.path) }")
const hasTelegraf = existsSync(join(REPO, 'node_modules', 'telegraf', 'package.json'))
const realDeps = hasTelegraf && run('bot.js', {}, REPO, ['--import', offline.href])

// 7. lapisan penyamaran milik bot.js sendiri (pesan error yang masih memuat token)
resetTrace()
const ownRedact = run('run-signal.mjs', { STUB_THROW: '1', STUB_THROW_TOKEN: '1', TEST_DELAY_MS: '800' }, WORK, ['--import', HOOKS.href])

test('bot.launch() dipanggil dan resolve', () => {
  assert.ok(/launch called/.test(sigintTrace) && /launch resolved/.test(sigintTrace) && /HRS Idea Auto aktif/.test(sigint.out), sigint.out.slice(0, 300))
})

test('SIGINT -> shutdown -> exit 0', () => {
  assert.equal(sigint.status, 0, `status=${sigint.status} signal=${sigint.signal} out=${sigint.out.slice(-300)}`)
  assert.match(sigint.out, /Menerima SIGINT/)
  assert.match(sigint.out, /Bot berhenti\./)
})

test('bot.stop(SIGINT) dipanggil', () => {
  assert.match(sigintTrace, /stop SIGINT/)
})

test('tepat 1 listener SIGINT dan 1 SIGTERM (process.once)', () => {
  assert.match(sigint.out, /intervallistener SIGINT=1 SIGTERM=1/, sigint.out.match(/intervallistener[^\n]*/)?.[0])
})

test('timer OTP dan monitoring dibersihkan saat shutdown (clearInterval handle cocok)', () => {
  // 2 interval terdaftar (OTP + monitor resource) dan keduanya di-clear saat SIGINT.
  assert.match(sigint.out, /clearInterval dipanggil; handle cocok=true; jumlah interval=2/, sigint.out.match(/clearInterval[^\n]*/)?.[0])
  assert.equal((sigint.out.match(/clearInterval dipanggil/g) || []).length, 2, sigint.out)
})

test('tepat 1 kali bot.catch terdaftar', () => {
  assert.equal((sigintTrace.match(/catch registered/g) || []).length, 1, sigintTrace)
})

test('tidak ada proses/launch ganda', () => {
  assert.equal((sigintTrace.match(/launch called/g) || []).length, 1, sigintTrace)
})

test('SIGTERM -> shutdown -> exit 0', () => {
  assert.equal(sigterm.status, 0, `status=${sigterm.status} out=${sigterm.out.slice(-300)}`)
  assert.match(sigterm.out, /Menerima SIGTERM/)
  assert.match(sigtermTrace, /stop SIGTERM/)
})

test('Chromium dilacak saat dibuka', () => {
  assert.match(browserTrace, /track browser listen disconnected/)
  assert.match(browserTrace, /chromium\.launch/)
})

test('Chromium ditutup saat shutdown', () => {
  assert.match(browserTrace, /close browser/)
})

test('shutdown dengan browser terbuka tetap exit 0', () => {
  assert.equal(withBrowser.status, 0, `status=${withBrowser.status} out=${withBrowser.out.slice(-300)}`)
})

test('launch gagal -> log jelas + exit 1', () => {
  assert.equal(launchFail.status, 1, `status=${launchFail.status} out=${launchFail.out.slice(0, 300)}`)
  assert.match(launchFail.out, /Gagal menjalankan bot Telegram: 401/)
})

test('error handler ditangkap bot.catch dan proses tetap hidup', () => {
  assert.match(handlerThrow.out, /Gagal menangani permintaan Telegram: handler meledak/)
  assert.equal(handlerThrow.status, 0, `status=${handlerThrow.status} out=${handlerThrow.out.slice(0, 300)}`)
})

test('dependensi asli: getMe dipanggil, exit 1', { skip: !hasTelegraf }, () => {
  assert.equal(realDeps.status, 1, `status=${realDeps.status} out=${realDeps.out.slice(0, 300)}`)
  assert.match(realDeps.out, /getMe/)
})

test('token Telegram tidak bocor ke log (penanda penyamaran ada)', { skip: !hasTelegraf }, () => {
  const leaks = realDeps.out.includes(TOKEN) || /\bbot\d{5,}:[A-Za-z0-9_-]{5,}/.test(realDeps.out)
  assert.ok(!leaks, realDeps.out.slice(0, 300))
  assert.match(realDeps.out, /\[REDACTED\]|<BOT_TOKEN>/)
})

test('redactToken bot.js menyamarkan token di pesan error sendiri', () => {
  assert.ok(!ownRedact.out.includes(TOKEN), ownRedact.out.slice(0, 300))
  assert.match(ownRedact.out, /<BOT_TOKEN>/)
})

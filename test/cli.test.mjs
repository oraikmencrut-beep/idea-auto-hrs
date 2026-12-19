import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { LocalStore, settings, webUrl } from '../src/config.js'
import { terminal } from '../src/terminal.js'
import { BrowserSession } from '../src/browser/session.js'
import { Runtime } from '../src/runtime.js'
import { parseAccount } from '../src/register.js'

test('email|password memisahkan di tanda pertama dan menolak baris ganda', () => {
  assert.deepEqual(parseAccount(' user@example.test | awal|akhir '), {
    email: 'user@example.test', password: ' awal|akhir '
  })
  for (const value of ['invalid', 'user@example.test', 'user@example.test|', '|secret', 'u@a.test|pw\nb@a.test|pw']) {
    assert.throws(() => parseAccount(value), /format/)
  }
})

test('URL dan proxy menolak skema lokal, kredensial URL, dan pengaturan tidak valid', () => {
  for (const bad of ['file:///tmp/a', 'data:text/html,hello', 'javascript:alert(1)', 'https://u:p@host', 'abc']) {
    assert.throws(() => webUrl(bad), /HTTP/)
  }
  for (const bad of [null, [], { timeoutMs: 0 }, { timeoutMs: 60001 }, { timeoutMs: '3000' },
    { proxyAuth: true }, { headless: 0 }, { proxy: 'http://p:8080/path' }, { proxy: 'http://x?token=a' },
    { proxy: 'https://me:secret@p' }, { proxy: 'socks5://p:123' }]) {
    assert.throws(() => settings(bad))
  }
  assert.equal(settings({ proxy: 'https://proxy.test:8443/' }).proxy, 'https://proxy.test:8443')
})

test('konfigurasi privat memakai daftar izin, tidak menyimpan rahasia, dan gagal aman jika rusak', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hrs-store-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new LocalStore(join(root, 'cli'))
  assert.deepEqual(await store.load(), settings())
  const config = { headless: false, proxy: 'http://127.0.0.1:8000', proxyAuth: true, timeoutMs: 3000 }
  await store.save({ ...config, password: 'hidden', otp: '123456', username: 'hidden' })
  await store.save(config)
  assert.deepEqual(await store.load(), config)
  assert.deepEqual(await readdir(store.dir), ['config.json'])
  assert.doesNotMatch(await readFile(store.file, 'utf8'), /hidden|123456|password|otp/)
  if (process.platform !== 'win32') {
    assert.equal((await stat(store.file)).mode & 0o777, 0o600)
    assert.equal((await stat(store.dir)).mode & 0o777, 0o700)
  }
  await writeFile(store.file, '{broken secret')
  await assert.rejects(store.load(), /config.json tidak valid/)
})

test('TTY menyembunyikan input, menonaktifkan riwayat, dan memulihkan echo serta mode raw', async () => {
  const input = new PassThrough()
  const output = new PassThrough()
  input.isTTY = output.isTTY = true
  input.setRawMode = on => { input.isRaw = on }
  const ctrl = new AbortController()
  const ui = terminal(input, output, () => ctrl.abort(), ctrl.signal)
  let text = ''
  output.on('data', chunk => { text += chunk })
  try {
    for (const value of [' p@ss#word ', '012345']) {
      const answer = ui.secret('Rahasia')
      input.write(value + '\r')
      assert.equal(await answer, value)
      assert.ok(!text.includes(value.trim()))
    }
    const next = ui.ask('Pilih')
    input.write('\x1b[A1\r')
    assert.equal(await next, '1')
    assert.doesNotMatch(text, /p@ss|012345/)
    assert.match(text, /Pilih/)
    const cancelled = ui.secret('Batal')
    input.write('partial\x03')
    await assert.rejects(cancelled, { name: 'AbortError' })
    assert.doesNotMatch(text, /partial/)
  } finally { ui.close() }
  assert.equal(input.isRaw, false)
})

test('OTP harus manual 4–8 digit termasuk angka nol awal', async () => {
  const browser = new BrowserSession()
  for (const code of ['123', '12e4', '123456789']) await assert.rejects(browser.otp({ code }), /digit/)
  let result
  browser.fill = async (field, value) => { result = value }
  await browser.otp({ code: '001234' })
  assert.equal(result, '001234')
})

test('sesi idle melepaskan browser dan gateway tunggal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const runtime = new Runtime(settings(), { log() {} }, new AbortController().signal)
  let closed = 0
  runtime.browser = { active: true, close() { closed++ } }
  runtime.gateway = { close() { closed++ } }
  runtime.resumeIdle()
  t.mock.timers.tick(600000)
  assert.equal(closed, 2)
})

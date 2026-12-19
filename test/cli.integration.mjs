import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { startGateway } from '../src/proxy.js'
import { BrowserSession } from '../src/browser/session.js'
import { settings } from '../src/config.js'

async function listen(t, handler) {
  const server = http.createServer(handler)
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const s of sockets) s.destroy()
    server.close()
  })
  return { server, url: 'http://127.0.0.1:' + server.address().port }
}

async function runCli(t, inputs, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'idea-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const child = spawn(process.execPath, [fileURLToPath(new URL('../cli.js', import.meta.url)), '--headless'], {
    env: { ...process.env, BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', IDEA_CLI_DIR: dir, ...env },
    timeout: 45000
  })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })
  child.stdin.end(inputs.join('\n') + '\n')
  const [status] = await once(child, 'close')
  assert.equal(status, 0, log)
  assert.match(log, /Idea HRS berhenti/)
  return { log, dir }
}

test('dashboard → isi dan klik → login → OTP manual → PNG → tutup, tanpa Telegram', async t => {
  const calls = []
  const { url } = await listen(t, async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    res.setHeader('Content-Type', 'text/html')
    if (req.method === 'POST') calls.push([req.url, Object.fromEntries(new URLSearchParams(body))])
    if (req.url === '/login') return res.end('<form method="post" action="/verify"><input name="otp"><button id="verify">Confirm</button></form>')
    if (req.url === '/verify') return res.end('<main>Try for free</main>')
    res.end('<input id="note"><button id="open" onclick="if(document.querySelector(\'#note\').value===\'test-isi\')document.querySelector(\'form\').hidden=false">Open</button>' +
      '<form hidden method="post" action="/login"><input type="email" name="email"><input type="password" name="password"><button type="submit">Login</button></form>')
  })
  const { log, dir } = await runCli(t, [
    '1', url + '/?private-token', '3', '#note', 'test-isi', '2', '#open',
    '4', '', '', '', 'uji@example.test', 'sandi-rahasia', '5', '', '#verify', '001234',
    '10', '6', '9', '0'
  ])
  assert.doesNotMatch(log, /✗|sandi-rahasia|001234|test-isi|uji@example|private-token/)
  assert.match(log, /Situs meminta OTP/)
  assert.match(log, /Tawaran trial terlihat/)
  assert.deepEqual(calls, [
    ['/login', { email: 'uji@example.test', password: 'sandi-rahasia' }],
    ['/verify', { otp: '001234' }]
  ])
  const files = await readdir(dir)
  assert.equal(files.length, 1)
  assert.match(files[0], /^shot-.*\.png$/)
  const picture = await readFile(join(dir, files[0]))
  assert.equal(picture.subarray(1, 4).toString(), 'PNG')
})

test('situs menolak akses atau meminta CAPTCHA, klik dihentikan tanpa retry', async t => {
  let attempts = 0
  const { url } = await listen(t, (req, res) => {
    if (req.url === '/blocked') { attempts++; res.statusCode = 429 }
    res.end('<button>Continue</button>' + (req.url === '/challenge' ? '<p>Verify you are human</p>' : ''))
  })
  const browser = new BrowserSession()
  t.after(() => browser.close())
  await browser.start(settings())
  for (const path of ['/blocked', '/challenge']) {
    await assert.rejects(browser.navigate(url + path), path === '/blocked' ? /HTTP 429/ : /verifikasi manusia/)
    await assert.rejects(browser.click('button'), /Otomasi dihentikan/)
  }
  assert.equal(attempts, 1)
})

test('gateway terautentikasi membawa health check dan navigasi Chromium lewat proxy lokal', async t => {
  const hits = []
  const target = await listen(t, (req, res) => { hits.push(req.url); res.end('OK') })
  const upstream = await listen(t, (req, res) => {
    const dest = new URL(req.url)
    const expected = 'Basic ' + Buffer.from('pengguna:pw-proxy').toString('base64')
    if (req.headers['proxy-authorization'] !== expected) return res.writeHead(407).end()
    if (dest.origin !== target.url) return res.writeHead(403).end()
    const out = http.request(target.url + '/proxied' + dest.pathname, { method: req.method }, r => r.pipe(res))
    out.on('error', () => res.writeHead(502).end())
    req.pipe(out)
  })
  upstream.server.on('connect', (req, client) => client.destroy())
  const { log, dir } = await runCli(t, [
    '7', '3', upstream.url, 'y', '8', 'pengguna', 'pw-proxy', '1', target.url + '/site', '0'
  ], { IDEA_HEALTH_URL: target.url + '/health' })
  assert.doesNotMatch(log, /✗|pw-proxy/)
  assert.match(log, /Proxy sehat/)
  assert.ok(hits.includes('/proxied/health'))
  assert.ok(hits.includes('/proxied/site'), JSON.stringify(hits))
  assert.ok(hits.every(path => path.startsWith('/proxied/')))
  assert.doesNotMatch(await readFile(join(dir, 'config.json'), 'utf8'), /pengguna|pw-proxy/)
})

test('gateway menolak klien lokal asing, meneruskan CONNECT, menutup socket aktif', async t => {
  const upstream = await listen(t)
  upstream.server.on('connect', (req, socket) => {
    assert.equal(req.url, 'unit.test:443')
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    socket.on('data', chunk => socket.write(chunk))
  })
  const gw = await startGateway(settings({ proxy: upstream.url }))
  t.after(() => gw.close())
  const { server, username, password } = gw.browserProxy
  const address = new URL(server)
  assert.equal(address.hostname, '127.0.0.1')
  const [unknown] = await once(http.get(server), 'response')
  unknown.resume()
  assert.equal(unknown.statusCode, 407)
  const client = net.connect(Number(address.port), '127.0.0.1')
  await once(client, 'connect')
  const token = Buffer.from(username + ':' + password).toString('base64')
  client.write('CONNECT unit.test:443 HTTP/1.1\r\nHost: unit.test:443\r\nProxy-Authorization: Basic ' + token + '\r\n\r\n')
  assert.match((await once(client, 'data'))[0].toString(), /200 Connection Established/)
  client.write('tunnel')
  assert.equal((await once(client, 'data'))[0].toString(), 'tunnel')
  const closed = once(client, 'close')
  await gw.close()
  await closed
})

test('timeout proxy menghentikan navigasi tanpa fallback langsung', async t => {
  let direct = 0
  const target = await listen(t, (_, res) => { direct++; res.end() })
  const upstream = await listen(t, () => {})
  const { log } = await runCli(t, [
    '7', '2', '1000', '7', '3', upstream.url, 't', '1', target.url, '0'
  ], { IDEA_HEALTH_URL: target.url })
  assert.match(log, /Pemeriksaan proxy gagal/)
  assert.match(log, /Waktu koneksi habis/)
  assert.doesNotMatch(log, /Menjalankan Chromium/)
  assert.equal(direct, 0)
})

test('diagnostik proxy membedakan 407 dan kesalahan endpoint tanpa mencetak rahasia', async t => {
  const upstream = await listen(t, (req, res) => {
    res.writeHead(req.url.includes('denied') ? 407 : 503).end('secret-body')
  })
  const gw = await startGateway(settings({ proxy: upstream.url }), { username: 'test', password: 'secret-password' })
  t.after(() => gw.close())
  for (const [path, expected] of [['denied', /407.*autentikasi/], ['unavailable', /Endpoint.*503/]]) {
    await assert.rejects(gw.check('http://unit.test/' + path + '?secret-url'), error => {
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /secret|unit\.test/)
      return true
    })
  }
})

test('SIGTERM saat navigasi macet menutup Chromium dan terminal', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'idea-stop-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const site = await listen(t, () => {})
  // Windows tidak mengirim sinyal POSIX ke proses anak melalui kill().
  const bridge = "process.once('message', () => { process.disconnect(); process.emit('SIGTERM') })"
  const child = spawn(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(bridge),
    fileURLToPath(new URL('../cli.js', import.meta.url))
  ], {
    env: { ...process.env, IDEA_CLI_DIR: dir },
    stdio: ['pipe', 'pipe', 'pipe', 'ipc']
  })
  t.after(() => { if (child.exitCode === null) child.kill() })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const exiting = once(child, 'close')
  const received = once(site.server, 'request')
  child.stdin.write('1\n' + site.url + '\n')
  await received
  const start = Date.now()
  child.send('stop')
  const [status] = await exiting
  assert.equal(status, 0, output)
  assert.ok(Date.now() - start < 10000)
  assert.match(output, /Idea HRS berhenti/)
})

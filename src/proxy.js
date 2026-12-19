import http from 'node:http'
import https from 'node:https'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'playwright'
import { UserError, webUrl } from './config.js'

const basic = (user, password) => 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
const challenge = 'Basic realm="idea-hrs"'
const failure = 'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'

// Keep only a category, never upstream error text, URLs or credentials.
function connectionProblem(error) {
  if (['TimeoutError', 'AbortError'].includes(error.name) || error.code === 'ETIMEDOUT') return 'Waktu koneksi habis.'
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(error.code)) return 'Nama host proxy tidak dapat ditemukan.'
  if (/CERT|TLS|SSL/.test(error.code || '')) return 'Koneksi TLS ke proxy gagal.'
  return 'Koneksi ke proxy gagal.'
}

// Chromium authenticates to loopback with a per-session secret. Only the
// gateway knows the upstream credentials. CONNECT never terminates TLS.
export async function startGateway({ proxy, timeoutMs }, credentials) {
  const upstream = webUrl(proxy)
  const transport = upstream.protocol === 'https:' ? https : http
  const password = randomBytes(24).toString('hex')
  const localAuth = basic('hrs', password)
  const auth = credentials ? { 'proxy-authorization': basic(credentials.username, credentials.password) } : {}
  const sockets = new Set()
  let probeState
  function record(path, reason) {
    if (probeState?.path === path) probeState.reason = reason
  }
  const server = http.createServer({ requestTimeout: timeoutMs, headersTimeout: timeoutMs })
  server.maxConnections = 48
  server.setTimeout(90000, socket => socket.destroy())

  function track(socket) {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
  }
  server.on('connection', track)

  function forward(options, fail) {
    const out = transport.request(upstream, { agent: false, ...options })
    const timer = setTimeout(() => out.destroy(new DOMException('timeout', 'TimeoutError')), timeoutMs)
    const ready = () => clearTimeout(timer)
    out.once('socket', track)
    out.once('response', ready)
    out.once('connect', ready)
    out.once('close', ready)
    out.once('error', error => {
      record(options.path, connectionProblem(error))
      fail()
    })
    return out
  }

  server.on('request', (req, res) => {
    if (req.headers['proxy-authorization'] !== localAuth) {
      res.writeHead(407, { 'Proxy-Authenticate': challenge }).end()
      return
    }
    let url
    try { url = webUrl(req.url) } catch {}
    if (url?.protocol !== 'http:') return res.writeHead(400).end()
    const headers = { ...req.headers, host: url.host }
    for (const key of ['connection', 'proxy-connection', 'proxy-authorization', 'keep-alive', 'upgrade']) delete headers[key]
    const out = forward({ method: req.method, path: url.href, headers: { ...headers, ...auth } }, () => {
      if (!res.headersSent) res.writeHead(502).end()
      else res.destroy()
    })
    out.on('response', response => {
      response.on('error', () => res.destroy())
      if (response.statusCode === 407) {
        record(url.href, 'HTTP 407. Periksa autentikasi proxy.')
        response.destroy()
        return res.writeHead(502).end()
      }
      delete response.headers['proxy-authenticate']
      delete response.headers['proxy-authorization']
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    res.on('close', () => out.destroy())
    req.pipe(out)
  })

  server.on('connect', (req, client, head) => {
    if (req.headers['proxy-authorization'] !== localAuth) {
      return client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: ' + challenge +
        '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }
    if (!/^(?:[\w.-]+|\[[0-9a-f:]+\]):\d{1,5}$/i.test(req.url)) return client.end(failure)
    const out = forward({ method: 'CONNECT', path: req.url, headers: { host: req.url, ...auth } }, () => client.end(failure))
    client.once('close', () => out.destroy())
    out.on('connect', (response, remote, extra) => {
      if (response.statusCode !== 200 || client.destroyed) {
        if (response.statusCode !== 200) {
          record(req.url, response.statusCode === 407 ? 'HTTP 407. Periksa autentikasi proxy.' :
            'Proxy menolak koneksi CONNECT (HTTP ' + response.statusCode + ').')
        }
        remote.destroy()
        return client.end(failure)
      }
      client.once('close', () => remote.destroy())
      remote.once('close', () => client.destroy())
      client.setTimeout(90000, () => client.destroy())
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (extra.length) client.write(extra)
      if (head.length) remote.write(head)
      client.pipe(remote).pipe(client)
    })
    out.end()
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const serverUrl = 'http://127.0.0.1:' + server.address().port
  const browserProxy = { server: serverUrl, username: 'hrs', password, bypass: '<-loopback>' }

  async function probe(url) {
    if (url.protocol === 'http:') {
      return new Promise((resolve, reject) => {
        const req = http.request(serverUrl, {
          method: 'HEAD', path: url.href, agent: false, signal: AbortSignal.timeout(timeoutMs),
          headers: { host: url.host, 'proxy-authorization': localAuth }
        }, res => { res.resume(); resolve(res.statusCode) })
        req.on('error', reject)
        req.end()
      })
    }
    const api = await request.newContext({ proxy: browserProxy })
    try {
      return (await api.head(url.href, { timeout: timeoutMs, maxRedirects: 0 })).status()
    } finally {
      await api.dispose()
    }
  }

  return {
    browserProxy,
    async check(target) {
      const url = webUrl(target)
      if (probeState) throw new UserError('Pemeriksaan proxy masih berjalan.')
      probeState = { path: url.protocol === 'http:' ? url.href : url.hostname + ':' + (url.port || 443) }
      const start = performance.now()
      try {
        const status = await probe(url).catch(error => {
          probeState.reason ??= connectionProblem(error)
          return 0
        })
        if (status < 200 || status >= 400) {
          const reason = probeState.reason || 'Endpoint pemeriksaan menjawab HTTP ' + status + '.'
          throw new UserError('Pemeriksaan proxy gagal. ' + reason)
        }
        return Math.round(performance.now() - start)
      } finally {
        probeState = null
      }
    },
    close() {
      return new Promise(resolve => {
        server.close(resolve)
        for (const socket of sockets) socket.destroy()
      })
    }
  }
}

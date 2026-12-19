import { randomUUID } from 'node:crypto'
import { mkdir, lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export class UserError extends Error {}

export function webUrl(value) {
  let url
  try { url = new URL(value) } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new UserError('Gunakan URL HTTP/HTTPS tanpa kredensial.')
  }
  return url
}

export function settings(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UserError('Konfigurasi tidak valid.')
  const { headless = true, timeoutMs = 30000, proxy = '', proxyAuth = false } = raw
  if (typeof headless !== 'boolean' || typeof proxyAuth !== 'boolean' || typeof proxy !== 'string'
      || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000 || (!proxy && proxyAuth)) {
    throw new UserError('Periksa mode, proxy, dan timeout (1000–60000 ms).')
  }
  if (proxy && !/^https?:\/\/[^/?#@\s\\]+\/?$/i.test(proxy)) {
    throw new UserError('Proxy harus berupa http(s)://host:port tanpa path atau kredensial.')
  }
  return { headless, timeoutMs, proxy: proxy ? webUrl(proxy).origin : '', proxyAuth }
}

export class LocalStore {
  constructor(dir = process.env.IDEA_CLI_DIR || join(homedir(), '.config', 'idea-hrs')) {
    this.dir = dir
    this.file = join(dir, 'config.json')
  }

  async prepare() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const info = await lstat(this.dir)
    if (!info.isDirectory() || !isPrivate(info)) throw new UserError('Direktori CLI harus privat (0700) dan bukan symlink.')
  }

  async load() {
    await this.prepare()
    const info = await lstat(this.file).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!info) return settings()
    if (!info.isFile() || info.size > 4096 || !isPrivate(info)) throw new UserError('Periksa file config.json dan izin 0600.')
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8'))
      const allowed = settings()
      if (Object.keys(raw).some(key => !Object.hasOwn(allowed, key))) throw new Error()
      return settings(raw)
    } catch {
      throw new UserError('config.json tidak valid. Periksa konfigurasi sebelum memulai ulang.')
    }
  }

  async save(config) {
    const data = JSON.stringify(settings(config), null, 2) + '\n'
    await this.prepare()
    const temp = this.file + '.' + randomUUID()
    await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
    try { await rename(temp, this.file) } finally { await unlink(temp).catch(() => {}) }
  }

  async screenshot(buffer) {
    await this.prepare()
    const path = join(this.dir, 'shot-' + randomUUID() + '.png')
    await writeFile(path, buffer, { flag: 'wx', mode: 0o600 })
    return path
  }
}

function isPrivate(info) {
  return process.platform === 'win32' || (info.uid === process.getuid() && !(info.mode & 0o077))
}

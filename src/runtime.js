import { BrowserSession } from './browser/session.js'
import { startGateway } from './proxy.js'
import { UserError } from './config.js'

// One browser and one fixed upstream per session. No background proxy traffic.
export class Runtime {
  constructor(config, ui, signal) {
    this.config = config
    this.ui = ui
    this.signal = signal
    this.browser = new BrowserSession()
  }

  async checkProxy() {
    const config = this.config
    if (!config.proxy) throw new UserError('Belum ada proxy. Gunakan menu 7.')
    if (!this.gateway) {
      let credentials
      if (config.proxyAuth) {
        const username = await this.ui.secret('Pengguna proxy')
        const password = await this.ui.secret('Sandi proxy')
        if (!username || !password || username.includes(':')) throw new UserError('Kredensial proxy tidak valid.')
        credentials = { username, password }
      }
      this.gateway = await startGateway(config, credentials)
    }
    try {
      const ms = await this.ui.progress('Memeriksa proxy', () =>
        this.gateway.check(process.env.IDEA_HEALTH_URL || 'https://example.com/'))
      this.checkedAt = Date.now()
      this.health = 'sehat · ' + ms + ' ms'
      this.ui.log('Proxy ' + this.health)
    } catch (error) {
      await this.close()
      this.health = 'gagal'
      throw error
    }
  }

  async ready() {
    if (this.config.proxy && (!this.gateway || Date.now() - this.checkedAt >= 90000)) await this.checkProxy()
    this.signal.throwIfAborted()
    if (!this.browser.active) {
      await this.ui.progress('Menjalankan Chromium', () =>
        this.browser.start(this.config, this.gateway?.browserProxy))
    }
    this.signal.throwIfAborted()
    return this.browser
  }

  pauseIdle() { clearTimeout(this.timer) }

  resumeIdle() {
    this.pauseIdle()
    if (!this.browser.active && !this.gateway) return
    this.timer = setTimeout(() => {
      this.close().then(() => this.ui.log('Sesi ditutup setelah 10 menit tanpa aksi.'),
        () => this.ui.log('Gagal menutup sesi.', true))
    }, 600000)
    this.timer.unref()
  }

  async close() {
    this.pauseIdle()
    const gateway = this.gateway
    this.gateway = null
    this.checkedAt = 0
    this.health = ''
    await Promise.all([this.browser.close(), gateway?.close()])
  }
}

import { chromium } from 'playwright'
import { UserError, webUrl } from '../config.js'
import { OTP_RE, sel, trialVisible } from './idea.js'

const denied = /access denied|could not verify (?:that )?you are human|verification failed|akses ditolak/i
const limited = /too many requests|terlalu banyak permintaan/i
const challenge = /verify (?:that )?you are human|are you human|\bcaptcha\b|verifikasi bahwa anda manusia/i

export class SiteRestriction extends UserError {
  constructor(kind, detail) {
    super(detail + ' Otomasi dihentikan.')
    this.kind = kind
  }
}

export class BrowserSession {
  get active() { return !!this.page && !this.page.isClosed() }
  get origin() {
    if (!this.active) return ''
    try { return webUrl(this.page.url()).origin } catch { return '' }
  }

  async start({ headless, timeoutMs }, proxy) {
    if (this.active) return
    await this.close()
    this.headless = headless
    try {
      this.browser = await chromium.launch({
        headless, proxy, timeout: 30000, channel: process.env.IDEA_CLI_CHANNEL || 'chromium',
        handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
        args: ['--disable-extensions', '--disable-background-networking', '--mute-audio', '--disable-dev-shm-usage']
      })
      const context = await this.browser.newContext({
        viewport: { width: 1280, height: 720 }, acceptDownloads: false, serviceWorkers: 'block'
      })
      context.setDefaultTimeout(timeoutMs)
      await context.route('**/*', route => route.request().resourceType() === 'media'
        ? route.abort() : route.continue())
      const page = this.page = await context.newPage()
      context.on('page', popup => { if (popup !== page) popup.close().catch(() => {}) })
      page.on('response', response => {
        const req = response.request()
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
          const status = response.status()
          this.blocked = null
          if (status === 429) {
            this.blocked = new SiteRestriction('rate-limit', 'HTTP 429. Batas permintaan tercapai. Ikuti waktu tunggu dari situs.')
          } else if (status === 403 || status === 451) {
            this.blocked = new SiteRestriction('denied', 'HTTP ' + status + '. Situs membatasi akses.')
          }
        }
      })
    } catch {
      await this.close()
      throw new UserError('Chromium gagal dibuka. Periksa instalasi Playwright dan DISPLAY untuk mode headed.')
    }
  }

  async close() {
    const browser = this.browser
    this.browser = this.page = null
    this.blocked = null
    await browser?.close()
  }

  async navigate(target) {
    const url = webUrl(target)
    const response = await this.page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await this.guard()
    if (!response?.ok()) throw new UserError('Navigasi gagal, HTTP ' + (response?.status() || 'tidak tersedia') + '.')
    return response.status()
  }

  async guard(expectedOrigin) {
    if (!this.origin) throw new UserError('Buka halaman HTTP/HTTPS terlebih dahulu.')
    if (expectedOrigin && expectedOrigin !== this.origin) throw new UserError('Alamat situs berubah. Periksa tujuan terlebih dahulu.')
    if (this.blocked) throw this.blocked
    const visible = pattern => this.page.getByText(pattern).filter({ visible: true }).first().isVisible()
    if (await visible(limited)) {
      this.blocked = new SiteRestriction('rate-limit', 'Situs melaporkan terlalu banyak permintaan.')
    } else if (await visible(denied)) {
      this.blocked = new SiteRestriction('denied', 'Situs menolak akses atau verifikasi.')
    }
    if (this.blocked) throw this.blocked
    // A visible widget alone does not tell us whether the server rejected the form.
    if (await visible(challenge) ||
        await this.page.locator('iframe[src*="challenges.cloudflare.com"]:visible, iframe[title*="captcha" i]:visible').count()) {
      throw new SiteRestriction('verification', 'Tanda verifikasi manusia terlihat di halaman.')
    }
  }

  async click(selector) {
    await this.guard()
    await this.page.locator(selector).click()
    await this.guard()
  }

  async fill(selector, value, origin) {
    await this.guard(origin)
    await this.page.locator(selector).fill(value)
  }

  async login({ username, password, userField, passwordField, submit, origin }) {
    await this.guard(origin)
    if (!username || !password) throw new UserError('Nama pengguna dan sandi wajib diisi.')
    const page = this.page
    const idea = ['https://idea.ai', 'https://www.idea.ai'].includes(origin)
    if (idea && !userField && !passwordField) {
      if (!await page.locator(sel.email).first().isVisible()) await page.locator(sel.openAuth).first().click()
      await page.locator(sel.email).first().waitFor()
      const toggle = page.locator(sel.modeLogin).first()
      if (await toggle.isVisible()) await toggle.click()
      await page.locator(sel.submitLogin).first().waitFor()
    }
    await this.fill(userField || sel.email, username, origin)
    await this.fill(passwordField || sel.password, password, origin)
    await this.guard(origin)
    await this.click(submit || (idea ? sel.submitLogin : 'button[type=submit], input[type=submit]'))
    return page.locator(sel.otp).first().isVisible()
  }

  async otp({ code, field, submit, origin }) {
    if (!OTP_RE.test(code)) throw new UserError('OTP harus terdiri dari 4–8 digit.')
    await this.fill(field || sel.otp, code, origin)
    if (submit) {
      await this.guard(origin)
      await this.click(submit)
    }
  }

  async trial() {
    await this.guard()
    return trialVisible(this.page)
  }

  async screenshot() {
    if (!this.active) throw new UserError('Belum ada halaman.')
    return this.page.screenshot({
      type: 'png', mask: [this.page.locator('input, textarea, [contenteditable=true]')]
    })
  }
}

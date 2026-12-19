import { setTimeout as delay } from 'node:timers/promises'
import { UserError } from '../config.js'
import { OTP_RE, sel } from './idea.js'

const home = 'https://www.idea.ai/'
const official = new Set(['https://www.idea.ai', 'https://idea.ai'])
const errorText = /already (?:registered|exists|in use)|incorrect|invalid|too short|at least \d+|could not|please enter|try again|something went wrong/i
const emailLink = /(?:click|follow|open).{0,30}(?:link|email)|(?:verification|confirmation|activation) link|link.{0,30}(?:sent|email)/i
const success = /(?:email|account) (?:has been |is )?(?:verified|created|confirmed)|registration (?:successful|complete)|successfully (?:registered|verified)/i

export class IdeaAuth {
  constructor(browser, login) {
    this.browser = browser
    this.login = login
  }

  async guard() {
    if (!official.has(this.origin)) throw new UserError('Login dan daftar hanya diizinkan di situs resmi Idea.ai.')
    await this.browser.guard(this.origin)
  }

  async open() {
    const page = this.browser.page
    this.dialog = page.locator('[role=dialog]:visible').filter({ has: page.locator('input[type=password]') })
    await this.browser.navigate(home)
    this.origin = this.browser.origin
    await this.guard()
    if (!await this.dialog.isVisible()) {
      const opener = page.locator(sel.openAuth).first()
      await opener.waitFor()
      await this.guard()
      await opener.click()
    }
    await this.dialog.waitFor()
    await this.guard()
    this.submit = page.locator(this.login ? sel.submitLogin : sel.submitRegister).filter({ visible: true })
    const toggle = page.locator(this.login ? sel.modeLogin : sel.modeRegister).filter({ visible: true })
    await this.submit.or(toggle).first().waitFor()
    if (!await this.submit.isVisible()) {
      await this.guard()
      await toggle.click()
    }
    await this.submit.waitFor()
    await this.guard()
    if (!await this.dialog.locator('input[type=email]').isVisible() ||
        !await this.dialog.locator('input[type=password]').isVisible()) {
      throw new UserError('Periksa kolom email dan sandi di browser.')
    }
  }

  canInspectManually() {
    // An initial challenge may appear before navigate() returns. Pin the
    // original official origin before handing control to the user.
    this.origin ??= this.browser.origin
    return official.has(this.origin) && this.browser.origin === this.origin
  }

  async fill({ email, password }) {
    await this.guard()
    await this.dialog.locator('input[type=email]').fill(email)
    await this.guard()
    await this.dialog.locator('input[type=password]').fill(password)
    await this.guard()
    if (this.login) return false
    this.policy = this.dialog.locator('label').filter({ hasText: /Privacy Policy/i })
    return await this.needsConsent()
  }

  async needsConsent() {
    const box = this.dialog.locator('input[type=checkbox]')
    return await this.policy.isVisible() && await box.count() === 1 && !await box.isChecked()
  }

  async send(consent) {
    await this.guard()
    if (!this.login && await this.needsConsent()) {
      if (!consent) throw new UserError('Pendaftaran dibatalkan sebelum persetujuan.')
      await this.policy.click()
      await this.browser.page.locator('[role=dialog] input[type=checkbox]:checked').waitFor({ state: 'attached' })
    }
    await this.guard()
    if (!await this.submit.isVisible()) throw new UserError('Form berubah. Tidak ada pengiriman.')
    await this.submit.click()
  }

  otpFields() {
    return this.browser.page.locator(
      'input[autocomplete=one-time-code], input[name*=otp i], input[name=code i], ' +
      '[role=dialog] input[name*=code i], [role=dialog] input[inputmode=numeric]'
    ).filter({ visible: true })
  }

  async sendOtp(code) {
    if (!OTP_RE.test(code)) throw new UserError('OTP harus terdiri dari 4–8 digit.')
    await this.guard()
    const fields = this.otpFields()
    const count = await fields.count()
    if (count === 1) {
      await fields.fill(code)
    } else if (count === code.length) {
      for (const [i, digit] of [...code].entries()) {
        await this.guard()
        await fields.nth(i).fill(digit)
      }
    } else {
      throw new UserError('Kolom OTP berubah. Periksa halaman di browser.')
    }
    await this.guard()
    // Some sites submit on the last digit. Never re-click Register or Resend.
    const confirm = this.browser.page.locator('[role=dialog], form').filter({ has: fields })
      .getByRole('button', { name: /^(?:verify|confirm|submit|continue|verifikasi|konfirmasi)(?: (?:email|code|otp))?$/i })
    if (await confirm.count() === 1 && await confirm.isVisible() && await confirm.isEnabled()) await confirm.click()
  }

  async outcome({ afterOtp = false, timeout = 45000 } = {}) {
    const deadline = Date.now() + timeout
    const page = this.browser.page
    do {
      await this.guard()
      const message = page.locator('[role=alert]:visible, [role=dialog]:visible, [role=status]:visible')
      const text = (await message.allInnerTexts()).join(' ')
      if (errorText.test(text) || await this.dialog.locator('input:invalid:visible').count()) return 'rejected'
      if (!afterOtp && await this.otpFields().count()) return 'otp'
      if (emailLink.test(text)) return 'link'
      if (!this.login && success.test(text)) return 'success'
      if (this.login && /(?:login|sign.in) successful|successfully (?:logged|signed) in/i.test(text)) return 'signed-in'
      if (await page.getByRole('button', { name: /^(log out|sign out)$/i }).isVisible()) return 'signed-in'
      if (Date.now() >= deadline) return 'unknown'
      await delay(400)
    } while (true)
  }
}

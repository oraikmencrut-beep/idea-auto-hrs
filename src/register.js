import { IdeaAuth } from './browser/registration.js'
import { SiteRestriction } from './browser/session.js'
import { OTP_RE } from './browser/idea.js'
import { UserError } from './config.js'

export function parseAccount(value) {
  const delimiter = value.indexOf('|')
  const email = value.slice(0, delimiter).trim()
  const password = value.slice(delimiter + 1)
  if (delimiter < 1 || !/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(email) || !password || /[\r\n]/.test(value)) {
    throw new UserError('Gunakan format email|password. Masukkan satu akun saja.')
  }
  return { email, password }
}

async function readAccount(ui) {
  for (;;) {
    const value = await ui.secret('Email|password')
    if (!value) return
    try { return parseAccount(value) } catch (error) { ui.log(error.message, true) }
  }
}

async function readOtp(ui) {
  for (;;) {
    const code = (await ui.secret('OTP dari Idea.ai')).trim()
    if (!code || OTP_RE.test(code)) return code
    ui.log('Gunakan 4–8 digit atau Enter untuk batal.', true)
  }
}

async function submitAccount(form, ui) {
  const action = form.login ? 'login' : 'pendaftaran'
  const button = form.login ? 'Log in' : 'Register for free'
  await ui.progress('Membuka ' + action + ' Idea.ai', () => form.open())
  ui.print('Tujuan ' + form.origin + ' · ' + button)
  ui.print('Masukkan satu akun milik Anda. Enter akan mengirim ' + action + '. Kosongkan untuk batal.')
  const account = await readAccount(ui)
  if (!account) {
    ui.log(form.login ? 'Login dibatalkan.' : 'Pendaftaran dibatalkan.')
    return false
  }
  const needsConsent = await ui.progress('Mengisi formulir', () => form.fill(account))
  let consent = false
  if (needsConsent) {
    consent = (await ui.ask('Setuju dengan Privacy Policy yang ditampilkan Idea.ai? [y/T]')).trim().toLowerCase() === 'y'
    if (!consent) {
      await form.browser.close()
      ui.log('Sesi ditutup tanpa mendaftar.')
      return false
    }
  }
  await ui.progress('Mengklik ' + button, () => form.send(consent))
  ui.log((form.login ? 'Log in' : 'Register') + ' diklik. Menunggu respons Idea.ai.')
  return true
}

async function manualCheck(form, ui, error, stage, afterOtp = false) {
  if (!(error instanceof SiteRestriction)) throw error
  ui.log(stage + ' ' + error.message, true)
  if (error.kind !== 'verification' || !form.canInspectManually()) return
  if (form.browser.headless) {
    ui.print('Verifikasi memerlukan browser yang terlihat. Periksa status akun di situs resmi.')
    return
  }
  ui.print('Selesaikan verifikasi di Chrome. Lanjutkan secara manual hingga tampil OTP atau hasilnya.')
  ui.print('Jangan kirim ulang formulir. CLI hanya akan memeriksa halaman yang sama.')
  if ((await ui.ask('Enter untuk memeriksa hasil, ketik q untuk berhenti')).trim()) return
  return ui.progress('Memeriksa halaman', () => form.outcome({ afterOtp }))
}

export const registerIdea = (browser, ui) => authenticate(new IdeaAuth(browser, false), ui)
export const loginIdea = (browser, ui) => authenticate(new IdeaAuth(browser, true), ui)

async function authenticate(form, ui) {
  let clicked = false
  let result
  try {
    clicked = await submitAccount(form, ui)
    if (!clicked) return
    result = await ui.progress(form.login ? 'Memeriksa hasil login' : 'Memeriksa hasil pendaftaran', () => form.outcome())
  } catch (error) {
    const button = form.login ? 'Log in' : 'Register'
    result = await manualCheck(form, ui, error, (clicked ? 'Sesudah' : 'Sebelum') + ' klik ' + button + '.')
  }
  if (result === 'otp') {
    ui.print('Idea.ai meminta OTP. Cek email Anda. Enter tanpa kode untuk batal.')
    const code = await readOtp(ui)
    if (!code) return ui.log('OTP tidak dikirim.')
    try {
      await ui.progress('Mengisi OTP', () => form.sendOtp(code))
      result = await ui.progress('Menunggu verifikasi', () => form.outcome({ afterOtp: true }))
    } catch (error) {
      result = await manualCheck(form, ui, error, 'Tahap OTP.', true)
    }
  }
  if (!result) return
  const messages = {
    link: 'Idea.ai meminta verifikasi melalui tautan email. Buka tautan dari situs di kotak masuk Anda.',
    success: 'Idea.ai menampilkan konfirmasi pendaftaran atau verifikasi.',
    'signed-in': 'Sesi masuk terdeteksi di Idea.ai.',
    rejected: 'Form atau kode ditolak. Periksa pesan di halaman. Tidak ada pengiriman ulang.',
    unknown: 'Hasil belum terkonfirmasi. Periksa halaman atau email sebelum mencoba lagi.'
  }
  ui.log(messages[result], result === 'rejected' || result === 'unknown')
}

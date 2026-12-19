import { IdeaRegistration } from './browser/registration.js'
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

export async function registerIdea(browser, ui) {
  const form = new IdeaRegistration(browser)
  await ui.progress('Membuka pendaftaran Idea.ai', () => form.open())
  ui.print('Tujuan ' + form.origin + ' · Register for free')
  ui.print('Masukkan satu akun milik Anda. Enter akan mengirim pendaftaran. Kosongkan untuk batal.')
  const account = await readAccount(ui)
  if (!account) return ui.log('Pendaftaran dibatalkan.')
  const needsConsent = await ui.progress('Mengisi formulir', () => form.fill(account))
  let consent = false
  if (needsConsent) {
    consent = (await ui.ask('Setuju dengan Privacy Policy yang ditampilkan Idea.ai? [y/T]')).trim().toLowerCase() === 'y'
    if (!consent) {
      await browser.close()
      return ui.log('Sesi ditutup tanpa mendaftar.')
    }
  }
  await ui.progress('Mengklik Register for free', () => form.register(consent))
  ui.log('Register diklik. Menunggu respons Idea.ai.')
  let result = await ui.progress('Memeriksa hasil pendaftaran', () => form.outcome())
  if (result === 'otp') {
    ui.print('Idea.ai meminta OTP. Cek email Anda. Enter tanpa kode untuk batal.')
    const code = await readOtp(ui)
    if (!code) return ui.log('OTP tidak dikirim.')
    await ui.progress('Mengisi OTP', () => form.sendOtp(code))
    result = await ui.progress('Menunggu verifikasi', () => form.outcome({ afterOtp: true }))
  }
  const messages = {
    link: 'Idea.ai meminta verifikasi melalui tautan email. Buka tautan dari situs di kotak masuk Anda.',
    success: 'Idea.ai menampilkan konfirmasi pendaftaran atau verifikasi.',
    'signed-in': 'Sesi masuk terdeteksi di Idea.ai.',
    rejected: 'Form atau kode ditolak. Periksa pesan di halaman. Tidak ada pengiriman ulang.',
    unknown: 'Hasil belum terkonfirmasi. Periksa halaman atau email sebelum mencoba lagi.'
  }
  ui.log(messages[result], result === 'rejected' || result === 'unknown')
}

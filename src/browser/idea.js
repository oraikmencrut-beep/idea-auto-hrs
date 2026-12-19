// Alur auth idea.ai diperiksa langsung ke situs (2026-12-10): login bukan halaman
// terpisah, melainkan modal div[role=dialog] di beranda yang dibuka tombol "Log in".
// Modal selalu terbuka dalam mode Daftar; mode Masuk dipilih lewat span di paragraf
// "Already have an account? Log in". Pesan kesalahan situs muncul di paragraf yang sama.
// Semua selector bisa ditimpa dari .env tanpa menyentuh kode ini.
const dialog = '[role=dialog]'
export const sel = {
  dialog,
  openAuth: process.env.IDEA_SEL_OPEN_AUTH || 'header button:has-text("Log in"):visible, button:has-text("Log in"):visible',
  modeLogin: process.env.IDEA_SEL_MODE_LOGIN || dialog + ' p span:has-text("Log in"), ' + dialog + ' p button:has-text("Log in")',
  modeRegister: process.env.IDEA_SEL_MODE_REGISTER || dialog + ' p span:has-text("Register"), ' + dialog + ' p button:has-text("Register")',
  submitLogin: process.env.IDEA_SEL_SUBMIT_LOGIN || dialog + ' button[type=submit]:has-text("Log in")',
  submitRegister: process.env.IDEA_SEL_SUBMIT_REGISTER || dialog + ' button[type=submit]:has-text("Register")',
  notice: process.env.IDEA_SEL_NOTICE || dialog + ' p',
  email: process.env.IDEA_SEL_EMAIL || dialog + ' input[name=email], input[type=email], input[autocomplete=email]',
  password: process.env.IDEA_SEL_PASSWORD || dialog + ' input[name=password], input[type=password]',
  agree: process.env.IDEA_SEL_AGREE || dialog + ' input[type=checkbox]',
  agreeRegister: process.env.IDEA_SEL_AGREE_REGISTER || dialog + ' label:has-text("Privacy Policy")',
  agreeRemember: process.env.IDEA_SEL_AGREE_REMEMBER || dialog + ' label:has-text("Remember me")',
  otp: process.env.IDEA_SEL_OTP || 'input[autocomplete=one-time-code], input[name*=otp i], input[name*=code i], input[inputmode=numeric]',
  submit: process.env.IDEA_SEL_SUBMIT || dialog + ' button[type=submit]:has-text("Register"), ' + dialog + ' button[type=submit]:has-text("Log in"), ' + dialog + ' button[type=submit]'
}

export const OTP_RE = /^\d{4,8}$/

export async function trialVisible(page) {
  const offer = page.getByText(/start (?:your |a )?free trial|try for free/i).first()
  return await offer.waitFor({ timeout: 8000 }).then(() => true, () => false)
}

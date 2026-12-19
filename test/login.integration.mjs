import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BrowserSession } from '../src/browser/session.js'
import { loginIdea } from '../src/register.js'
import { settings } from '../src/config.js'

const account = 'test@example.test| pw|test '

const home = '<header><button onclick="document.querySelector(\'dialog\').showModal()">Log in</button></header>' +
  '<dialog role="dialog"><form id="auth" method="POST" action="/register">' +
  '<input type="email" name="email" required><input name="password" type="password" required>' +
  '<button type="submit">Register for free</button>' +
  '<p>Already have an account? <span id="to-login">Log in</span></p>' +
  '</form></dialog>' +
  '<script>document.getElementById("to-login").addEventListener("click", () => {' +
  'const form = document.getElementById("auth"); form.action = "/login";' +
  'form.querySelector("button").textContent = "Log in";' +
  'form.querySelector("p").innerHTML = "Belum punya akun? <span>Register</span>";' +
  '})</script>'

const otpPage = '<div role="dialog"><form method="POST" action="/check">' +
  '<input autocomplete="one-time-code" name="otp" required><button type="submit">Verify</button></form></div>'

const signedIn = '<button>Log out</button>'

async function fixture(t, { afterLogin = otpPage, afterOtp = signedIn } = {}) {
  const browser = new BrowserSession()
  t.after(() => browser.close())
  await browser.start(settings({ timeoutMs: 3000 }))
  const posted = []
  // Fulfill all requests in memory. Dummy data must never reach an external service.
  await browser.page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'POST') posted.push([url.pathname, Object.fromEntries(new URLSearchParams(req.postData()))])
    const body = url.pathname === '/login' ? afterLogin : url.pathname === '/check' ? afterOtp : home
    await route.fulfill({ contentType: 'text/html', status: 200, body })
  })
  const log = []
  const prompts = []
  const ui = {
    progress: async (_, action) => action(),
    print: text => log.push(text),
    log: text => log.push(text),
    ask: async () => assert.fail('Login tidak meminta persetujuan Privacy Policy'),
    secret: async label => {
      prompts.push(label)
      if (label === 'Email|password') return account
      assert.match(label, /OTP/)
      return '001234'
    }
  }
  return { browser, posted, prompts, ui, log }
}

test('modal register beralih lewat p span Log in, satu POST login, OTP manual lalu tombol Log out', async t => {
  const { browser, posted, prompts, ui, log } = await fixture(t)
  await loginIdea(browser, ui)
  assert.deepEqual(posted, [
    ['/login', { email: 'test@example.test', password: ' pw|test ' }],
    ['/check', { otp: '001234' }]
  ])
  assert.deepEqual(prompts, ['Email|password', 'OTP dari Idea.ai'])
  assert.match(log.join(' '), /Tujuan https:\/\/www\.idea\.ai · Log in/)
  assert.match(log.join(' '), /Sesi masuk terdeteksi di Idea\.ai\./)
  assert.doesNotMatch(log.join(' '), /test@example|pw\|test|001234/)
})

test('login ditolak berhenti tanpa kirim ulang dan tanpa meminta OTP', async t => {
  const { browser, posted, prompts, ui, log } = await fixture(t, {
    afterLogin: '<div role="dialog"><p role="alert">Incorrect email or password</p></div>'
  })
  await loginIdea(browser, ui)
  assert.deepEqual(posted, [['/login', { email: 'test@example.test', password: ' pw|test ' }]])
  assert.deepEqual(prompts, ['Email|password'])
  assert.match(log.join(' '), /ditolak/)
  assert.doesNotMatch(log.join(' '), /test@example|pw\|test/)
})

test('sesi aktif tanpa OTP tidak meminta kode', async t => {
  const { browser, posted, prompts, ui, log } = await fixture(t, { afterLogin: signedIn })
  await loginIdea(browser, ui)
  assert.deepEqual(prompts, ['Email|password'])
  assert.deepEqual(posted.map(([path]) => path), ['/login'])
  assert.match(log.join(' '), /Sesi masuk terdeteksi/)
})

test('perubahan origin ketika mengetik membatalkan pengisian login', async t => {
  const { browser, posted, ui } = await fixture(t)
  ui.secret = async () => {
    await browser.page.goto('https://other.example/')
    return account
  }
  await assert.rejects(loginIdea(browser, ui), /Alamat situs berubah/)
  assert.equal(posted.length, 0)
  assert.equal(await browser.page.locator('input[type=password]').inputValue(), '')
})

test('format salah diminta ulang lalu input kosong membatalkan login tanpa POST', async t => {
  const { browser, posted, prompts, ui, log } = await fixture(t)
  ui.secret = async label => {
    prompts.push(label)
    if (prompts.length === 1) return 'bukan-format-akun'
    assert.equal(label, 'Email|password')
    return ''
  }
  await loginIdea(browser, ui)
  assert.equal(posted.length, 0)
  assert.deepEqual(prompts, ['Email|password', 'Email|password'])
  assert.match(log.join(' '), /Gunakan format email\|password/)
  assert.match(log.join(' '), /Login dibatalkan\./)
  assert.doesNotMatch(log.join(' '), /bukan-format-akun/)
})

test('OTP kosong membatalkan login setelah satu POST tanpa mengirim Verify', async t => {
  const { browser, posted, prompts, ui, log } = await fixture(t)
  ui.secret = async label => {
    prompts.push(label)
    if (label === 'Email|password') return account
    assert.match(label, /OTP/)
    return ''
  }
  await loginIdea(browser, ui)
  assert.deepEqual(posted, [['/login', { email: 'test@example.test', password: ' pw|test ' }]])
  assert.deepEqual(prompts, ['Email|password', 'OTP dari Idea.ai'])
  assert.match(log.join(' '), /OTP tidak dikirim\./)
  assert.doesNotMatch(log.join(' '), /test@example|pw\|test/)
})

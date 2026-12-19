import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BrowserSession } from '../src/browser/session.js'
import { registerIdea } from '../src/register.js'
import { settings } from '../src/config.js'

const modal = '<input type="email" name="email" required><input name="password" type="password" required>' +
  '<button type="submit">Register for free</button>'

async function fixture(t, { next, consent = false, redirect = false, status = 200 }) {
  const browser = new BrowserSession()
  t.after(() => browser.close())
  await browser.start(settings({ timeoutMs: 3000 }))
  const posted = []
  // Represent the final page after a redirect without a live DNS lookup.
  if (redirect) browser.navigate = () => browser.page.goto('https://fake.example/')
  const html = '<header><button onclick="document.querySelector(\'dialog\').showModal()">Log in</button></header>' +
    '<dialog role="dialog"><form method="POST" action="/register">' + modal +
    (consent ? '<label><input name="accept" type="checkbox">Privacy Policy</label>' : '') +
    '</form></dialog>'
  // Fulfill all requests in memory. Dummy data must never reach an external service.
  await browser.page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'POST') posted.push([url.pathname, Object.fromEntries(new URLSearchParams(req.postData()))])
    const body = url.pathname === '/register' ? next : url.pathname === '/check'
      ? '<div role="status">Email verified</div>' : html
    await route.fulfill({ contentType: 'text/html', status: url.pathname === '/register' ? status : 200, body })
  })
  const log = []
  const ui = {
    progress: async (_, action) => action(),
    print: text => log.push(text),
    log: text => log.push(text),
    ask: async () => 'y',
    secret: async label => {
      if (label === 'Email|password') return 'test@example.test| pw|test '
      assert.match(label, /OTP/)
      return '001234'
    }
  }
  return { browser, posted, ui, log }
}

test('Register diklik sekali, OTP terlambat diminta di terminal dan diverifikasi', async t => {
  const next = '<div role="dialog"><form action="/check" method="POST" hidden>' +
    '<input autocomplete="one-time-code" name="otp"><button>Verify</button></form></div>' +
    '<script>setTimeout(()=>document.querySelector("form").hidden=false, 450)</script>'
  const { browser, posted, ui, log } = await fixture(t, { next })
  await registerIdea(browser, ui)
  assert.deepEqual(posted, [
    ['/register', { email: 'test@example.test', password: ' pw|test ' }],
    ['/check', { otp: '001234' }]
  ])
  assert.match(log.join(' '), /menampilkan konfirmasi/)
  assert.doesNotMatch(log.join(' '), /test@example|pw\|test|001234/)
})

test('tautan email tidak memicu permintaan OTP, persetujuan diminta sebelum klik', async t => {
  const { browser, posted, ui, log } = await fixture(t, {
    consent: true, next: '<div role="dialog">Open the verification link in your email.</div>'
  })
  ui.secret = async label => { assert.equal(label, 'Email|password'); return 'test@example.test|abc' }
  let consent = false
  ui.ask = async () => { consent = true; return 'y' }
  await registerIdea(browser, ui)
  assert.equal(consent, true)
  assert.equal(posted[0][1].accept, 'on')
  assert.match(log.join(' '), /tautan email/)
})

test('tidak mendaftar jika persetujuan ditolak', async t => {
  const { browser, posted, ui } = await fixture(t, { consent: true })
  ui.ask = async () => ''
  await registerIdea(browser, ui)
  assert.equal(posted.length, 0)
  assert.equal(browser.active, false)
})

test('redirect ke domain lain dihentikan sebelum meminta data akun', async t => {
  const { browser, posted, ui } = await fixture(t, { redirect: true })
  ui.secret = async () => assert.fail('Dilarang meminta sandi')
  await assert.rejects(registerIdea(browser, ui), /situs resmi/)
  assert.equal(posted.length, 0)
})

test('penolakan tidak memicu kirim ulang atau OTP', async t => {
  const { browser, posted, ui, log } = await fixture(t, { next: '<div role="alert">Email already registered</div>' })
  await registerIdea(browser, ui)
  assert.equal(posted.length, 1)
  assert.match(log.join(' '), /ditolak/)
})

test('sesudah verifikasi manual, baca OTP di tab yang sama tanpa mengirim Register dua kali', async t => {
  const { browser, posted, ui, log } = await fixture(t, { next: '<p>Verify you are human</p>' })
  // Exercise the headed UI branch without requiring a display in CI.
  browser.headless = false
  const tab = browser.page
  let prompts = 0
  ui.ask = async label => {
    assert.match(label, /memeriksa hasil/)
    assert.equal(posted.length, 1)
    prompts++
    // Simulate the next view of the in-memory test site after user action.
    await tab.setContent('<form method="POST" action="/check"><input name="otp"><button>Verify</button></form>')
    return ''
  }
  await registerIdea(browser, ui)
  assert.equal(prompts, 1)
  assert.equal(browser.page, tab)
  assert.deepEqual(posted.map(([path]) => path), ['/register', '/check'])
  assert.match(log.join(' '), /Sesudah klik Register/)
  assert.match(log.join(' '), /menampilkan konfirmasi/)
})

test('Enter tidak meloloskan pemeriksaan yang masih terlihat', async t => {
  const { browser, posted, ui } = await fixture(t, { next: '<p>Verify you are human</p><input name="otp">' })
  browser.headless = false
  ui.ask = async () => ''
  ui.secret = async label => { assert.equal(label, 'Email|password'); return 'test@example.test|abc' }
  await assert.rejects(registerIdea(browser, ui), /verifikasi manusia/)
  assert.equal(posted.length, 1)
})

test('verifikasi sebelum klik Register memberi status akurat dan boleh dibatalkan', async t => {
  const { browser, posted, ui, log } = await fixture(t, {})
  browser.headless = false
  ui.secret = async () => {
    await browser.page.setContent('<p>Verify you are human</p>')
    return 'test@example.test|abc'
  }
  ui.ask = async () => 'q'
  await registerIdea(browser, ui)
  assert.equal(posted.length, 0)
  assert.match(log.join(' '), /Sebelum klik Register/)
})

test('HTTP 403 tetap berhenti meski halaman menyebut verifikasi', async t => {
  const { browser, posted, ui, log } = await fixture(t, { next: '<p>Verify you are human</p>', status: 403 })
  browser.headless = false
  ui.ask = async () => assert.fail('Tidak boleh melanjutkan saat akses ditolak')
  await registerIdea(browser, ui)
  assert.equal(posted.length, 1)
  assert.match(log.join(' '), /HTTP 403/)
})

test('mode headless berhenti saat memerlukan verifikasi visual', async t => {
  const { browser, posted, ui, log } = await fixture(t, { next: '<p>Verify you are human</p>' })
  ui.ask = async () => assert.fail('Headless tidak memiliki jendela untuk verifikasi')
  await registerIdea(browser, ui)
  assert.equal(posted.length, 1)
  assert.match(log.join(' '), /browser yang terlihat/)
})

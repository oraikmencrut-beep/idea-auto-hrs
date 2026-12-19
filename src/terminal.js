import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

export function terminal(input, output, stop, signal) {
  const tty = !!input.isTTY
  const color = output.isTTY && process.env.NO_COLOR === undefined
  let hidden = false
  const relay = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) output.write(chunk)
      done()
    }
  })
  const rl = createInterface({ input, output: relay, terminal: tty, historySize: 0 })
  rl.on('SIGINT', stop)
  if (tty) rl.on('close', stop)
  const lines = tty ? null : rl[Symbol.asyncIterator]()
  if (lines) signal.addEventListener('abort', () => rl.close(), { once: true })
  const paint = (code, text) => color ? '\x1b[' + code + 'm' + text + '\x1b[0m' : text
  const print = text => output.write(text + '\n')

  async function ask(label, secret = false) {
    signal.throwIfAborted()
    const prompt = paint(36, label + ' › ')
    if (lines) {
      output.write(prompt)
      const next = await lines.next()
      if (next.done) {
        stop()
        signal.throwIfAborted()
      }
      return next.value
    }
    if (secret) output.write(prompt)
    hidden = secret
    try {
      return await rl.question(secret ? '' : prompt, { signal })
    } finally {
      hidden = false
      if (secret) print('')
    }
  }

  async function progress(label, action) {
    let frame = 0
    const draw = () => output.write('\r' + paint(33, '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame++ % 10] + ' ' + label))
    if (output.isTTY) draw()
    else print('… ' + label)
    const timer = output.isTTY && setInterval(draw, 100)
    try { return await action() } finally {
      if (timer) { clearInterval(timer); output.write('\r\x1b[2K') }
    }
  }

  return {
    ask, print, paint, progress,
    secret: label => ask(label + ' (tersembunyi)', true),
    log(message, failed = false) {
      print(paint(failed ? 31 : 32, new Date().toISOString() + (failed ? ' ✗ ' : ' ✓ ') + message))
    },
    close() { rl.close() }
  }
}

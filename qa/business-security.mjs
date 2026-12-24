/** 真 Chromium + React；回环页面持久化不可导出的本应用合成密钥。全程没有生产账号、文件、凭据或外网。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const { build } = createRequire(new URL('../package.json', import.meta.url))('esbuild')
const root = fileURLToPath(new URL('../', import.meta.url)),
  temp = mkdtempSync(join(tmpdir(), 'sm-real-foundation-'))
const out = process.argv[2]
let browser, server
try {
  const entry = `
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {openLocalFileVault} from './src/security/browser-vault.ts'
import {app,logger} from './src/app/diagnostics.ts'
import {AppErrorBoundary} from './src/app/ErrorBoundary.tsx'
const probe=window.probe={open:openLocalFileVault,app,logger}
let throwOnRender=false
function Gate(){const [v,bump]=useState(0);if(throwOnRender)throw Error('test-only-private-text');return <button onClick={()=>{throwOnRender=true;bump(v+1)}}>Trigger controlled render error</button>}
createRoot(document.querySelector('#app')).render(<AppErrorBoundary fallback={retry=><button onClick={()=>{throwOnRender=false;retry()}}>Retry screen</button>}><Gate/></AppErrorBoundary>)
 `
  await build({
    stdin: {
      contents: entry,
      sourcefile: 'browser-security-fixture.tsx',
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    outfile: join(temp, 'app.js'),
    jsx: 'automatic',
    logLevel: 'warning',
  })
  server = createServer((req, res) => {
    if (req.url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' })
      return res.end(readFileSync(join(temp, 'app.js')))
    }
    if (req.url !== '/') {
      res.writeHead(404)
      return res.end()
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(
      '<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><main id="app"></main><script src="/app.js"></script></html>',
    )
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  })
  const c = await browser.newContext(),
    p = await c.newPage(),
    external = []
  await c.route('**/*', (r) => {
    if (new URL(r.request().url()).origin === origin) return r.continue()
    external.push('outside')
    return r.abort()
  })
  await p.goto(origin)
  await p.getByText('Trigger controlled render error').waitFor()
  const sealed = await p.evaluate(async () => {
    const x = await window.probe.open('one')
    if (!x.ok) throw Error('open')
    const h = x.value
    const result = await Promise.all([h.provision('v1'), h.provision('v1')])
    const enc = await h.encryptFile(Uint8Array.of(2, 4, 0, 255), 'v1')
    if (!enc.ok) throw Error('encrypt')
    h.close()
    return {
      outcomes: result.map((a) => a.value).sort(),
      format: enc.value.format,
      keyId: enc.value.keyId,
      bytes: Array.from(enc.value.encrypted),
    }
  })
  assert.deepEqual(sealed.outcomes, ['created', 'exists'])
  await p.reload()
  await p.getByText('Trigger controlled render error').waitFor()
  const result = await p.evaluate(async (data) => {
    const make = async (s) => {
      const x = await window.probe.open(s)
      if (!x.ok) throw Error('open')
      return x.value
    }
    const a = await make('one'),
      b = await make('two'),
      file = { format: data.format, keyId: data.keyId, encrypted: Uint8Array.from(data.bytes) }
    const restored = await a.decryptFile(file),
      missing = await b.decryptFile(file)
    await b.provision('v1')
    const other = await b.decryptFile(file)
    const untouched = await a.forget('v1', () => false),
      still = await a.decryptFile(file),
      drop = await a.forget('v1', () => true),
      gone = await a.decryptFile(file)
    a.close()
    b.close()
    return {
      plaintext: Array.from(restored.value ?? []),
      missing: !missing.ok,
      otherAccountDenied: !other.ok,
      declined: untouched.reason === 'cancelled' && still.ok,
      deleted: drop.ok && !gone.ok,
    }
  }, sealed)
  assert.deepEqual(result, {
    plaintext: [2, 4, 0, 255],
    missing: true,
    otherAccountDenied: true,
    declined: true,
    deleted: true,
  })
  await p.getByRole('button', { name: 'Trigger controlled render error' }).click()
  await p.getByRole('button', { name: 'Retry screen' }).waitFor()
  const diag = await p.evaluate(() => ({
    last: window.probe.app.getCrashReport(),
    entries: window.probe.logger.getEntries(),
  }))
  assert.equal(diag.last.kind, 'render')
  assert.deepEqual(Object.keys(diag.last).sort(), ['at', 'event', 'kind'])
  assert.ok(!JSON.stringify(diag).includes('test-only-private-text'))
  await p.getByRole('button', { name: 'Retry screen' }).click()
  await p.getByRole('button', { name: 'Trigger controlled render error' }).waitFor()
  assert.deepEqual(external, [])
  const report = {
    browser: browser.version(),
    secureLoopbackContext: true,
    nonexportableKeyPersistedAcrossReload: true,
    concurrentProvision: ['created', 'exists'],
    crossAccountDenied: true,
    userDeclinedDeletionPreserved: true,
    explicitForgetPreventedOpen: true,
    renderErrorRecoveredOnRetry: true,
    rawFailureTextInReport: false,
    externalRequests: 0,
    physicalDevices: false,
  }
  if (out) {
    mkdirSync(out, { recursive: true })
    writeFileSync(resolve(out, 'browser-security.json'), JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report))
} finally {
  await browser?.close()
  if (server) await new Promise((r) => server.close(r))
  rmSync(temp, { recursive: true, force: true })
}

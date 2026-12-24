import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { timer } from 'sindremobile/system/timer'
import { notification, alarm, setExpoNotificationHost } from 'sindremobile/system/notification'
import { calendar, contacts } from 'sindremobile/system/personal'
import { apps } from 'sindremobile/system/apps'
import { background, setExpoBackgroundHost } from 'sindremobile/system/background'

function system({ exact = true, permission = 'granted', failAt = -1 } = {}) {
  const rows = new Map([
    [
      'someone-else',
      { identifier: 'someone-else', content: { title: 'unrelated', data: {} }, trigger: null },
    ],
  ])
  let submissions = 0,
    asked = 0,
    permissions = 0
  return {
    rows,
    count: () => ({ submissions, asked, permissions }),
    host: {
      async getPermissionsAsync() {
        return { status: permission, granted: permission === 'granted' }
      },
      async requestPermissionsAsync() {
        permissions++
        return { status: 'denied', granted: false }
      },
      async getExactAlarmPermissionsAsync() {
        return { granted: exact, canAskAgain: true }
      },
      async requestExactAlarmPermissionsAsync() {
        asked++
        return { granted: false }
      },
      async scheduleNotificationAsync(r) {
        if (++submissions === failAt) throw new Error('fixture scheduling failure')
        rows.set(r.identifier, r)
        return r.identifier
      },
      async getAllScheduledNotificationsAsync() {
        return [...rows.values()]
      },
      async cancelScheduledNotificationAsync(id) {
        rows.delete(id)
      },
    },
  }
}
test('countdown uses an absolute deadline; stop, restore and abort do not run hidden callbacks', () => {
  const d = timer.start(60)
  const snap = d.snapshot()
  assert.equal(snap.version, 1)
  assert.ok(d.remaining() > 59000)
  const c = new AbortController()
  let count = 0
  d.subscribe(() => count++, { signal: c.signal })
  c.abort()
  d.stop()
  assert.equal(count, 1)
  assert.equal(d.remaining(), 0)
  assert.equal(timer.restore(d.snapshot()).remaining(), 0)
  assert.ok(timer.restore(snap).remaining() > 59000)
  assert.equal(timer.restore({ version: 1, deadline: Date.now() - 20 }).remaining(), 0)
  assert.throws(() => timer.start(-1))
  assert.throws(() => timer.restore({ version: 9, deadline: 1 }))
})
test('weekly group persists across SDK rebinding and cancellation touches only its own OS rows', async (t) => {
  t.after(() => setExpoNotificationHost(undefined))
  const r = system()
  setExpoNotificationHost(r.host, { platform: 'android', channelId: 'calendar' })
  const out = await notification.schedule({
    at: { hour: 8, minute: 35, weekdays: [2, 4] },
    title: 'example',
    body: 'reminder',
  })
  assert.equal(out.ok, true)
  const { id, mode } = out.value
  assert.equal(mode, 'local-notification')
  const ours = [...r.rows.values()].filter((v) => v.identifier !== 'someone-else')
  assert.deepEqual(
    ours.map((x) => x.trigger.weekday),
    [2, 4],
  )
  assert.ok(ours.every((v) => v.trigger.channelId === 'calendar' && !('delivery' in v.trigger)))
  setExpoNotificationHost(undefined)
  setExpoNotificationHost(r.host, { platform: 'android' })
  assert.equal((await notification.getAll()).value.length, 1)
  assert.equal((await alarm.cancel(id)).value, false)
  assert.equal((await notification.cancel(id)).value, true)
  assert.equal((await notification.cancel(id)).value, false)
  assert.deepEqual([...r.rows.keys()], ['someone-else'])
})
test('partial scheduling rollback, invalid input and permission refusal schedule no ghost alarms', async (t) => {
  t.after(() => setExpoNotificationHost(undefined))
  const r = system({ failAt: 2 })
  setExpoNotificationHost(r.host, { platform: 'android' })
  assert.equal(
    (await notification.schedule({ at: { hour: 3, minute: 5, weekdays: [1, 4] }, title: 'r' })).reason,
    'execution_failed',
  )
  assert.deepEqual([...r.rows.keys()], ['someone-else'])
  assert.equal(
    (await notification.schedule({ at: { hour: 3, minute: 5, weekdays: [2, 2] }, title: 'r' })).reason,
    'execution_failed',
  )
  assert.equal(
    (await notification.schedule({ at: Date.now() - 1, title: 'r' })).reason,
    'execution_failed',
  )
  const denied = system({ permission: 'denied' })
  setExpoNotificationHost(denied.host, { platform: 'android' })
  assert.equal(
    (await notification.schedule({ at: Date.now() + 60000, title: 'x' })).reason,
    'permission_denied',
  )
  assert.equal(denied.count().submissions, 0)
})
test('Android exact grant required: no silent best-effort fallback. iOS time-zone calendar vs Android local repeat', async (t) => {
  t.after(() => setExpoNotificationHost(undefined))
  const denied = system({ exact: false })
  setExpoNotificationHost(denied.host, { platform: 'android' })
  assert.equal((await alarm.set(Date.now() + 60000, { title: 'study' })).reason, 'permission_denied')
  assert.deepEqual(denied.count(), { submissions: 0, asked: 1, permissions: 0 })
  const r = system()
  setExpoNotificationHost(r.host, { platform: 'android' })
  const x = await alarm.set(Date.now() + 60000, { title: 'wake' })
  assert.equal(x.value.mode, 'android-alarm-clock')
  assert.equal([...r.rows.values()].at(-1).trigger.delivery, 'alarmClock')
  assert.equal((await notification.cancel(x.value.id)).value, false)
  assert.equal((await alarm.getAll()).value[0].id, x.value.id)
  assert.equal((await alarm.cancel(x.value.id)).value, true)
  const zone =
    Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo'
  const req = { at: { hour: 7, minute: 30, timeZone: zone }, title: 'local time' }
  assert.equal((await notification.schedule(req)).reason, 'unsupported')
  setExpoNotificationHost(r.host, { platform: 'ios' })
  assert.equal((await notification.schedule(req)).ok, true)
  assert.equal([...r.rows.values()].at(-1).trigger.timezone, zone)
})
test('iOS delegates to AlarmKit only, retains system id and correctly classifies OS denial', async (t) => {
  t.after(() => setExpoNotificationHost(undefined))
  const r = system()
  setExpoNotificationHost(r.host, { platform: 'ios' })
  assert.equal((await alarm.set(Date.now() + 60000, { title: 'hi' })).reason, 'unsupported')
  const seen = []
  let denied = false
  const native = {
    async scheduleAlarm(v) {
      if (denied) throw Object.assign(new Error(), { code: 'ERR_SINDRE_PERMISSION' })
      seen.push(v)
      return 'real-os-uuid'
    },
    async listAlarms() {
      return [{ id: 'real-os-uuid', title: '醒来' }]
    },
    async cancelAlarm(id) {
      return id === 'real-os-uuid'
    },
  }
  setExpoNotificationHost(undefined, { platform: 'ios', alarmKit: native })
  const out = await alarm.set({ hour: 6, minute: 0 }, { title: '醒来' })
  assert.equal(out.value.id, 'real-os-uuid')
  assert.equal(out.value.mode, 'ios-alarmkit')
  assert.deepEqual(seen[0].weekdays, [1, 2, 3, 4, 5, 6, 7])
  assert.equal((await alarm.getAll()).value[0].id, 'real-os-uuid')
  assert.equal((await alarm.cancel('foreign')).value, false)
  denied = true
  assert.equal((await alarm.set(Date.now() + 60000, { title: 'r' })).reason, 'permission_denied')
  assert.equal(r.count().submissions, 0)
})
test('contacts and calendar only present user-selected WeChat records; canceled picker is not a save', async (t) => {
  const last = process.env.TARO_ENV,
    old = globalThis.wx
  t.after(() => {
    if (last === undefined) delete process.env.TARO_ENV
    else process.env.TARO_ENV = last
    if (!old) delete globalThis.wx
    else globalThis.wx = old
  })
  process.env.TARO_ENV = 'weapp'
  const calls = []
  globalThis.wx = {
    addPhoneCalendar(o) {
      calls.push(o)
      o.success({})
    },
    chooseContact(o) {
      o.success({ displayName: 'fixture', phoneNumber: '0123' })
    },
    addPhoneContact(o) {
      calls.push(o)
      o.success({})
    },
  }
  const start = Date.now() + 120000
  assert.equal((await calendar.add({ title: 'fixture', start, end: start + 1000 })).value, 'presented')
  assert.equal(calls[0].startTime, Math.floor(start / 1000))
  assert.deepEqual((await contacts.pick()).value, { name: 'fixture', phones: ['0123'] })
  assert.equal((await contacts.add({ name: 'A' })).value, 'presented')
  assert.equal((await contacts.getAll()).reason, 'unsupported')
  globalThis.wx.chooseContact = (o) => o.fail({ errMsg: 'chooseContact:fail cancel' })
  assert.equal((await contacts.pick()).reason, 'cancelled')
  assert.equal((await calendar.add({ title: 'bad', start, end: start - 1 })).reason, 'execution_failed')
})
test('app catalogue is explicit and cannot mistake hidden apps for absent ones', async (t) => {
  const env = process.env.TARO_ENV,
    old = globalThis.wx
  t.after(() => {
    apps.configure()
    if (env === undefined) delete process.env.TARO_ENV
    else process.env.TARO_ENV = env
    if (!old) delete globalThis.wx
    else globalThis.wx = old
  })
  process.env.TARO_ENV = 'weapp'
  const calls = []
  globalThis.wx = {
    getAccountInfoSync: () => ({ miniProgram: { version: '1.1' } }),
    navigateToMiniProgram(o) {
      calls.push(o.appId)
      o.success({})
    },
    openSetting(o) {
      calls.push('settings')
      o.success({})
    },
  }
  apps.configure({ targets: [{ id: 'chat', name: '业务', miniProgram: 'wx1010101010101010' }] })
  assert.equal((await apps.find('业务')).value.length, 1)
  assert.equal((await apps.getVersion()).value.version, '1.1')
  assert.equal((await apps.isInstalled('chat')).value, 'unknown')
  assert.deepEqual((await apps.getInstalled()).value.unknown, ['chat'])
  assert.equal((await apps.open('chat')).value, 'presented')
  assert.deepEqual(calls, ['wx1010101010101010'])
  assert.equal((await apps.open('undeclared')).reason, 'unavailable')
  assert.equal((await apps.openURL('file:///test')).reason, 'execution_failed')
  assert.throws(() =>
    apps.configure({ targets: [{ id: 'bad', name: 'bad', iosScheme: 'javascript' }] }),
  )
  assert.equal((await apps.openSettings()).value, 'presented')
  assert.equal((await apps.uninstall('chat')).reason, 'unsupported')
})
test('native OS worker defined before registration; no promises of precise or uninterrupted delivery', async (t) => {
  t.after(() => setExpoBackgroundHost())
  let status = 2,
    runs = 0
  const workers = new Map(),
    keys = new Set()
  const host = {
    platform: 'android',
    taskManager: {
      isTaskDefined: (n) => workers.has(n),
      isTaskRegisteredAsync: async (n) => keys.has(n),
      defineTask: (n, x) => workers.set(n, x),
    },
    backgroundTask: {
      getStatusAsync: async () => status,
      registerTaskAsync: async (n) => keys.add(n),
      unregisterTaskAsync: async (n) => keys.delete(n),
    },
  }
  setExpoBackgroundHost(host)
  assert.equal((await background.schedule('sync')).reason, 'unavailable')
  assert.equal(
    background.define('sync', async () => {
      runs++
    }).value,
    true,
  )
  assert.equal(background.define('sync', () => {}).value, false)
  assert.equal((await background.schedule('sync', { minimumMinutes: 1 })).reason, 'execution_failed')
  status = 1
  assert.equal((await background.schedule('sync')).reason, 'unavailable')
  status = 2
  assert.equal((await background.schedule('sync')).value.exact, false)
  assert.equal(runs, 0)
  const worker = [...workers.values()][0]
  assert.equal(await worker({ error: 'fixture' }), 2)
  assert.equal(runs, 0)
  assert.equal(await worker({}), 1)
  assert.equal(runs, 1)
  assert.equal((await background.cancel('sync')).value, true)
  assert.equal((await background.cancel('sync')).value, false)
})

for (const os of ['android', 'ios'])
  test('真实包导出 / 系统适配器合成环境：' + os, () => {
    const hook = new URL('./fixtures/native-wireless/hook.mjs', import.meta.url)
    const suite = new URL('./fixtures/native-wireless/system.mjs', import.meta.url)
    const result = spawnSync(
      'node',
      ['--conditions=react-native', '--import', hook.href, fileURLToPath(suite)],
      { env: { ...process.env, FIXTURE_OS: os }, encoding: 'utf8', timeout: 20000 },
    )
    assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''))
  })

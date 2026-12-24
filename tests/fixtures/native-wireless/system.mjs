// 只使用合成记录/系统宿主，不读取通讯录、日历，也不会打开或卸载真实应用。
import assert from 'node:assert/strict'
import { apps, setNativeAppsHost } from 'sindremobile/system/apps'
import { calendar, contacts, setExpoPersonalHost } from 'sindremobile/system/personal'
import { setNativeSystemHosts } from 'sindremobile/system/setup'
import { Platform, AppState, Linking } from './rn.mjs'
const android = Platform.OS === 'android',
  calls = []
let permission = 'undetermined',
  cancel = false,
  allow = true
const ad = {
  appPresence: async (p) => (p === 'org.example.one' ? 'visible' : 'unknown'),
  launchApp: async (p) => (calls.push(['launch', p]), true),
  appSettings: async (p) => (calls.push(['settings', p]), true),
  installWithUI: async (s) => (calls.push(['install', s]), true),
  uninstallWithUI: async (p) => (calls.push(['uninstall', p]), true),
}
Linking.canOpenURL = async (s) => s === 'example://'
Linking.openURL = async (s) => {
  calls.push(['url', s])
}
setNativeAppsHost({
  application: { nativeApplicationVersion: '1.9', nativeBuildVersion: '9' },
  updates: { isEnabled: true, checkForUpdateAsync: async () => ({ isAvailable: true }) },
  platform: ad,
})
apps.configure({
  targets: [
    { id: 'one', name: 'One', androidPackage: 'org.example.one', iosScheme: 'example' },
    { id: 'two', name: 'Two', androidPackage: 'org.example.two', iosScheme: 'other' },
  ],
})
assert.deepEqual((await apps.getVersion()).value, { version: '1.9', build: '9' })
assert.equal((await apps.checkUpdate()).value.available, true)
assert.equal((await apps.isInstalled('one')).value, 'visible')
assert.equal((await apps.isInstalled('two')).value, 'unknown')
assert.deepEqual((await apps.getInstalled()).value.unknown, ['two'])
assert.equal((await apps.open('one')).value, 'presented')
assert.deepEqual(calls[0], android ? ['launch', 'org.example.one'] : ['url', 'example://'])
assert.equal((await apps.install('file:///danger.apk')).reason, 'execution_failed')
if (android) {
  assert.equal((await apps.install('content://picker/local.apk')).value, 'presented')
  assert.equal((await apps.uninstall('one')).value, 'presented')
} else {
  assert.equal((await apps.install('content://picker/local.apk')).reason, 'unsupported')
  assert.equal((await apps.uninstall('one')).reason, 'unsupported')
}
setExpoPersonalHost({
  platform: {
    async presentCalendar(e) {
      calls.push(['event', e])
      return true
    },
  },
  calendar: {
    getCalendarPermissions: async () => ({ granted: allow, status: allow ? 'granted' : 'denied' }),
    requestCalendarPermissions: async () => ({ granted: false }),
    getDefaultCalendarSync: () => ({
      async addEventWithForm(e) {
        calls.push(['event', e])
        return { action: cancel ? 'canceled' : 'saved' }
      },
    }),
  },
  contacts: {
    ContactField: { FULL_NAME: 'fullName', PHONES: 'phones' },
    getPermissionsAsync: async () => ({
      status: permission,
      granted: permission === 'granted',
      accessPrivileges: 'limited',
    }),
    requestPermissionsAsync: async () => {
      calls.push(['permission'])
      permission = 'granted'
      return { status: 'granted', granted: true, accessPrivileges: 'limited' }
    },
    Contact: {
      presentCreateForm: async () => !cancel,
      presentPicker: async () =>
        cancel
          ? null
          : {
              getDetails: async () => ({
                id: 'pick',
                fullName: 'example',
                phones: [{ number: '0123' }],
              }),
            },
      async getAllDetails(fields, paging) {
        calls.push(['fields', fields, paging])
        return [{ id: 'id', fullName: 'first', phones: [{ number: '0000' }] }]
      },
    },
  },
})
const evt = { title: 'appointment', start: Date.now() + 1000, end: Date.now() + 3500 }
assert.equal((await calendar.add(evt)).value, android ? 'presented' : 'saved')
assert.deepEqual((await contacts.pick()).value, { name: 'example', id: 'pick', phones: ['0123'] })
assert.equal((await contacts.add({ name: 'B' })).value, 'saved')
const read = await contacts.getAll({ limit: 3 })
assert.deepEqual(read.value, { contacts: [{ name: 'first', id: 'id' }], access: 'limited' })
assert.deepEqual(calls.at(-1)[1], ['fullName'])
assert.equal(
  (await contacts.getAll({ includePhones: true, offset: 1, limit: 5 })).value.contacts[0].phones[0],
  '0000',
)
cancel = true
assert.equal((await contacts.pick()).reason, 'cancelled')
assert.equal((await contacts.add({ name: 'B' })).reason, 'cancelled')
if (!android) {
  assert.equal((await calendar.add(evt)).reason, 'cancelled')
  allow = false
  assert.equal((await calendar.add(evt)).reason, 'permission_denied')
}
permission = 'denied'
assert.equal((await contacts.getAll()).reason, 'permission_denied')
AppState.currentState = 'background'
assert.equal((await calendar.add(evt)).reason, 'unavailable')
assert.equal((await apps.open('one')).reason, 'unavailable')
AppState.currentState = 'active'
assert.equal(setNativeSystemHosts({ taskManager: {} }).reason, 'execution_failed')
assert.equal(
  setNativeSystemHosts({
    device: ad,
    application: { nativeApplicationVersion: '2', nativeBuildVersion: '10' },
  }).ok,
  true,
)
assert.equal((await apps.getVersion()).value.build, '10')
setNativeSystemHosts({})
console.log('PASS ' + Platform.OS + ' native system services adapter contracts')

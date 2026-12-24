// Optional Expo host. Import only from the native application's initialization file.
const { requireOptionalNativeModule } = require('expo')
module.exports = requireOptionalNativeModule('SindreMobilePeripherals')

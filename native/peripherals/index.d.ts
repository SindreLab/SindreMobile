import type { NativePeripheralHost } from 'sindremobile/hardware/peripherals'
import type { ProximityHost } from 'sindremobile/hardware/sensor'
import type { SystemDevice } from 'sindremobile/system/setup'
/** 随平台提供其实际支持的系统入口；可直接给 setNativeSystemHosts({device})。 */
declare const driver:(NativePeripheralHost & ProximityHost & SystemDevice)|null
export = driver

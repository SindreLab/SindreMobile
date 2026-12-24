import type { NativePeripheralHost } from 'sindremobile/hardware/peripherals'
import type { ProximityHost } from 'sindremobile/hardware/sensor'
declare const driver: (NativePeripheralHost & ProximityHost) | null
export = driver

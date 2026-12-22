import React, { useEffect, useState } from 'react'
import { Appearance } from 'react-native'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { Action, Group, Screen } from 'sindremobile'
import { LineDrawing, NativeGraphicsProvider, ThreeViewer } from 'sindremobile/graphics'
import { ExpoStlPreview, SimPhase } from './examples/field-notes/pages/index/preview'
import { makePart } from './examples/field-notes/pages/index/part'

const part = makePart()
function Root() {
  const [phase, setPhase] = useState(0), [model, setModel] = useState(true)
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_SM_STL_SIM_STEPS !== '1') return
    let previous = Appearance.getColorScheme()
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme === 'dark' && previous !== 'dark') setPhase(p => Math.min(4, p + 1))
      previous = colorScheme
    })
    return () => sub.remove()
  }, [])
  const showModel = phase < 4 && model
  return <SafeAreaProvider>
    <NativeGraphicsProvider svg={Svg} path={Path} three={phase < 3 ? ExpoStlPreview : undefined}>
      <SimPhase.Provider value={phase}>
        <Screen title="原生 STL 试验" caption="偏心衬套 · 合成网格">
          <Group title={showModel ? '立体预览' : '俯视轮廓'}
            action={<Action secondary onPress={() => setModel(!model)}>{showModel ? '查看二维' : '查看三维'}</Action>}>
            {showModel ? <ThreeViewer src={part.bytes} label="偏心衬套三维视图" /> :
              <LineDrawing paths={part.paths} label="偏心衬套二维轮廓" />}
          </Group>
        </Screen>
      </SimPhase.Provider>
    </NativeGraphicsProvider>
  </SafeAreaProvider>
}
registerRootComponent(Root)

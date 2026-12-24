import type { ExpoWebGLRenderingContext } from 'expo-gl'
import { AmbientLight, Color, DirectionalLight, DoubleSide, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { inspectSTL } from '../../../../src/graphics/stl-source'

export type Pose = { yaw: number; pitch: number }
export const HOME: Pose = { yaw: -.95, pitch: .7 }

export function requireSTL(src: string | ArrayBuffer, maxBytes = 4 * 1024 * 1024) {
  if (!(src instanceof ArrayBuffer)) throw Error('原生试验只读取已载入的本地 STL，不会联网。')
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || src.byteLength <= 0 || src.byteLength > maxBytes)
    throw Error('STL 文件为空或超过当前大小上限。')
  inspectSTL(src)
  return src
}

/** Expo GLView 提供真实画布；Three 只需要它的尺寸和生命周期接口，不创建 DOM。 */
export function createStlRenderer(gl: ExpoWebGLRenderingContext, bytes: ArrayBuffer) {
  const api = String(gl.getParameter(gl.VERSION)).slice(0, 90)
  if (typeof gl.texImage3D !== 'function' || typeof gl.drawBuffers !== 'function')
    throw Error('运行环境不支持 Three 所需的 WebGL 2。')
  const geometry = new STLLoader().parse(bytes)
  const material = new MeshStandardMaterial({ color: 0x518bc5, roughness: .56, metalness: .12, side: DoubleSide })
  let renderer: WebGLRenderer | undefined
  try {
    const positions = geometry.getAttribute('position')
    if (!positions?.count || positions.count % 3 || !positions.array.every(Number.isFinite)) throw Error('三角面无效。')
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox!
    const extent = Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z)
    if (!Number.isFinite(extent) || extent <= 0) throw Error('STL 没有可显示的尺寸。')
    geometry.center().scale(2 / extent, 2 / extent, 2 / extent)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const radius = geometry.boundingSphere!.radius
    const canvas = { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, style: {},
      addEventListener() {}, removeEventListener() {}, setAttribute() {} }
    renderer = new WebGLRenderer({ canvas: canvas as unknown as HTMLCanvasElement,
      context: gl as unknown as WebGL2RenderingContext, alpha: false })
    const engine = renderer
    engine.debug.onShaderError = () => { throw Error('原生 GPU 无法编译 Three 的着色器。') }
    const scene = new Scene(), camera = new PerspectiveCamera(39, 1, .01, 100)
    camera.up.set(0, 0, 1)
    const key = new DirectionalLight(0xffffff, 2.28)
    key.position.set(-2, -3, 5)
    const fill = new DirectionalLight(0xd2e3ff, 1.03)
    fill.position.set(4, 2, 2)
    scene.add(new Mesh(geometry, material), new AmbientLight(0xffffff, 1.18), key, fill)
    const twilight = new Color(0x212934), daylight = new Color(0xeff3f7)
    let width = 0, height = 0
    return {
      api, triangles: positions.count / 3,
      draw({ yaw, pitch }: Pose, dark: boolean) {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
        if (!w || !h) throw Error('图形视口还未就绪。')
        if (w !== width || h !== height) {
          width = w; height = h
          engine.setSize(w, h, false)
          camera.aspect = w / h; camera.updateProjectionMatrix()
        }
        const angle = camera.fov * Math.PI / 360
        const distance = radius * 1.06 / Math.sin(Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect)))
        const plan = distance * Math.cos(pitch)
        camera.position.set(plan * Math.cos(yaw), plan * Math.sin(yaw), distance * Math.sin(pitch))
        camera.lookAt(0, 0, 0)
        scene.background = dark ? twilight : daylight
        engine.render(scene, camera)
        gl.endFrameEXP()
        if (engine.info.render.triangles < 1) throw Error('没有提交三角面。')
      },
      dispose() { geometry.dispose(); material.dispose(); engine.dispose() },
    }
  } catch (error) {
    try { geometry.dispose(); material.dispose(); renderer?.dispose() } catch {}
    throw error
  }
}

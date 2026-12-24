/** 统一语义色、布局与动效；所有宿主消费同一份设计参数。 */
export type ThemeName = 'modern' | 'premium' | 'studio'
export type ColorMode = 'light' | 'dark' | 'system'
export type Density = 'compact' | 'normal' | 'comfortable'
export type Radius = 'sharp' | 'rounded' | 'soft'
export type Motion = 'subtle' | 'spring' | 'mechanical' | 'none'
export type Material = 'flat' | 'elevated' | 'solid'

export interface ThemeOptions {
  theme?: ThemeName
  mode?: ColorMode
  density?: Density
  radius?: Radius
  motion?: Motion
  material?: Material
  /** 自定义主色，使用 #RRGGBB；前景色根据对比度计算。 */
  brand?: string
  fontFamily?: string
}

export interface DesignColors {
  paper: string; ink: string; muted: string; line: string
  'control-line': string; field: string; accent: string; 'on-accent': string
  focus: string; 'accent-hover': string; 'accent-press': string
  tint: string; 'tint-press': string; depth: string; alert: string; 'alert-bg': string
  surface: string; success: string; 'success-bg': string; warning: string; 'warning-bg': string
}

const light: DesignColors = {
  paper: '#ffffff', ink: '#192331', muted: '#526076', line: '#dde3eb', 'control-line': '#818da0',
  field: '#f3f5f8', accent: '#244abd', 'on-accent': '#ffffff', focus: '#2154c9',
  'accent-hover': '#2043ad', 'accent-press': '#1b3688', tint: '#edf1f8', 'tint-press': '#dee7f6',
  depth: 'rgba(13,26,54,.24)', alert: '#8b3427', 'alert-bg': '#fcf2ee', surface: '#ffffff',
  success: '#236449', 'success-bg': '#edf6f0', warning: '#81520e', 'warning-bg': '#fff5e5',
}
const dark: DesignColors = {
  paper: '#151820', ink: '#edf1f8', muted: '#aeb9cc', line: '#353c4a', 'control-line': '#738096',
  field: '#202631', accent: '#b3c3ff', 'on-accent': '#18275c', focus: '#becdff',
  'accent-hover': '#c4ceff', 'accent-press': '#90a8f5', tint: '#262e3d', 'tint-press': '#35415a',
  depth: 'rgba(7,12,27,.38)', alert: '#ffbaa7', 'alert-bg': '#342522', surface: '#20242e',
  success: '#9cdda9', 'success-bg': '#21382e', warning: '#f4ca88', 'warning-bg': '#382d20',
}

const palettes: Record<ThemeName, {light: Partial<DesignColors>; dark: Partial<DesignColors>}> = {
  modern: {light: {}, dark: {}},
  premium: {
    light: {paper: '#f5f5f7', surface: '#ffffff', ink: '#202126', muted: '#555965', field: '#ffffff',
      line: '#d9dce3', 'control-line': '#7b8594', accent: '#1462a8', focus: '#1462a8',
      'accent-hover': '#115591', 'accent-press': '#0b477f', tint: '#ebeff5', 'tint-press': '#dce4ed'},
    dark: {paper: '#17181c', surface: '#22242a', field: '#292c33', ink: '#f0f0f2', muted: '#b8bbc4',
      line: '#383c44', accent: '#91c4ff', 'on-accent': '#142841', focus: '#9ccaff',
      'accent-hover': '#afd5ff', 'accent-press': '#79adda', tint: '#303744', 'tint-press': '#39485c'},
  },
  studio: {
    light: {paper: '#edf1f4', surface: '#f8fafb', field: '#f8fafb', ink: '#142830', muted: '#4a606a',
      line: '#cdd8df', accent: '#006a78', focus: '#006a78', 'accent-hover': '#005d69',
      'accent-press': '#004650', tint: '#e3ecee', 'tint-press': '#cfe1e5'},
    dark: {paper: '#121d24', surface: '#1d2a31', field: '#25353c', ink: '#e6f0f3', muted: '#b1c4cb',
      line: '#344850', accent: '#8adddf', 'on-accent': '#122b31', focus: '#8adddf',
      'accent-hover': '#aaedef', 'accent-press': '#65c1c4', tint: '#294048', 'tint-press': '#31555c'},
  },
}
export function readableForeground(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new TypeError('品牌色必须是 #RRGGBB')
  const rgb = [1,3,5].map(start => Number.parseInt(hex.slice(start,start+2),16) / 255)
  const [r,g,b] = rgb.map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
  const luminance = .2126*r + .7152*g + .0722*b
  return (luminance+.05)/.05 >= 1.05/(luminance+.05) ? '#000000' : '#ffffff'
}
function mix(color: string, target: number, fraction: number) {
  return '#' + [1,3,5].map(i => Math.round(Number.parseInt(color.slice(i,i+2),16)*(1-fraction)+target*fraction).toString(16).padStart(2,'0')).join('')
}

export interface Design {
  colors: DesignColors
  theme: ThemeName
  mode: 'light' | 'dark'
  density: Density
  radius: number
  space: number
  controlHeight: number
  motion: Motion
  material: Material
  duration: number
  fontFamily?: string
  reduced: boolean
  systemReduced: boolean
  /** Preserve explicit settings, not computed colors, when nesting providers. */
  options: ThemeOptions
}

/** 系统减少动效优先于主题设置；紧凑模式仍保留至少 44dp 触控尺寸。 */
export function resolveTheme(options: ThemeOptions = {}, system: 'light' | 'dark' = 'light', reduceMotion = false): Design {
  const theme = options.theme ?? 'modern'
  const mode = options.mode === 'light' || options.mode === 'dark' ? options.mode : system
  const density = options.density ?? (theme === 'studio' ? 'compact' : 'normal')
  const requestedMotion = options.motion ?? (theme === 'premium' ? 'spring' : 'subtle')
  const motion = reduceMotion ? 'none' : requestedMotion
  const colors = {...(mode === 'dark' ? dark : light), ...palettes[theme][mode]}
  if (options.brand !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(options.brand)) throw new TypeError('品牌色必须是 #RRGGBB')
    colors.accent = colors.focus = options.brand
    const target = readableForeground(options.brand) === '#000000' ? 255 : 0
    colors['accent-hover'] = mix(options.brand, target, .06)
    colors['accent-press'] = mix(options.brand, target, .12)
    colors['on-accent'] = readableForeground(options.brand)
  }
  return {
    colors, theme, mode, density, motion, reduced: motion === 'none', systemReduced: reduceMotion, fontFamily: options.fontFamily, options: {...options},
    radius: ({sharp: 4, rounded: 10, soft: 16})[options.radius ?? (theme === 'premium' ? 'soft' : 'rounded')],
    space: {compact: 6, normal: 8, comfortable: 12}[density],
    controlHeight: {compact: 44, normal: 48, comfortable: 54}[density],
    material: options.material ?? (theme === 'premium' ? 'elevated' : theme === 'studio' ? 'solid' : 'flat'),
    duration: {none:0, subtle:110, spring:180, mechanical:80}[motion],
  }
}

/** 无监听器、无宿主依赖的手势状态机。坐标使用宿主触控逻辑像素。 */
export interface TouchPoint { id: number; x: number; y: number }
export interface GestureFrame {
  kind:'start'|'change'|'end'|'cancel'
  fingers: number
  x: number; y: number
  dx: number; dy: number
  scale: number
  rotation: number
}
export function createGesture(emit: (frame: GestureFrame) => void) {
  let current: GestureFrame | undefined
  let origin: {x:number;y:number;span:number;angle:number;key:string;dx:number;dy:number;scale:number;rotation:number;previousAngle:number;turn:number} | undefined
  function update(points: readonly TouchPoint[]) {
    if(!points.length) { finish(); return }
    const sorted = Array.from(points).sort((a,b)=>a.id-b.id).slice(0,2)
    if(sorted.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y))) { finish(true);return }
    const [a,b] = sorted
    const x = b ? (a.x+b.x)/2 : a.x, y = b ? (a.y+b.y)/2 : a.y
    const span = b ? Math.max(.01,Math.hypot(a.x-b.x,a.y-b.y)) : 1
    const angle = b ? Math.atan2(b.y-a.y,b.x-a.x) : 0
    const key = sorted.map(p=>p.id).join(',')
    if(!origin || key!==origin.key) {
      origin={x,y,span,angle,key,dx:current?.dx??0,dy:current?.dy??0,scale:current?.scale??1,rotation:current?.rotation??0,previousAngle:angle,turn:0}
    }
    const delta = angle-origin.previousAngle
    origin.turn += b ? Math.atan2(Math.sin(delta),Math.cos(delta)) : 0
    origin.previousAngle=angle
    current = {
      kind: current?'change':'start', fingers: sorted.length,x,y,
      dx:origin.dx+x-origin.x,dy:origin.dy+y-origin.y,
      scale:origin.scale*(b ? span/origin.span : 1),
      rotation:origin.rotation+origin.turn,
    }
    emit({...current})
  }
  function finish(cancelled = false) {
    if(!current) return
    const frame = {...current, kind: cancelled ? 'cancel' as const:'end' as const,fingers:0}
    origin=undefined; current=undefined
    emit(frame)
  }
  return {update,finish}
}

/** 子主题只继承父级明确设置；未设置参数由自己的预设推导。 */
export function nestTheme(parent:Design|null,options:ThemeOptions):ThemeOptions {
  const inherited = parent?.options ?? {}
  return {...inherited,...options}
}

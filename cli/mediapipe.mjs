import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getModelSource } from '../src/ai/models/catalog.ts'

/** No native SDK is linked without an explicitly provided model. Only validated binaries enter the app. */
export function stageMediaPipe(root, host, classifierFile, visionDirectory, languageSelected = false) {
  if (!classifierFile && !visionDirectory) return false
  const models=[]
  if(classifierFile) models.push([classifierFile,'efficientnet_lite0_int8.tflite',5434517,'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16'])
  if(visionDirectory) {
    if(!statSync(visionDirectory).isDirectory())throw Error('MediaPipe 模型目录无效。')
    for(const key of ['hand','gesture','face','faceLandmarks','pose','object','segment','embed']){
      const {file,size,sha256}=getModelSource(key),path=join(visionDirectory,file)
      if(existsSync(path))models.push([path,file,size,sha256])
    }
    if(!models.length || (classifierFile&&models.length===1))throw Error('目录中没有受支持的可选视觉模型。')
  }
  const validated=models.map(([path,file,size,sha])=>{
    const stat=statSync(path)
    if(!stat.isFile()||stat.size!==size)throw Error('MediaPipe 预置模型大小不匹配。')
    const bytes=readFileSync(path)
    if(createHash('sha256').update(bytes).digest('hex')!==sha)throw Error('MediaPipe 预置模型 SHA-256 不匹配。')
    return [file,bytes]
  })
  const dest=join(host,'modules','sindre-mediapipe')
  cpSync(join(root,'templates','mediapipe'),dest,{recursive:true,errorOnExist:true,force:false})
  if(languageSelected){
    // Audio/Text 1.0.0 pin Common 1.0.0; the Vision-only build keeps independently verified 1.0.1.
    const spec=join(dest,'ios','SindreMediaPipe.podspec')
    const original=readFileSync(spec,'utf8'), needle="s.dependency 'MediaPipeTasksVision', '= 1.0.1'"
    if(!original.includes(needle)) throw Error('请同步核对 Apple Tasks 的公共依赖版本。')
    writeFileSync(spec,original.replace(needle,"s.dependency 'MediaPipeTasksVision', '= 1.0.0'"))
  }
  mkdirSync(join(dest,'assets'));mkdirSync(join(dest,'ios','Resources'))
  for(const [name,bytes] of validated){writeFileSync(join(dest,'assets',name),bytes,{flag:'wx'});writeFileSync(join(dest,'ios','Resources',name),bytes,{flag:'wx'})}
  return true
}

/** App 下限需匹配官方 SDK，仅修改临时生成的选装宿主；不放宽 SDK 的 manifest 要求。 */
export function matchMediaPipeAndroidSdk(gradle) {
  const property = /^(\s*)minSdk(?:Version)?\s*(?:=\s*|\s+)(rootProject\.ext\.minSdkVersion|[0-9]+)\s*$/gm
  const rows=[...gradle.matchAll(property)]
  if(rows.length!==1)throw Error('无法定位可选 MediaPipe 宿主的最低 Android SDK；请检查 Expo 模板。')
  return gradle.replace(property,(_m,indent,v)=>indent+'minSdkVersion Math.max(('+v+') as int, 28)')
}

/** 仅为选装原生 Tasks 的生产宿主保护官方 SDK 依赖的 JNI、反射及栈帧契约。 */
export function configureMediaPipeAndroidSdk(project) {
  const gradleFile=join(project,'app','build.gradle')
  const rulesFile=join(project,'app','proguard-rules.pro')
  const gradle=readFileSync(gradleFile,'utf8')
  const next=matchMediaPipeAndroidSdk(gradle)
  if(!/\bproguardFiles[^\r\n]*['"]proguard-rules\.pro['"]/.test(gradle))
    throw Error('选装 MediaPipe 的宿主未引用 app/proguard-rules.pro；请检查 Expo 模板。')
  const current=readFileSync(rulesFile,'utf8')
  // AndroidX Room 官方修复 e4765e38e：R8 full mode 不再隐式保留无参构造器。
  // WorkManager 的 Room 数据库在 Application 初始化时通过反射创建。
  const room='-keep class * extends androidx.room.RoomDatabase { void <init>(); }'
  // protobuf 官方 java/lite/proguard.pgcfg：MessageSchema 需要按原名读取生成消息字段。
  // 只保留 GeneratedMessageLite 的字段，不冻结消息方法或整个 MediaPipe/Protobuf SDK。
  const proto='-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }'
  // Flogger 0.6: FluentLogger.forEnclosingClass() 必须留在栈中，且
  // StackBasedCallerFinder.findLoggingClass() 明确跳过一个自身栈帧。R8 内联任一方法会使查找失败。
  // 只保留这两个方法对应的类与方法体，不冻结其他日志实现或 MediaPipe 包。
  const caller='-keep class com.google.common.flogger.FluentLogger { public static com.google.common.flogger.FluentLogger forEnclosingClass(); }'
  const finder='-keep class com.google.common.flogger.backend.system.StackBasedCallerFinder { public java.lang.String findLoggingClass(java.lang.Class); }'
  // MediaPipe v1.5.0 的 framework/proguard.pgcfg 共五条规则，由 Bazel framework 目标提供。
  // 已确认发布的 Tasks 1.5.0 AAR 只传递 Tasks 自己的规则，未包含这组 JNI 契约。
  // https://github.com/google-ai-edge/mediapipe/blob/v1.5.0/mediapipe/java/com/google/mediapipe/framework/proguard.pgcfg
  const framework=[
    '-keep public interface com.google.mediapipe.framework.* { public *; }',
    '-keep public class com.google.mediapipe.framework.Packet { public static *** create(***); public long getNativeHandle(); public void release(); }',
    '-keep public class com.google.mediapipe.framework.PacketCreator { *** releaseWithSyncToken(...); }',
    '-keep public class com.google.mediapipe.framework.MediaPipeException { <init>(int, byte[]); }',
    '-keep class com.google.mediapipe.framework.ProtoUtil$SerializedMessage { *; }',
  ]
  const missing=[
    ['# AndroidX Room / WorkManager reflective constructors (R8 full mode)',room],
    ['# Protobuf Java Lite reflective message fields (R8 full mode)',proto],
    ['# Flogger 0.6 enclosing logger factory stack frame',caller],
    ['# Flogger 0.6 fixed caller-finder stack frame',finder],
    ...framework.map(rule=>['# MediaPipe v1.5.0 framework JNI contract',rule]),
  ].filter(([,rule])=>!current.includes(rule))
  const rules=missing.length?current.trimEnd()+'\n\n'+missing.map(entry=>entry.join('\n')).join('\n\n')+'\n':current
  writeFileSync(gradleFile,next)
  if(rules!==current)writeFileSync(rulesFile,rules)
}

/** 文本及音频独立选择；无显式目录时不添加 npm/Gradle/Pod 依赖。 */
export function stageMediaPipeLanguage(root,host,directory){
  if(!directory)return false
  if(!statSync(directory).isDirectory())throw Error('原生文本/音频模型目录无效。')
  const chosen=[]
  for(const key of ['text','textEmbed','audio']){
    const {file,size,sha256}=getModelSource(key),input=join(directory,file)
    if(!existsSync(input))continue
    const bytes=readFileSync(input)
    if(bytes.length!==size || createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('文本/音频模型完整性校验失败。')
    chosen.push([file,bytes])
  }
  if(!chosen.length)throw Error('目录未包含已支持的本地文本或音频模型。')
  const dest=join(host,'modules','sindre-mediapipe-language')
  cpSync(join(root,'templates','mediapipe-language'),dest,{recursive:true,errorOnExist:true,force:false})
  for(const out of [join(dest,'assets'),join(dest,'ios','Resources')]){
    mkdirSync(out)
    for(const [file,bytes] of chosen)writeFileSync(join(out,file),bytes,{flag:'wx'})
  }
  return true
}

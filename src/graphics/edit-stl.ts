import type { MeshEdit } from './mesh-edit'
/** 平台无文件级 STL 适配时仍可对数值网格调用 editTriangleMesh。 */
export async function editSTL(_bytes:ArrayBuffer,_options:MeshEdit={}):Promise<ArrayBuffer> {
  throw Object.assign(new Error('当前平台尚不支持 STL 文件编辑，可使用 editTriangleMesh 处理顶点和面。'),{code:'unsupported'})
}

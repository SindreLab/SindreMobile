import {fileActions} from './actions.native.ts'
import {createPDF} from './pdf-core.ts'
export const pdf=createPDF(fileActions.preview,()=> 'RN')
export {setPDFViewer} from './pdf-core.ts'
export type {PDFViewer,PDFSession} from './pdf-core.ts'

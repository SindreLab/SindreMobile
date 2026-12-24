import test from 'node:test'
import assert from 'node:assert/strict'
import {displayLength} from '../examples/field-notes/pages/index/length.ts'
test('长度本地换算：英寸/毫米反向、小数和无效输入',()=>{
 assert.equal(displayLength(' 25.4 ','mm'),'1 in');assert.equal(displayLength('1','in'),'25.4 mm')
 assert.equal(displayLength('.5','in'),'12.7 mm');assert.equal(displayLength('0','mm'),'0 in')
 for(const v of ['',' ','2mm','Infinity','0x10','2e3','1000000000001'])assert.equal(displayLength(v,'mm'),'')
})

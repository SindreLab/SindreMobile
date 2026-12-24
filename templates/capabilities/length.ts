/** 毫米与英寸的精确换算常量；显示值限制六位小数，不更改输入。 */
export function displayLength(text:string,from:'mm'|'in'){
 if(typeof text!=='string'||!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text.trim()))return ''
 const n=Number(text.trim());if(!Number.isFinite(n)||Math.abs(n)>1e12)return ''
 return String(Number((from==='in'?n*25.4:n/25.4).toFixed(6)))+' '+(from==='in'?'mm':'in')
}

// 它用 SVG 画的图。SVG 能带脚本，也能引用外部资源，所以只放行画图需要的部分，其余一律退回去让它重画。
'use strict';

const MAX_BYTES = 100 * 1024;
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'style', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'use', 'symbol', 'marker',
  'filter', 'fegaussianblur', 'feoffset', 'feblend', 'femerge', 'femergenode', 'fecolormatrix', 'fedropshadow',
  'feturbulence', 'fedisplacementmap', 'fecomposite', 'feflood',
]);
const ATTRIBUTES = new Set([
  'xmlns', 'xmlns:xlink', 'version', 'id', 'class', 'style', 'href', 'xlink:href', 'viewbox', 'preserveaspectratio',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'd', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'opacity', 'color', 'display', 'visibility',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'dx', 'dy',
  'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'spreadmethod', 'patternunits', 'patterntransform',
  'patterncontentunits', 'clip-path', 'clip-rule', 'clippathunits', 'mask', 'maskunits', 'filter', 'filterunits', 'in', 'in2', 'result',
  'stddeviation', 'mode', 'type', 'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'scale', 'xchannelselector', 'ychannelselector',
  'basefrequency', 'numoctaves', 'seed', 'flood-color', 'flood-opacity', 'markerwidth', 'markerheight', 'markerunits', 'orient',
  'refx', 'refy', 'marker-start', 'marker-mid', 'marker-end',
]);
const ENTITY = /&(?!(?:amp|lt|gt|quot|apos);)/;
const ATTRIBUTE = /\s+([^\s=<>"'/]+)\s*=\s*("[^"]*"|'[^']*')/y;

/** 只能引用这张图自己里面的东西。 */
function checkValue(name, value) {
  if (ENTITY.test(value)) throw new Error(`${name} 里不能用字符实体`);
  if (/javascript:|expression\s*\(|@import|\\/i.test(value)) throw new Error(`${name} 里有不允许的内容`);
  for (const m of value.matchAll(/url\s*\(([^)]*)\)/gi)) {
    if (!/^\s*['"]?#/.test(m[1])) throw new Error(`${name} 只能引用图内的 #id，不能引用外部资源`);
  }
}

function checkTag(body, tag) {
  ATTRIBUTE.lastIndex = 0;
  let at = 0;
  const seen = new Set();
  while (at < body.length) {
    if (!body.slice(at).trim()) break;
    ATTRIBUTE.lastIndex = at;
    const m = ATTRIBUTE.exec(body);
    if (!m) throw new Error(`<${tag}> 的属性写得不对`);
    const name = m[1].toLowerCase();
    if (!ATTRIBUTES.has(name)) throw new Error(`不能用属性 ${m[1]}`);
    if (seen.has(name)) throw new Error(`属性 ${m[1]} 写重复了`);
    seen.add(name);
    const value = m[2].slice(1, -1);
    checkValue(m[1], value);
    if ((name === 'href' || name === 'xlink:href') && !value.startsWith('#')) throw new Error('链接只能指向图内的 #id');
    at = ATTRIBUTE.lastIndex;
  }
  return seen;
}

/** 通过就返回可以保存的 SVG，否则抛出一句它能看懂的话。 */
function cleanSvg(input) {
  const raw = String(input || '');
  const start = raw.search(/<svg[\s>]/i);
  const end = raw.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < start) throw new Error('要给一段完整的 <svg>…</svg>');
  const svg = raw.slice(start, end + 6);
  if (Buffer.byteLength(svg) > MAX_BYTES) throw new Error(`太大了，SVG 不能超过 ${MAX_BYTES / 1024} KB`);
  if (/<[!?]/.test(svg)) throw new Error('不能有注释、DOCTYPE 或处理指令');

  const stack = [];
  let shapes = 0;
  let root = new Set();
  let at = 0;
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g;
  for (let m = tag.exec(svg); m; m = tag.exec(svg)) {
    const between = svg.slice(at, m.index);
    if (between.includes('<') || between.includes('>')) throw new Error('标签写得不对');
    if (ENTITY.test(between)) throw new Error('文字里不能用字符实体');
    if (stack[stack.length - 1] === 'style') checkValue('style', between);
    at = tag.lastIndex;
    const [, closing, name, body, selfClosing] = m;
    const lower = name.toLowerCase();
    if (!ELEMENTS.has(lower)) throw new Error(`不能用元素 <${name}>`);
    if (closing) {
      if (body.trim() || selfClosing) throw new Error(`</${name}> 写得不对`);
      if (stack.pop() !== lower) throw new Error(`</${name}> 没有配对`);
      continue;
    }
    const attributes = checkTag(body, name);
    if (!stack.length) {
      if (lower !== 'svg') throw new Error('最外层必须是 <svg>');
      root = attributes;
    } else if (lower === 'svg') throw new Error('不能在 <svg> 里再套 <svg>');
    if (!['svg', 'g', 'defs', 'title', 'desc', 'style'].includes(lower)) shapes++;
    if (!selfClosing) stack.push(lower);
  }
  if (svg.slice(at).trim() || stack.length) throw new Error('有标签没有闭合');
  if (!shapes) throw new Error('图里什么都没画');
  // 没有自己画背景时，放在白纸上，不然深色线条在黑底界面上看不见；没写尺寸的图在页面里会缩成一个点
  const extra = [root.has('width') ? '' : ' width="800"', root.has('style') ? '' : ' style="background:#fff"'].join('');
  return svg.replace(/<svg/i, `<svg${extra}`);
}

module.exports = { cleanSvg };

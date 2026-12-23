// 设置里手动写的提示词：原样接在它的提示词后面（聊天和自己的时间都带着）。空着就什么也不加。
'use strict';

const MAX_CHARS = 4000;
let text = '';

function set(value) {
  text = String(value || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_CHARS);
  return text;
}
const get = () => text;
const block = () => (text ? `\n\n另外写给你的提示（对方在设置里写的）：\n${text}` : '');

module.exports = { MAX_CHARS, set, get, block };

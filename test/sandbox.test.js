'use strict';
// 跑代码的沙盒在桌面版（Electron 自带 Node）里的启动环境：子进程必须按 Node 跑。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { childEnv } = require('../src/sandbox');

test('沙盒环境：桌面版里带 ELECTRON_RUN_AS_NODE，普通 Node 不带；Windows 只保留 SystemRoot', () => {
  const win = childEnv('win32', { SystemRoot: 'C:\\Windows', DEEPSEEK_API_KEY: 'secret' }, true);
  assert.equal(win.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(win.SystemRoot, 'C:\\Windows');
  assert.equal(win.DEEPSEEK_API_KEY, undefined, '沙盒子进程不能继承密钥');
  assert.deepEqual(Object.keys(win).sort(), ['ELECTRON_RUN_AS_NODE', 'SystemRoot']);
  // 普通 Node 下不额外带这个变量
  const plain = childEnv('win32', { SystemRoot: 'C:\\Windows' }, false);
  assert.equal(plain.ELECTRON_RUN_AS_NODE, undefined);
  // 父进程本来就在 ELECTRON_RUN_AS_NODE 里跑时也保留
  assert.equal(childEnv('linux', { ELECTRON_RUN_AS_NODE: '1' }, false).ELECTRON_RUN_AS_NODE, '1');
  assert.equal(childEnv('linux', {}, false).ELECTRON_RUN_AS_NODE, undefined);
});

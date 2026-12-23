'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { complete, toolResults, imageMessage } = require('../src/llm');

function fakeResponses(replies) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(replies.shift()));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, base: `http://127.0.0.1:${server.address().port}/v1` })));
}

test('Responses 接口：发到 /responses，工具调用来回翻得对', async () => {
  const { server, seen, base } = await fakeResponses([
    { output: [{ type: 'reasoning', summary: [] }, { type: 'function_call', call_id: 'call_1', name: 'recall', arguments: '{"query":"猫"}' }], usage: { input_tokens: 10, output_tokens: 3, input_tokens_details: { cached_tokens: 4 } } },
    { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '想起来了，' }, { type: 'output_text', text: '是那只猫。' }] }] },
  ]);
  try {
    const cfg = { format: 'responses', baseUrl: base, apiKey: 'k', model: 'm' };
    const tools = [{ name: 'recall', description: '回想', parameters: { type: 'object', properties: { query: { type: 'string' } } } }];
    const messages = [{ role: 'user', content: '还记得那只猫吗' }];
    const first = await complete({ cfg, system: '你是它', messages, tools });
    assert.deepStrictEqual(first.calls, [{ id: 'call_1', name: 'recall', args: { query: '猫' } }]);
    assert.strictEqual(seen[0].url, '/v1/responses');
    assert.strictEqual(seen[0].auth, 'Bearer k');
    assert.strictEqual(seen[0].body.instructions, '你是它');
    assert.strictEqual(seen[0].body.store, false);
    assert.deepStrictEqual(seen[0].body.tools[0], { type: 'function', name: 'recall', description: '回想', parameters: tools[0].parameters });
    assert.deepStrictEqual(seen[0].body.input, [{ role: 'user', content: '还记得那只猫吗' }]);

    messages.push(first.assistant, ...toolResults(cfg, [{ id: 'call_1', content: '{"memories":[]}' }]));
    const second = await complete({ cfg, system: '你是它', messages, tools });
    assert.strictEqual(second.text, '想起来了，是那只猫。');
    assert.deepStrictEqual(seen[1].body.input.slice(1), [
      { type: 'function_call', call_id: 'call_1', name: 'recall', arguments: '{"query":"猫"}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"memories":[]}' },
    ]);
  } finally { server.close(); }
});

test('Responses 接口：图片、旧的 assistant 文字也翻过去；地址填到 /responses 也行', async () => {
  const { server, seen, base } = await fakeResponses([{ output: [{ type: 'message', content: [{ type: 'output_text', text: '一只猫' }] }] }]);
  try {
    const cfg = { format: 'responses', baseUrl: `${base}/responses`, apiKey: '', model: 'm' };
    const messages = [{ role: 'assistant', content: '你好' }, imageMessage(cfg, 'image/png', 'QUJD', '这是什么')];
    const r = await complete({ cfg, system: 's', messages });
    assert.strictEqual(r.text, '一只猫');
    assert.strictEqual(seen[0].url, '/v1/responses');
    assert.deepStrictEqual(seen[0].body.input, [
      { role: 'assistant', content: '你好' },
      { role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,QUJD' }, { type: 'input_text', text: '这是什么' }] },
    ]);
    assert.strictEqual(seen[0].body.tools, undefined);
  } finally { server.close(); }
});

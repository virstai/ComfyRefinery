'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http   = require('http');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

// The skill text has to reach the LLM on the very first prompt of a new model,
// and with "Learn from results" off.

let tmpDir, server, received;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ii-skill-ctx-'));
  process.env.SKILLS_DIR = path.join(tmpDir, 'skills');
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      received = JSON.parse(body).messages;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '1girl' } }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise(r => server.listen(0, r));
});

after(async () => {
  await new Promise(r => server.close(r));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.SKILLS_DIR;
});

const skills   = require('../../../src/services/skills');
const generate = require('../../../src/steps/generate');

async function systemPrompt(id, extra = {}) {
  const cfg = { llmProvider: 'openai', llmModel: 'm', llmBaseUrl: `http://127.0.0.1:${server.address().port}/v1`, ...extra };
  const modelConfig = { id, label: id, architecture: 'anima', unetName: 'a.safetensors' };
  await generate.prepare({ type: 'generate', modelId: id }, { userPrompt: 'a knight', modelConfig, skillId: id, cfg }, []);
  return received[0].content;
}

test('first prompt of a new model includes the built-in default skill', async () => {
  assert.ok((await systemPrompt('fresh')).includes(skills.getDefaultSkill('anima')));
});

test('with learning off the default is used, not a learned version', async () => {
  skills.record('learned', 'L', 'anima', 'ACCEPT');
  skills.setSkill('learned', 'Learned text.');
  assert.ok((await systemPrompt('learned')).includes('Learned text.'));
  const off = await systemPrompt('learned', { skillRefinement: false });
  assert.ok(off.includes(skills.getDefaultSkill('anima')));
  assert.ok(!off.includes('Learned text.'));
});

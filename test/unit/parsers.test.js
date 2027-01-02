'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { parseReview, parsePromptResponse, REVIEW_FORMAT } = require('../../src/lib/parsers');

test('parsePromptResponse returns trimmed raw text', () => {
  assert.equal(parsePromptResponse('  a cat on the moon  '), 'a cat on the moon');
});

test('parsePromptResponse preserves multi-line prompts', () => {
  const raw = 'masterpiece, best quality\nhigh resolution, detailed';
  assert.equal(parsePromptResponse(raw), raw);
});

test('parseReview extracts ACCEPT verdict', () => {
  const { verdict } = parseReview('Looks great.\nVERDICT: ACCEPT\nDIAGNOSIS: composition is solid');
  assert.equal(verdict, 'ACCEPT');
});

test('parseReview extracts REJECT verdict', () => {
  const { verdict } = parseReview('Missing elements.\nVERDICT: REJECT\nDIAGNOSIS: subject not visible');
  assert.equal(verdict, 'REJECT');
});

test('parseReview is case-insensitive for verdict', () => {
  const { verdict } = parseReview('verdict: accept\ndiagnosis: fine');
  assert.equal(verdict, 'ACCEPT');
});

test('parseReview extracts diagnosis text', () => {
  const { diagnosis } = parseReview('VERDICT: REJECT\nDIAGNOSIS: wrong colour palette');
  assert.equal(diagnosis, 'wrong colour palette');
});

test('parseReview defaults to REJECT when verdict is missing', () => {
  const { verdict } = parseReview('This image looks fine overall.');
  assert.equal(verdict, 'REJECT');
});

test('parseReview uses the answer as diagnosis when there is no verdict', () => {
  const r = parseReview('The hands are wrong.');
  assert.equal(r.diagnosis, 'The hands are wrong.');
  assert.equal(r.readable, false);
});

test('parseReview without a DIAGNOSIS line says so', () => {
  assert.deepEqual(parseReview('VERDICT: ACCEPT'), { verdict: 'ACCEPT', diagnosis: 'no reason given', readable: true, text: 'VERDICT: ACCEPT' });
});

test('parseReview ignores repeated instructions and reads the real verdict', () => {
  const r = parseReview(`${REVIEW_FORMAT}\n\nThe left hand is broken.\nVERDICT: REJECT\nDIAGNOSIS: broken hand`);
  assert.deepEqual(r, { verdict: 'REJECT', diagnosis: 'broken hand', readable: true, text: 'The left hand is broken.\nVERDICT: REJECT\nDIAGNOSIS: broken hand' });
});

test('parseReview does not read a verdict from instructions alone', () => {
  for (const echo of [REVIEW_FORMAT, '**VERDICT:** ACCEPT or REJECT\n**DIAGNOSIS:** one sentence on the main issue', 'VERDICT: [ACCEPT/REJECT]']) {
    const r = parseReview(echo);
    assert.equal(r.readable, false, echo);
    assert.equal(r.verdict, 'REJECT');
    assert.equal(r.diagnosis, 'the reviewer gave no usable answer');
  }
});

test('parseReview drops lines copied from the given instructions', () => {
  const r = parseReview('- Write Danbooru tags only.\nLooks right.\nVERDICT: ACCEPT\nDIAGNOSIS: looks good', 'Write Danbooru tags only.');
  assert.ok(!r.text.includes('Danbooru'));
  assert.equal(r.verdict, 'ACCEPT');
});

test('parseReview reads markdown and ignores reasoning', () => {
  const r = parseReview('<think>Maybe VERDICT: REJECT?</think>\n**VERDICT:** ACCEPT\n**DIAGNOSIS:** looks good**');
  assert.equal(r.verdict, 'ACCEPT');
  assert.equal(r.diagnosis, 'looks good');
});

test('reasoning never ends up in a prompt', () => {
  assert.equal(parsePromptResponse('<think>hmm</think>\na cat'), 'a cat');
  assert.equal(parsePromptResponse('hmm, tags then</think>a cat'), 'a cat');
  assert.equal(parsePromptResponse('<think>cut off'), '');
});

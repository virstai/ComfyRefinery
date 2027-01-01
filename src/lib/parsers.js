'use strict';

// Some local models write their reasoning into the answer. Drops it, including a
// block whose opening tag was part of the chat template, or that never closed.
function stripThinking(raw) {
  let text = String(raw ?? '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
  text = text.split(/<\/think(?:ing)?>/i).pop();
  return text.split(/<think(?:ing)?>/i)[0].trim();
}

function parsePromptResponse(raw) {
  return stripThinking(raw);
}

// How a reviewer has to end its answer. parseReview reads this format.
const REVIEW_FORMAT =
  `You must always end your response with exactly these two lines — no exceptions:\n` +
  `VERDICT: ACCEPT or REJECT\n` +
  `DIAGNOSIS: one sentence on the main issue (or "looks good")\n` +
  `Fill them in with your own verdict and never repeat these instructions.`;

const VERDICT_LINE   = /VERDICT[\s*_]*:[\s*_"'`[<]*(ACCEPT|REJECT)(?:ED)?\b/i;
const DIAGNOSIS_LINE = /DIAGNOSIS[\s*_]*:[\s*_]*(.*\S)/i;
const TEMPLATE_LINES = [
  /VERDICT[\s*_]*:\W*ACCEPT\W+(?:or\W+)?REJECT/i,
  /DIAGNOSIS[\s*_]*:\W*one sentence/i,
];

const bare = line => line.replace(/^[\s>*_#-]+|[\s*_]+$/g, '');

// Reads a reviewer's answer. Models sometimes repeat their instructions before (or
// instead of) answering, so lines copied from `instructions` are ignored and the last
// verdict counts. `readable` is false when there was no verdict to read; that is
// treated as a rejection. `text` is the answer without reasoning and copied lines.
function parseReview(raw, instructions = '') {
  const copied = new Set(`${REVIEW_FORMAT}\n${instructions}`.split('\n').map(bare).filter(Boolean));
  const lines  = stripThinking(raw).split('\n')
    .filter(l => !copied.has(bare(l)) && !TEMPLATE_LINES.some(re => re.test(l)));
  const text = lines.join('\n').trim();

  const verdictLine = lines.findLast(l => VERDICT_LINE.test(l));
  const rest        = verdictLine ? lines.slice(lines.lastIndexOf(verdictLine)).join('\n') : text;
  const diagnosis   = (rest.match(DIAGNOSIS_LINE) ?? text.match(DIAGNOSIS_LINE))?.[1].replace(/[\s*_]+$/, '');
  return {
    verdict:   verdictLine ? verdictLine.match(VERDICT_LINE)[1].toUpperCase() : 'REJECT',
    diagnosis: diagnosis || (verdictLine ? 'no reason given' : text || 'the reviewer gave no usable answer'),
    readable:  !!verdictLine,
    text,
  };
}

module.exports = { parsePromptResponse, parseReview, stripThinking, REVIEW_FORMAT };

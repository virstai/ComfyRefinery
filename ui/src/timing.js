// Times of a step or session, added up from its iterations. Each iteration carries
// { prompt?, pose?, generate?, review?, switching?, total } in milliseconds.

export function formatMs(ms) {
  if (ms < 9950) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// `now` adds the time so far of an iteration that is still running.
export function sumTimings(iterations, now = null) {
  const sum = { total: 0, llm: 0, image: 0, switching: 0 };
  for (const it of iterations) {
    const t = it.timings;
    if (t) {
      sum.total     += t.total ?? 0;
      sum.llm       += (t.prompt ?? 0) + (t.review ?? 0);
      sum.image     += (t.pose ?? 0) + (t.generate ?? 0);
      sum.switching += t.switching ?? 0;
    } else if (now && it.startedAt && !it.verdict) {
      sum.total += Math.max(0, now - it.startedAt);
    }
  }
  return sum;
}

// "1m 12s · LLM 14s · ComfyUI 58s"
export function timingText({ total, llm, image, switching }) {
  if (!total) return '';
  const parts = [formatMs(total)];
  if (llm)               parts.push(`LLM ${formatMs(llm)}`);
  if (image)             parts.push(`ComfyUI ${formatMs(image)}`);
  if (switching >= 1000) parts.push(`switching ${formatMs(switching)}`);
  return parts.join(' · ');
}

export function timingRows(t) {
  return [
    ['LLM: prompt',       t.prompt],
    ['ComfyUI: pose',     t.pose],
    ['ComfyUI: render',   t.generate],
    ['LLM: review',       t.review],
    ['Switching models',  t.switching >= 100 ? t.switching : 0],
    ['Total',             t.total],
  ].filter(([, ms]) => ms).map(([label, ms]) => ({ label, time: formatMs(ms) }));
}

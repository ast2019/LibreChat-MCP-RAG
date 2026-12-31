/**
 * Checks on the server that the «داخلی» model answers WITHOUT thinking through the same request
 * the chat sends (`reasoning_effort: "none"` on Ollama's OpenAI-compatible /v1 endpoint), and
 * times a short answer. Run it from /app in the api container (or any container on the same
 * network as `ollama`):
 *
 *   node config/check-local-thinking.js            # hivegpt-local
 *   node config/check-local-thinking.js hivegpt-uncensored
 *
 * Environment: OLLAMA_URL (default http://ollama:11434), LOCAL_CHECK_TIMEOUT_MS (default 600000,
 * the first call loads the model from disk).
 * Exit code: 0 thinking is off, 1 the model still thinks, 2 Ollama or the model was unreachable.
 */

const PROMPT = 'Reply with the single word: OK';

const trimUrl = (url) => String(url).replace(/\/+$/, '');

/** True when an Ollama /v1 chat answer carries a reasoning phase. */
function thinkingIn(payload) {
  const message = payload?.choices?.[0]?.message ?? {};
  const reasoning = [message.reasoning, message.reasoning_content].find(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
  const content = typeof message.content === 'string' ? message.content : '';
  const tokens = payload?.usage?.completion_tokens_details?.reasoning_tokens;
  return {
    field: reasoning != null,
    inContent: /<\/?think>/i.test(content),
    tokens: typeof tokens === 'number' ? tokens : 0,
    completionTokens: payload?.usage?.completion_tokens ?? null,
  };
}

async function post(fetchImpl, url, body, timeoutMs) {
  const started = Date.now();
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ollama' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const ms = Date.now() - started;
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return { payload: await response.json(), ms };
}

/**
 * Asks the model one short question twice: as the chat does (`reasoning_effort: "none"`) and
 * with no thinking setting at all, so the report shows what the setting changes.
 * @returns {Promise<{ verdict: 'off' | 'on' | 'unreachable', details: object }>}
 */
async function checkLocalThinking({
  baseURL = process.env.OLLAMA_URL || 'http://ollama:11434',
  model = 'hivegpt-local',
  fetchImpl = fetch,
  timeoutMs = Number(process.env.LOCAL_CHECK_TIMEOUT_MS) || 600_000,
} = {}) {
  const root = trimUrl(baseURL);
  const details = { model };
  try {
    const shown = await post(fetchImpl, `${root}/api/show`, { model }, timeoutMs);
    details.capabilities = shown.payload?.capabilities ?? null;
    details.thinking = shown.payload?.thinking ?? null;
    const chat = (extra) =>
      post(
        fetchImpl,
        `${root}/v1/chat/completions`,
        {
          model,
          messages: [{ role: 'user', content: PROMPT }],
          stream: false,
          max_tokens: 256,
          ...extra,
        },
        timeoutMs,
      );
    const off = await chat({ reasoning_effort: 'none' });
    details.withNone = { ms: off.ms, ...thinkingIn(off.payload) };
    const baseline = await chat({});
    details.withoutSetting = { ms: baseline.ms, ...thinkingIn(baseline.payload) };
    const on = details.withNone.field || details.withNone.inContent || details.withNone.tokens > 0;
    return { verdict: on ? 'on' : 'off', details };
  } catch (error) {
    details.error = error instanceof Error ? error.message : String(error);
    return { verdict: 'unreachable', details };
  }
}

/** The report lines for a result, in plain words. */
function describe({ verdict, details }) {
  const lines = [`model: ${details.model}`];
  if (verdict === 'unreachable') {
    lines.push(`UNREACHABLE: ${details.error}`);
    lines.push(
      'Is the ollama container up and the model built? (docker logs of the ollama service)',
    );
    return lines;
  }
  lines.push(`capabilities: ${JSON.stringify(details.capabilities)}`);
  lines.push(`thinking metadata: ${JSON.stringify(details.thinking)}`);
  for (const [label, run] of [
    ['with reasoning_effort none (what the chat sends)', details.withNone],
    ['with no setting', details.withoutSetting],
  ]) {
    lines.push(
      `${label}: ${run.ms} ms, reasoning field: ${run.field}, <think> in text: ${run.inContent}, reasoning tokens: ${run.tokens}, completion tokens: ${run.completionTokens}`,
    );
  }
  lines.push(
    verdict === 'off'
      ? 'RESULT: thinking is OFF for the chat request.'
      : 'RESULT: the model STILL THINKS with reasoning_effort none. Update Ollama or use a build of the model whose template honors think=false.',
  );
  return lines;
}

module.exports = { checkLocalThinking, describe, thinkingIn };

if (require.main === module) {
  checkLocalThinking({ model: process.argv[2] || 'hivegpt-local' }).then((result) => {
    for (const line of describe(result)) {
      console.log(line);
    }
    process.exit(result.verdict === 'off' ? 0 : result.verdict === 'on' ? 1 : 2);
  });
}

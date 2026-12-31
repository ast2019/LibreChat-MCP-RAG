const { checkLocalThinking, describe: describeResult } = require('../check-local-thinking');

/** A fake Ollama: /api/show and /v1/chat/completions, thinking unless `reasoning_effort` is none. */
function fakeOllama({
  honorsNone = true,
  show = { capabilities: ['completion', 'thinking'] },
} = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.endsWith('/api/show')) {
      return Response.json(show);
    }
    const thinks = body.reasoning_effort !== 'none' || !honorsNone;
    return Response.json({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'OK',
            ...(thinks ? { reasoning: 'Let me think about the word OK first...' } : {}),
          },
        },
      ],
      usage: { completion_tokens: thinks ? 120 : 2 },
    });
  };
  return { fetchImpl, calls };
}

describe('check-local-thinking', () => {
  it('reports thinking OFF when Ollama honors reasoning_effort none, and shows what the setting changes', async () => {
    const { fetchImpl, calls } = fakeOllama();
    const result = await checkLocalThinking({ baseURL: 'http://ollama:11434/', fetchImpl });
    expect(result.verdict).toBe('off');
    expect(result.details.withNone.field).toBe(false);
    expect(result.details.withoutSetting.field).toBe(true);
    const chat = calls.filter((call) => call.url === 'http://ollama:11434/v1/chat/completions');
    expect(chat).toHaveLength(2);
    expect(chat[0].body).toMatchObject({ model: 'hivegpt-local', reasoning_effort: 'none' });
    expect(chat[1].body).not.toHaveProperty('reasoning_effort');
    expect(describeResult(result).join('\n')).toContain('thinking is OFF');
  });

  it('reports ON when the model still returns a reasoning phase for reasoning_effort none', async () => {
    const { fetchImpl } = fakeOllama({ honorsNone: false });
    const result = await checkLocalThinking({ fetchImpl });
    expect(result.verdict).toBe('on');
    expect(describeResult(result).join('\n')).toContain('STILL THINKS');
  });

  it('catches a <think> block left in the text', async () => {
    const fetchImpl = async (url) =>
      url.endsWith('/api/show')
        ? Response.json({})
        : Response.json({ choices: [{ message: { content: '<think>hmm</think>OK' } }] });
    expect((await checkLocalThinking({ fetchImpl })).verdict).toBe('on');
  });

  it('reports unreachable instead of throwing when Ollama is down or the model is missing', async () => {
    const down = await checkLocalThinking({
      fetchImpl: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    });
    expect(down.verdict).toBe('unreachable');
    const missing = await checkLocalThinking({
      fetchImpl: async () => new Response('{}', { status: 404 }),
    });
    expect(missing.verdict).toBe('unreachable');
    expect(missing.details.error).toContain('404');
  });
});

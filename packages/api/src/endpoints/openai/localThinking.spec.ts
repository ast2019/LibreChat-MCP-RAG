import fs from 'fs';
import path from 'path';
import { load } from 'js-yaml';
import { Providers, initializeModel } from '@librechat/agents';
import type { OpenAIConfiguration } from '~/types';
import { getOpenAIConfig } from './config';

/**
 * The «داخلی» chat runs `hivegpt-local` on the `Local` endpoint of config/librechat.saas.yaml.
 * Thinking must be off there, so the request that reaches Ollama's OpenAI-compatible
 * `/v1/chat/completions` has to carry `reasoning_effort: "none"` (Ollama maps it to think=false).
 * This builds the model from the real yaml and reads the body it sends.
 */
type Endpoint = {
  name: string;
  baseURL: string;
  apiKey: string;
  models: { default: string[] };
  addParams?: Record<string, unknown>;
};

const yaml = load(
  fs.readFileSync(path.resolve(__dirname, '../../../../../config/librechat.saas.yaml'), 'utf8'),
) as { endpoints: { custom: Endpoint[] }; modelSpecs: { list: Array<Record<string, any>> } };

const endpoint = (name: string): Endpoint => {
  const found = yaml.endpoints.custom.find((item) => item.name === name);
  if (!found) {
    throw new Error(`endpoint ${name} is not in librechat.saas.yaml`);
  }
  return found;
};

/** Sends one chat turn to the endpoint's model and returns the JSON body the server would get. */
async function requestBody(target: Endpoint): Promise<{ url: string; body: Record<string, any> }> {
  const sent: Array<{ url: string; body: Record<string, any> }> = [];
  const fetch: NonNullable<NonNullable<OpenAIConfiguration>['fetch']> = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return Response.json({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      model: target.models.default[0],
      choices: [
        { index: 0, message: { role: 'assistant', content: 'سلام' }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
    });
  };
  const { llmConfig, configOptions } = getOpenAIConfig(
    target.apiKey,
    {
      streaming: false,
      reverseProxyUrl: target.baseURL,
      modelOptions: { model: target.models.default[0] },
      ...(target.addParams ? { addParams: target.addParams } : {}),
    },
    target.name,
  );
  const model = initializeModel({
    provider: Providers.OPENAI,
    clientOptions: {
      ...llmConfig,
      verbosity: undefined,
      configuration: { ...configOptions, fetch },
    },
  });
  await model.invoke('سلام');
  expect(sent).toHaveLength(1);
  return sent[0];
}

describe('local model thinking (config/librechat.saas.yaml)', () => {
  it('sends reasoning_effort "none" to Ollama for the lightweight local chat', async () => {
    const { url, body } = await requestBody(endpoint('Local'));
    expect(url).toBe('http://ollama:11434/v1/chat/completions');
    expect(body.model).toBe('hivegpt-local');
    expect(body.reasoning_effort).toBe('none');
    expect(body).not.toHaveProperty('reasoning');
  });

  it('keeps the thinking admin spec free to think (no reasoning_effort sent)', async () => {
    const { body } = await requestBody(endpoint('LocalUncensoredThink'));
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('points the only user-facing local spec at the endpoint that has thinking off', () => {
    const local = yaml.modelSpecs.list.filter((spec) => spec.preset?.endpoint === 'Local');
    expect(local.map((spec) => spec.name)).toEqual(['local']);
    expect(local[0].adminOnly).toBeUndefined();
    expect(endpoint('Local').addParams).toEqual({ reasoning_effort: 'none' });
  });

  it('keeps every spec that reaches a local model on a local endpoint, none of them in the clip wizard', () => {
    const localSpecs = yaml.modelSpecs.list.filter((spec) =>
      /^Local/.test(String(spec.preset?.endpoint)),
    );
    expect(localSpecs.length).toBeGreaterThan(0);
    for (const spec of localSpecs) {
      expect(spec.privacy).toBe('local');
    }
  });
});

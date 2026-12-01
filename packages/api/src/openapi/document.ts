import { securitySchemes, componentSchemas, componentSchemaOverrides, contracts } from './registry';
import { buildOpenApiDocument } from './adapter';

/** Stable document version, independent of the package version, so the artifact does not churn. */
const DOCUMENT_VERSION = '0.1.0';

/** How to call the translation model; shown at the top of `/api/docs`. */
const TRANSLATION_GUIDE = [
  '## Translation model (`local-translate`)',
  '',
  "`local-translate` runs on HiveGPT's own servers and only translates. It is listed by `GET /models` for the accounts that may use it; others get `404 model_not_found`.",
  '',
  'Send each text as a new `POST /chat/completions` request with exactly one `user` message in this format. Two blank lines separate the instructions from the text:',
  '',
  '```text',
  'You are a professional {SOURCE_LANG} ({SOURCE_CODE}) to {TARGET_LANG} ({TARGET_CODE}) translator. Your goal is to accurately convey the meaning and nuances of the original {SOURCE_LANG} text while adhering to {TARGET_LANG} grammar, vocabulary, and cultural sensitivities.',
  'Produce only the {TARGET_LANG} translation, without any additional explanations or commentary. Please translate the following {SOURCE_LANG} text into {TARGET_LANG}:',
  '',
  '',
  '{TEXT}',
  '```',
  '',
  'Example (English to Persian):',
  '',
  '```bash',
  'curl <site>/api/agents/v1/chat/completions \\',
  '  -H "Authorization: Bearer $HIVEGPT_API_KEY" \\',
  '  -H "Content-Type: application/json" \\',
  '  -d \'{"model": "local-translate", "messages": [{"role": "user", "content": "You are a professional English (en) to Persian (fa) translator. Your goal is to accurately convey the meaning and nuances of the original English text while adhering to Persian grammar, vocabulary, and cultural sensitivities.\\nProduce only the Persian translation, without any additional explanations or commentary. Please translate the following English text into Persian:\\n\\n\\nHello, how are you?"}]}\'',
  '```',
  '',
  "- The reply's `message.content` is the translation only. `stream: true` works as for any model.",
  '- It does not answer questions or chat: a question is translated, not answered. Use another model for that.',
  '- Do not send a `system` message, `tools`, `conversation_id` or earlier turns. Earlier turns reach the model and break the format.',
  '- Languages: the English name plus a language code, e.g. Persian (fa), English (en), Arabic (ar), Turkish (tr), German (de), French (fr), Spanish (es), Russian (ru), Chinese (zh-Hans), Japanese (ja). About 55 languages are supported.',
  '- The instructions, the text and the translation share about 8,000 tokens; split long texts. The first request after another local model was used can take tens of seconds while the model loads.',
  '- Usage is charged like other local models.',
].join('\n');
/** Build the OpenAPI 3.1 document for the public model, event, agent and skill endpoints. */
export function buildAgentsOpenApiDocument(): Record<string, unknown> {
  return buildOpenApiDocument({
    info: {
      title: 'HiveGPT Agents API',
      version: DOCUMENT_VERSION,
      description: `Call HiveGPT models with an API key: OpenAI-compatible \`/models\` and \`/chat/completions\` (with caller-executed tools, for coding clients), Open Responses \`/responses\`, and agent events. The agent and skill management endpoints use an OIDC token. Base URL: \`<site>/api/agents/v1\`.\n\n${TRANSLATION_GUIDE}`,
    },
    servers: [
      {
        url: 'agents/v1',
        description:
          'Relative to where this document is served (`/api/openapi.json`), so it resolves under any deployment base path.',
      },
    ],
    securitySchemes,
    componentSchemas,
    componentSchemaOverrides,
    contracts,
  });
}

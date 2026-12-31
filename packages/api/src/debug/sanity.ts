type Env = Readonly<Record<string, string | undefined>>;

/**
 * The environment each feature needs on the api service. `all`: every variable; `any`: at
 * least one. Names only: a value is never read past "set or not".
 */
const FEATURES: Array<{
  feature: string;
  mode: 'all' | 'any';
  vars: string[];
  /** Missing means the feature is simply off, not broken */
  optional?: boolean;
}> = [
  {
    feature: 'core',
    mode: 'all',
    vars: [
      'MONGO_URI',
      'JWT_SECRET',
      'JWT_REFRESH_SECRET',
      'CREDS_KEY',
      'CREDS_IV',
      'DOMAIN_CLIENT',
      'DOMAIN_SERVER',
    ],
  },
  { feature: 'hosted_models', mode: 'all', vars: ['OPENROUTER_KEY'] },
  {
    feature: 'conversation_search',
    mode: 'all',
    vars: ['MEILI_HOST', 'MEILI_MASTER_KEY'],
    optional: true,
  },
  { feature: 'file_search', mode: 'all', vars: ['RAG_API_URL'], optional: true },
  {
    feature: 'web_search',
    mode: 'any',
    vars: ['SEARXNG_INSTANCE_URL', 'SERPER_API_KEY', 'SERPAPI_API_KEY', 'TAVILY_API_KEY'],
  },
  {
    feature: 'browser',
    mode: 'all',
    vars: ['BROWSER_SERVICE_URL', 'BROWSER_SERVICE_TOKEN'],
    optional: true,
  },
  {
    feature: 'clip_storyboard',
    mode: 'all',
    vars: ['REMOTION_SERVICE_URL', 'REMOTION_SERVICE_TOKEN'],
    optional: true,
  },
  {
    feature: 'clip_effects',
    mode: 'all',
    vars: ['HYPERFRAMES_SERVICE_URL', 'HYPERFRAMES_SERVICE_TOKEN'],
    optional: true,
  },
  {
    feature: 'studio_voices',
    mode: 'all',
    vars: ['VOICES_SERVICE_URL', 'VOICES_SERVICE_TOKEN'],
    optional: true,
  },
  {
    feature: 'stock_images',
    mode: 'any',
    vars: ['PEXELS_API_KEY', 'UNSPLASH_ACCESS_KEY', 'PIXABAY_API_KEY'],
    optional: true,
  },
  { feature: 'site_mcp', mode: 'all', vars: ['SITE_MCP_TOKEN'], optional: true },
  {
    feature: 'code',
    mode: 'all',
    vars: ['LIBRECHAT_CODE_BRIDGE_BASEURL', 'CODE_BRIDGE_ADMIN_TOKEN'],
    optional: true,
  },
  {
    feature: 'phone_login',
    mode: 'all',
    vars: ['KAVENEGAR_API_KEY', 'KAVENEGAR_TEMPLATE'],
    optional: true,
  },
  {
    feature: 'payments',
    mode: 'any',
    vars: ['ZARINPAL_MERCHANT_ID', 'IDPAY_API_KEY'],
    optional: true,
  },
  {
    feature: 'openid',
    mode: 'all',
    vars: ['OPENID_ISSUER', 'OPENID_CLIENT_ID', 'OPENID_CLIENT_SECRET', 'OPENID_SESSION_SECRET'],
    optional: true,
  },
  {
    feature: 'email',
    mode: 'all',
    vars: ['EMAIL_USERNAME', 'EMAIL_PASSWORD', 'EMAIL_FROM'],
    optional: true,
  },
  {
    feature: 'higgsfield',
    mode: 'all',
    vars: ['HIGGSFIELD_API_KEY_ID', 'HIGGSFIELD_API_KEY_SECRET'],
    optional: true,
  },
];

export interface ConfigSanityRow {
  feature: string;
  /** `ok`; `off`: an optional feature with nothing set; `partial`: some set, some missing; `missing` */
  status: 'ok' | 'off' | 'partial' | 'missing';
  missing: string[];
}

/** Which features have their environment, by variable name only. */
export function checkConfigSanity(env: Env = process.env): ConfigSanityRow[] {
  const isSet = (name: string) => typeof env[name] === 'string' && env[name]!.trim() !== '';
  return FEATURES.map(({ feature, mode, vars, optional }) => {
    const missing = vars.filter((name) => !isSet(name));
    const setCount = vars.length - missing.length;
    let status: ConfigSanityRow['status'];
    if (mode === 'any') {
      const none = optional ? 'off' : 'missing';
      status = setCount > 0 ? 'ok' : none;
    } else if (missing.length === 0) {
      status = 'ok';
    } else if (setCount === 0) {
      status = optional ? 'off' : 'missing';
    } else {
      status = 'partial';
    }
    return { feature, status, missing: status === 'ok' || status === 'off' ? [] : missing };
  });
}

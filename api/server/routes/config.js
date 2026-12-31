const express = require('express');
const {
  isEnabled,
  resolveEmailChangeSettings,
  checkEmailConfig,
  getBalanceConfig,
  getCloudFrontConfig,
  getAppConfigOptionsFromUser,
  resolveBuildInfo,
  resolveAppReleaseInfo,
  resolveTitleTiming,
  getConversationTitleCapabilities,
  sanitizeModelSpecs,
  excludeHiddenModelSpecs,
  isFileSnapshotEnabled,
  getEndpointsDropParamsMap,
  resolveCodeEnvironmentDecisionVersion,
  isPasskeyEnabled,
  buildPreLoginInterface,
  resolveMaxPasskeysPerUser,
  resolveCodeEnvironmentMoveCapabilities,
  resolveCodeWorkspaceInheritanceCapability,
  resolveCodeEnvironmentTransitionVersion,
  loadConversationListLimits,
  resolvePullRequestCapabilities,
  resolvePreLoginAppConfig,
  withSafePolicyLinks,
  getSharedCurrencyRates,
  getPaymentsStartupConfig,
  getPublicPacks,
  getReferralStartupConfig,
  getOfficeStartupConfig,
  getClipStartupConfig,
  getBrowserStartupConfig,
  getHermesStartupConfig,
  getPhoneLoginStartupFlags,
  syncUserTimePackFromBalance,
  applyGrantedTimePackToUser,
} = require('@librechat/api');
const {
  SystemRoles,
  DEFAULT_MCP_APP_CSP_LIMITS,
  EModelEndpoint,
  defaultSocialLogins,
  resolveMCPAppsPolicy,
} = require('librechat-data-provider');
const { logger, SystemCapabilities } = require('@librechat/data-schemas');
const { hasCapability } = require('~/server/middleware/roles/capabilities');
const { getLdapConfig } = require('~/server/services/Config/ldap');
const { getRumConfig } = require('~/server/services/Config/rum');
const { getAppConfig } = require('~/server/services/Config/app');
const db = require('~/models');

const router = express.Router();
const emailLoginEnabled =
  process.env.ALLOW_EMAIL_LOGIN === undefined || isEnabled(process.env.ALLOW_EMAIL_LOGIN);
const passwordResetEnabled = isEnabled(process.env.ALLOW_PASSWORD_RESET);

const sharedLinksEnabled =
  process.env.ALLOW_SHARED_LINKS === undefined || isEnabled(process.env.ALLOW_SHARED_LINKS);

const publicSharedLinksEnabled =
  sharedLinksEnabled && isEnabled(process.env.ALLOW_SHARED_LINKS_PUBLIC);

/** Live exchange rates for `interface.currency.live`; one cache for the process, shared with
 *  the startup warm-up. Never waits on the source: a cold cache answers with the yaml rate. */
const currencyRates = getSharedCurrencyRates();

const sharePointFilePickerEnabled = isEnabled(process.env.ENABLE_SHAREPOINT_FILEPICKER);
const openidReuseTokens = isEnabled(process.env.OPENID_REUSE_TOKENS);

/**
 * Resolve build metadata eagerly at module load so the first `/api/config`
 * request does not pay the cost of `execFileSync('git', ...)` on the hot path.
 * The resolver caches its result after the first call.
 */
resolveBuildInfo();
resolveAppReleaseInfo();

function isBirthday() {
  const today = new Date();
  return today.getMonth() === 1 && today.getDate() === 11;
}

/**
 * Pre-login fields rendered by the unauthenticated login, registration, password-reset,
 * and email-verification pages. Any field added here is readable by anonymous callers
 * of `GET /api/config`, so keep this set strictly to what those pages need.
 *
 * See client consumers under `client/src/components/Auth/` and `client/src/routes/Layouts/Startup.tsx`.
 */
function buildPreLoginPayload() {
  const isOpenIdEnabled =
    !!process.env.OPENID_CLIENT_ID &&
    (isEnabled(process.env.OPENID_USE_PKCE) || !!process.env.OPENID_CLIENT_SECRET?.trim()) &&
    !!process.env.OPENID_ISSUER &&
    !!process.env.OPENID_SESSION_SECRET;

  const isSamlEnabled =
    !!process.env.SAML_ENTRY_POINT &&
    !!process.env.SAML_ISSUER &&
    !!process.env.SAML_CERT &&
    !!process.env.SAML_SESSION_SECRET;

  const ldap = getLdapConfig();

  const release = resolveAppReleaseInfo();

  /** @type {Partial<TStartupConfig>} */
  const payload = {
    appTitle: process.env.APP_TITLE || 'LibreChat',
    appVersion: release.appVersion,
    librechatVersion: release.librechatVersion,
    changelog: release.changelog,
    discordLoginEnabled: !!process.env.DISCORD_CLIENT_ID && !!process.env.DISCORD_CLIENT_SECRET,
    facebookLoginEnabled: !!process.env.FACEBOOK_CLIENT_ID && !!process.env.FACEBOOK_CLIENT_SECRET,
    githubLoginEnabled: !!process.env.GITHUB_CLIENT_ID && !!process.env.GITHUB_CLIENT_SECRET,
    googleLoginEnabled: !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET,
    appleLoginEnabled:
      !!process.env.APPLE_CLIENT_ID &&
      !!process.env.APPLE_TEAM_ID &&
      !!process.env.APPLE_KEY_ID &&
      !!process.env.APPLE_PRIVATE_KEY_PATH,
    passkeyLoginEnabled: isPasskeyEnabled(),
    openidLoginEnabled: isOpenIdEnabled,
    openidLabel: process.env.OPENID_BUTTON_LABEL || 'Continue with OpenID',
    openidImageUrl: process.env.OPENID_IMAGE_URL,
    openidAutoRedirect: isEnabled(process.env.OPENID_AUTO_REDIRECT),
    samlLoginEnabled: !isOpenIdEnabled && isSamlEnabled,
    samlLabel: process.env.SAML_BUTTON_LABEL,
    samlImageUrl: process.env.SAML_IMAGE_URL,
    serverDomain: process.env.DOMAIN_SERVER || 'http://localhost:3080',
    emailLoginEnabled,
    registrationEnabled: !ldap?.enabled && isEnabled(process.env.ALLOW_REGISTRATION),
    socialLoginEnabled: isEnabled(process.env.ALLOW_SOCIAL_LOGIN),
    emailEnabled: checkEmailConfig(),
    passwordResetEnabled,
    twoFactorAuthenticationRequired: isEnabled(process.env.ENFORCE_TWO_FACTOR_AUTHENTICATION),
  };

  const minPasswordLength = parseInt(process.env.MIN_PASSWORD_LENGTH, 10);
  if (minPasswordLength && !isNaN(minPasswordLength)) {
    payload.minPasswordLength = minPasswordLength;
  }

  if (ldap) {
    payload.ldap = ldap;
  }

  return payload;
}

/**
 * Fields shared by authenticated chat and share-view config. Anonymous share
 * views receive these through `/api/share/:shareId/config` after share access
 * checks, not through the generic startup config endpoint.
 */
function buildPublicSharePayload() {
  /** @type {Partial<TStartupConfig>} */
  const payload = {
    analyticsGtmId: process.env.ANALYTICS_GTM_ID,
  };

  if (typeof process.env.CUSTOM_FOOTER === 'string') {
    payload.customFooter = process.env.CUSTOM_FOOTER;
  }

  return payload;
}

/**
 * Post-login fields appended only when `req.user` is present. These describe the
 * authenticated UX (account-settings links, share-link feature flags, birthday icon,
 * openid token-reuse marker) and are not needed on the pre-login screens, so they
 * are not exposed to unauthenticated callers.
 */
function buildPostLoginPayload(appConfig) {
  /** @type {Partial<TStartupConfig>} */
  const payload = {
    showBirthdayIcon:
      isBirthday() ||
      isEnabled(process.env.SHOW_BIRTHDAY_ICON) ||
      process.env.SHOW_BIRTHDAY_ICON === '',
    helpAndFaqURL: process.env.HELP_AND_FAQ_URL || 'https://librechat.ai',
    sharedLinksEnabled,
    publicSharedLinksEnabled,
    openidReuseTokens,
    ragEnabled: Boolean(process.env.RAG_API_URL?.trim()),
    /** Read inline (not module-level) for per-request evaluation and test isolation */
    allowAccountDeletion:
      process.env.ALLOW_ACCOUNT_DELETION === undefined ||
      isEnabled(process.env.ALLOW_ACCOUNT_DELETION),
    allowEmailChange: resolveEmailChangeSettings(appConfig?.emailChange).enabled,
    maxPasskeysPerUser: resolveMaxPasskeysPerUser(appConfig?.passkeys),
  };

  return payload;
}

function buildBuildInfoPayload(interfaceConfig) {
  if (interfaceConfig?.buildInfo === false) {
    return undefined;
  }
  const info = resolveBuildInfo();
  if (!info.commit && !info.branch && !info.buildDate) {
    return undefined;
  }
  return {
    commit: info.commit,
    commitShort: info.commitShort,
    branch: info.branch,
    buildDate: info.buildDate,
  };
}

function buildWebSearchConfig(appConfig) {
  const ws = appConfig?.webSearch;
  if (!ws) {
    return undefined;
  }
  const { searchProvider, scraperProvider, rerankerType } = ws;
  if (!searchProvider && !scraperProvider && !rerankerType) {
    return undefined;
  }
  return {
    ...(searchProvider && { searchProvider }),
    ...(scraperProvider && { scraperProvider }),
    ...(rerankerType && { rerankerType }),
  };
}

function buildCloudFrontStartupConfig() {
  const config = getCloudFrontConfig();
  if (
    config?.imageSigning !== 'cookies' ||
    !config.domain ||
    !config.cookieDomain ||
    !config.privateKey ||
    !config.keyPairId
  ) {
    return undefined;
  }

  return {
    cookieRefresh: {
      endpoint: '/api/auth/cloudfront/refresh',
      domain: config.domain,
    },
  };
}

router.get('/', async function (req, res) {
  try {
    const preLoginPayload = buildPreLoginPayload();
    const publicSharePayload = buildPublicSharePayload();

    if (!req.user) {
      const baseConfig = await resolvePreLoginAppConfig(getAppConfig);

      /** @type {Partial<TStartupConfig>} */
      const payload = {
        ...preLoginPayload,
        socialLogins: baseConfig?.registration?.socialLogins ?? defaultSocialLogins,
        ...getPhoneLoginStartupFlags(baseConfig?.registration?.phone, process.env),
        turnstile: baseConfig?.turnstileConfig,
        rum: getRumConfig(baseConfig?.config?.telemetry),
      };

      const interfaceConfig = baseConfig?.interfaceConfig;
      const preLoginInterface = buildPreLoginInterface(interfaceConfig);
      if (preLoginInterface) {
        payload.interface = preLoginInterface;
      }

      const unauthBuildInfo = buildBuildInfoPayload(interfaceConfig);
      if (unauthBuildInfo) {
        payload.buildInfo = unauthBuildInfo;
      }

      return res.status(200).send(payload);
    }

    /**
     * Model-spec filtering for Claude time packs reads `user.timePack*`, while the balance
     * badge reads the Balance record. If a grant updated only the balance, sync before the
     * filtered config is built so the selector offers ClaudeTime instead of OpenRouter Claude.
     */
    try {
      const packsForSync =
        req.config?.balance?.packs ??
        (await getAppConfig({ baseOnly: true }).catch(() => null))?.balance?.packs;
      const synced = await syncUserTimePackFromBalance(
        {
          findBalanceByUser: db.findBalanceByUser,
          setUserTimePack: db.setUserTimePack,
          packs: packsForSync,
        },
        req.user.id,
        req.user,
      );
      if (synced != null) {
        applyGrantedTimePackToUser(req.user, synced);
      }
    } catch (error) {
      logger.warn('[config] Time-pack sync from balance failed:', error);
    }

    const [appConfig, conversationListLimits] = await Promise.all([
      getAppConfig({
        ...getAppConfigOptionsFromUser(req.user),
        failClosed: true,
      }),
      loadConversationListLimits(getAppConfig),
    ]);
    const codeEnvironmentDecisionVersion = resolveCodeEnvironmentDecisionVersion(
      process.env.CODE_ENVIRONMENT_DECISION_VERSION,
    );
    const codeEnvironmentMoveCapabilities = resolveCodeEnvironmentMoveCapabilities(appConfig);
    const codeEnvironmentTransitionVersion = resolveCodeEnvironmentTransitionVersion(appConfig);

    const endpointsDropParamsMap = getEndpointsDropParamsMap(appConfig?.endpoints);

    const balanceConfig = getBalanceConfig(appConfig);
    const currencyRead = currencyRates.resolve(appConfig?.interfaceConfig?.currency);
    const cloudFront = buildCloudFrontStartupConfig();
    const { currency, info: currencyRate } = await currencyRead;
    const interfacePayload = withSafePolicyLinks(appConfig?.interfaceConfig);

    /** @type {TStartupConfig} */
    const payload = {
      ...preLoginPayload,
      ...publicSharePayload,
      ...buildPostLoginPayload(appConfig),
      ...getConversationTitleCapabilities(appConfig?.interfaceConfig),
      conversationListLimits,
      sharedLinksSnapshotFilesEnabled: sharedLinksEnabled && isFileSnapshotEnabled(appConfig),
      socialLogins: appConfig?.registration?.socialLogins ?? defaultSocialLogins,
      ...getPhoneLoginStartupFlags(appConfig?.registration?.phone, process.env),
      projects: appConfig?.projects,
      interface:
        interfacePayload && currency ? { ...interfacePayload, currency } : interfacePayload,
      ...(currencyRate ? { currencyRate } : {}),
      titleGenerationTiming: resolveTitleTiming({
        appConfig,
        endpoint: EModelEndpoint.agents,
      }),
      turnstile: appConfig?.turnstileConfig,
      modelSpecs: sanitizeModelSpecs(excludeHiddenModelSpecs(appConfig?.modelSpecs)),
      balance: balanceConfig,
      payments: getPaymentsStartupConfig(appConfig),
      referral: getReferralStartupConfig(appConfig),
      officeTools: getOfficeStartupConfig(appConfig),
      clipTools: getClipStartupConfig(appConfig),
      browser: getBrowserStartupConfig(appConfig),
      hermes: getHermesStartupConfig(appConfig),
      bundlerURL: process.env.SANDPACK_BUNDLER_URL,
      staticBundlerURL: process.env.SANDPACK_STATIC_BUNDLER_URL,
      sharePointFilePickerEnabled,
      sharePointBaseUrl: process.env.SHAREPOINT_BASE_URL,
      sharePointPickerGraphScope: process.env.SHAREPOINT_PICKER_GRAPH_SCOPE,
      sharePointPickerSharePointScope: process.env.SHAREPOINT_PICKER_SHAREPOINT_SCOPE,
      conversationImportMaxFileSize: process.env.CONVERSATION_IMPORT_MAX_FILE_SIZE_BYTES
        ? parseInt(process.env.CONVERSATION_IMPORT_MAX_FILE_SIZE_BYTES, 10)
        : 0,
      insightsEnabled: isEnabled(process.env.ENABLE_INSIGHTS),
      /** Lets the client skip the pull request lookup entirely when the feature is off. */
      ...resolvePullRequestCapabilities(appConfig, process.env),
      compactionEnabled: appConfig?.summarization?.enabled !== false,
      ...(codeEnvironmentDecisionVersion != null ? { codeEnvironmentDecisionVersion } : {}),
      mcpApps: resolveMCPAppsPolicy(
        appConfig?.mcpSettings?.apps,
        appConfig?.mcpAppSandbox ?? DEFAULT_MCP_APP_CSP_LIMITS,
        appConfig?.mcpAppSandbox?.maxPersistedAppBytes,
        appConfig?.mcpAppSandbox?.maxAdmissionRequestsPerMinute,
        appConfig?.mcpAppSandbox?.url,
        appConfig?.mcpAppSandbox?.maxActiveViews,
        appConfig?.mcpAppSandbox?.maxActionPreviewChars,
        appConfig?.mcpAppSandbox?.operationLimits,
      ),
      ...codeEnvironmentMoveCapabilities,
      ...resolveCodeWorkspaceInheritanceCapability(process.env.CODE_ENVIRONMENT_DECISION_VERSION),
      ...(codeEnvironmentTransitionVersion != null ? { codeEnvironmentTransitionVersion } : {}),
      ...(cloudFront ? { cloudFront } : {}),
      rum: getRumConfig(appConfig?.config?.telemetry),
      fileUploadSseEnabled: isEnabled(process.env.FILE_UPLOAD_SSE_ENABLED),
      endpointsDropParamsMap: endpointsDropParamsMap,
    };

    const webSearch = buildWebSearchConfig(appConfig);
    if (webSearch) {
      payload.webSearch = webSearch;
    }

    const buildInfo = buildBuildInfoPayload(appConfig?.interfaceConfig);
    if (buildInfo) {
      payload.buildInfo = buildInfo;
    }

    const adminPanelURL = process.env.ADMIN_PANEL_URL;
    if (adminPanelURL || !payload.allowAccountDeletion) {
      try {
        const userId = req.user.id ?? req.user._id?.toString();
        if (userId) {
          const hasAdminAccess = await hasCapability(
            { id: userId, role: req.user.role ?? '', tenantId: req.user.tenantId },
            SystemCapabilities.ACCESS_ADMIN,
          );
          if (hasAdminAccess && adminPanelURL) {
            payload.adminPanelURL = adminPanelURL;
          }
          if (hasAdminAccess && !payload.allowAccountDeletion) {
            payload.allowAccountDeletion = true;
          }
        }
      } catch (err) {
        logger.warn(`[config] ACCESS_ADMIN capability check failed: ${err.message}`);
      }
    }

    return res.status(200).send(payload);
  } catch (err) {
    logger.error('Error in startup config', err);
    return res.status(500).send({ error: 'Failed to load startup config' });
  }
});

/**
 * `GET /api/config/packs`: the packs a new user can buy, for the public «بسته‌ها» page, with
 * the display currency so the page prices them with the same formula as checkout. No sign-in;
 * it exposes only what the checkout page already shows (no admin notes).
 */
router.get('/packs', async function (req, res) {
  try {
    const appConfig = await getAppConfig({ role: SystemRoles.USER, tenantId: req.user?.tenantId });
    const packs = getPublicPacks(getBalanceConfig(appConfig));
    const { currency } = await currencyRates.resolve(appConfig?.interfaceConfig?.currency);
    res.set('Cache-Control', 'public, max-age=300');
    return res.status(200).send({
      packs,
      currency: currency
        ? {
            code: currency.code,
            rate: currency.rate,
            ...(currency.priceStep ? { priceStep: currency.priceStep } : {}),
          }
        : null,
    });
  } catch (err) {
    logger.error('[/api/config/packs] Error listing packs', err);
    return res.status(500).send({ error: 'packs_unavailable' });
  }
});

module.exports = router;

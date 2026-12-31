const { logger } = require('@librechat/data-schemas');
const {
  getHermesService,
  createHermesLlmHandlers,
  createHermesUserHandlers,
  createHermesAdminHandlers,
  createHermesServiceClient,
} = require('@librechat/api');
const { getAppConfig } = require('~/server/services/Config');
const db = require('~/models');

/** A personal Hermes Agent per user (experimental): the client of the `hermes` supervisor. */
let client;
const getHermesClient = () => {
  if (client === undefined) {
    const target = getHermesService();
    client = target ? createHermesServiceClient(target) : null;
  }
  return client;
};

/** Stops a user's Hermes and erases its memory; resolves false when the supervisor is not set up. */
const wipeHermes = async (userId) => {
  const hermes = getHermesClient();
  if (!hermes) {
    return false;
  }
  return hermes.wipe(String(userId));
};

/** Best effort after an account is deleted: a failure is logged, the deletion stands. */
const wipeHermesQuietly = (userId) =>
  wipeHermes(userId).catch((error) => {
    logger.warn(`[hermes] could not erase the Hermes of deleted user ${userId}`, {
      message: error?.message,
    });
    return false;
  });

const userHandlers = createHermesUserHandlers({
  getClient: getHermesClient,
  getBalance: (userId) =>
    db.findBalanceByUser(userId).then((balance) => balance?.tokenCredits ?? null),
});

const llmHandlers = createHermesLlmHandlers({
  getAppConfig: () => getAppConfig({ baseOnly: true }),
  findUser: (userId) => db.findUser({ _id: userId }, '_id role hermesAccess packId tenantId'),
  /* Chat's credit ledger, read on first call so requiring this module stays light. */
  billing: {
    hold: (...args) => require('~/server/services/Media').billing.hold(...args),
    record: (...args) => require('~/server/services/Media').billing.record(...args),
  },
  getMultiplier: db.getMultiplier,
});

const adminHandlers = createHermesAdminHandlers({
  getClient: getHermesClient,
  findUsersByIds: (ids) => db.findUsers({ _id: { $in: ids } }, '_id name email'),
});

module.exports = {
  getHermesClient,
  wipeHermes,
  wipeHermesQuietly,
  userHandlers,
  llmHandlers,
  adminHandlers,
};

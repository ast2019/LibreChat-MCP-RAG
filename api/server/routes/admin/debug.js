/**
 * Admin «دیباگ»: the debug switch (kept in Mongo until an admin turns it off), the chat
 * requests it traced, this server's recent log lines, the whole-system report and the share
 * links. Every route needs ACCESS_ADMIN; reading needs READ_CONFIGS, and switching it,
 * clearing traces and minting or revoking links need MANAGE_CONFIGS.
 */
const express = require('express');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { createDebugAdminHandlers } = require('@librechat/api');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { debugMode, debugTraces, debugRuntime, getSystemLog } = require('~/server/services/Debug');
const { requireJwtAuth } = require('~/server/middleware');

const router = express.Router();

const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);
const requireReadConfigs = requireCapability(SystemCapabilities.READ_CONFIGS);
const requireManageConfigs = requireCapability(SystemCapabilities.MANAGE_CONFIGS);

const handlers = createDebugAdminHandlers({
  debugMode,
  traces: debugTraces,
  getSystemLog,
  boot: debugRuntime.identity,
  onDisabled: debugRuntime.endSessionShares,
  buildReport: (params) => debugRuntime.report.build(params),
});
const shares = debugRuntime.shares;

router.use(requireJwtAuth, requireAdminAccess);
router.get('/', requireReadConfigs, handlers.getDebugMode);
router.post('/', requireManageConfigs, handlers.updateDebugMode);
router.get('/traces', requireReadConfigs, handlers.listTraces);
router.delete('/traces', requireManageConfigs, handlers.clearTraces);
router.get('/traces/:id', requireReadConfigs, handlers.getTrace);
router.get('/logs', requireReadConfigs, handlers.getLogs);
router.get('/report', requireReadConfigs, handlers.getReport);
router.post('/share', requireManageConfigs, shares.mintShare);
router.get('/shares', requireManageConfigs, shares.listShares);
router.delete('/shares/:id', requireManageConfigs, shares.revokeShare);

module.exports = router;

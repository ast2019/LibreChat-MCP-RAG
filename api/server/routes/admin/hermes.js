/**
 * Admin Hermes panel: every instance with its RAM, CPU and disk, and a stop and an erase for
 * each. Every route needs ACCESS_ADMIN plus the users capability.
 */
const express = require('express');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth, configMiddleware } = require('~/server/middleware');
const { adminHandlers } = require('~/server/services/Hermes');

const router = express.Router();

const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);
const requireReadUsers = requireCapability(SystemCapabilities.READ_USERS);
const requireManageUsers = requireCapability(SystemCapabilities.MANAGE_USERS);

router.use(requireJwtAuth, requireAdminAccess, configMiddleware);
router.get('/', requireReadUsers, adminHandlers.getStatus);
router.post('/:userId/stop', requireManageUsers, adminHandlers.stopInstance);
router.post('/:userId/wipe', requireManageUsers, adminHandlers.wipeInstance);

module.exports = router;

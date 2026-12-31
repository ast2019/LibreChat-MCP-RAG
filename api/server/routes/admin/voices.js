/**
 * Admin «صداها»: the owner's studio recordings, the two build routes, the listening comparison
 * and publishing. Every route needs ACCESS_ADMIN; reading needs READ_CONFIGS and writing needs
 * MANAGE_CONFIGS. Behavior lives in `@librechat/api` (`createStudioVoices`).
 */
const express = require('express');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { configMiddleware, requireJwtAuth } = require('~/server/middleware');
const { studioVoices } = require('~/server/services/Clip');

const router = express.Router();

const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);
const requireReadConfigs = requireCapability(SystemCapabilities.READ_CONFIGS);
const requireManageConfigs = requireCapability(SystemCapabilities.MANAGE_CONFIGS);

const { handlers } = studioVoices;

router.use(requireJwtAuth, requireAdminAccess, configMiddleware);
router.get('/', requireReadConfigs, handlers.list);
/** The recording is read as a stream in `@librechat/api`, not parsed here. */
router.post('/', requireManageConfigs, handlers.create);
/** Before `/:id`: route B's deep health, and route B again for every failed voice */
router.get('/service', requireReadConfigs, handlers.service);
router.post('/rebuild-failed', requireManageConfigs, handlers.rebuildFailed);
router.get('/:id', requireReadConfigs, handlers.get);
router.patch('/:id', requireManageConfigs, handlers.update);
router.delete('/:id', requireManageConfigs, handlers.remove);
router.post('/:id/build', requireManageConfigs, handlers.build);
router.post('/:id/choose', requireManageConfigs, handlers.choose);
router.post('/:id/publish', requireManageConfigs, handlers.publish);
router.post('/:id/unpublish', requireManageConfigs, handlers.unpublish);
router.get('/:id/audio/:kind', requireReadConfigs, handlers.audio);

module.exports = router;

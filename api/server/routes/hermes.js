/**
 * The signed-in user's own Hermes Agent (experimental): its state, starting it, one message at
 * a time as an event stream, stopping it and erasing it. Behavior lives in `@librechat/api`.
 */
const express = require('express');
const { userHandlers } = require('~/server/services/Hermes');
const { requireJwtAuth, configMiddleware } = require('~/server/middleware');

const router = express.Router();

router.use(requireJwtAuth, configMiddleware);
router.get('/status', userHandlers.getStatus);
router.post('/start', userHandlers.start);
router.post('/chat', userHandlers.chat);
router.post('/stop', userHandlers.stop);
router.post('/reset', userHandlers.reset);

module.exports = router;

/**
 * The model endpoint of the users' Hermes Agents (`/api/hermes/llm/v1`). No session: only the
 * `hermes_egress` service reaches it with its token, and each call carries the user's signed
 * key. Mounted before the global body parser so its own larger limit applies.
 * Behavior lives in `@librechat/api`.
 */
const express = require('express');
const { llmHandlers } = require('~/server/services/Hermes');

const router = express.Router();

router.use(express.json({ limit: '16mb' }));
router.get('/v1/models', llmHandlers.models);
router.post('/v1/chat/completions', llmHandlers.chatCompletions);

module.exports = router;

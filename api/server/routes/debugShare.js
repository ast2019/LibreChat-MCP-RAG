/**
 * Public (code-authenticated) debug report for pasting to an AI helper. Minting, listing and
 * revoking stay on /api/admin/debug (admin JWT). Filters: ?since=&level=&section=&q=&cursor=&limit=
 */
const express = require('express');
const { debugRuntime } = require('~/server/services/Debug');

const router = express.Router();

router.get('/:code', (req, res) => debugRuntime.shares.fetchShare(req, res));

module.exports = { router, mintShare: debugRuntime.shares.mintShare };

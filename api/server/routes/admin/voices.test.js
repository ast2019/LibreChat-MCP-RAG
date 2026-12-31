const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

let mockUser = { id: 'admin-1', role: 'ADMIN' };
let mockCapabilities = ['access:admin', 'read:configs', 'manage:configs'];
const mockRequireJwtAuth = jest.fn((req, res, next) => {
  if (!mockUser) {
    return res.status(401).json({ message: 'Unauthorized' });
  }
  req.user = mockUser;
  next();
});
const mockRequireCapability = jest.fn(
  (capability) => (req, res, next) =>
    mockCapabilities.includes(capability) ? next() : res.status(403).json({ message: 'Forbidden' }),
);
const mockHandlerNames = [
  'list',
  'create',
  'get',
  'update',
  'build',
  'choose',
  'publish',
  'unpublish',
  'remove',
  'audio',
  'service',
  'rebuildFailed',
];
const mockHandlers = Object.fromEntries(
  mockHandlerNames.map((name) => [name, jest.fn((req, res) => res.status(200).json({ name }))]),
);

jest.mock('@librechat/data-schemas', () => ({
  SystemCapabilities: {
    ACCESS_ADMIN: 'access:admin',
    READ_CONFIGS: 'read:configs',
    MANAGE_CONFIGS: 'manage:configs',
  },
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({
  requireCapability: (capability) => mockRequireCapability(capability),
}));
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) => mockRequireJwtAuth(req, res, next),
  configMiddleware: (req, res, next) => next(),
}));
jest.mock('~/server/services/Clip', () => ({ studioVoices: { handlers: mockHandlers } }));

const router = require('./voices');

const app = express();
app.use(express.json());
app.use('/api/admin/voices', router);

describe('/api/admin/voices', () => {
  beforeEach(() => {
    mockUser = { id: 'admin-1', role: 'ADMIN' };
    mockCapabilities = ['access:admin', 'read:configs', 'manage:configs'];
    Object.values(mockHandlers).forEach((handler) => handler.mockClear());
  });

  const reads = [
    ['get', '/', 'list'],
    ['get', '/studio-ab12cd34', 'get'],
    ['get', '/studio-ab12cd34/audio/a', 'audio'],
    ['get', '/service', 'service'],
  ];
  const writes = [
    ['post', '/', 'create'],
    ['patch', '/studio-ab12cd34', 'update'],
    ['delete', '/studio-ab12cd34', 'remove'],
    ['post', '/studio-ab12cd34/build', 'build'],
    ['post', '/studio-ab12cd34/choose', 'choose'],
    ['post', '/studio-ab12cd34/publish', 'publish'],
    ['post', '/studio-ab12cd34/unpublish', 'unpublish'],
    ['post', '/rebuild-failed', 'rebuildFailed'],
  ];

  it.each([...reads, ...writes])('%s %s needs a signed-in admin', async (method, url) => {
    mockUser = null;
    expect((await request(app)[method](`/api/admin/voices${url}`)).status).toBe(401);
    mockUser = { id: 'u1', role: 'USER' };
    mockCapabilities = [];
    expect((await request(app)[method](`/api/admin/voices${url}`)).status).toBe(403);
    expect(Object.values(mockHandlers).every((h) => h.mock.calls.length === 0)).toBe(true);
  });

  it.each(reads)('%s %s runs with read access alone', async (method, url, name) => {
    mockCapabilities = ['access:admin', 'read:configs'];
    const res = await request(app)[method](`/api/admin/voices${url}`);
    expect(res.status).toBe(200);
    expect(mockHandlers[name]).toHaveBeenCalledTimes(1);
  });

  it.each(writes)('%s %s needs the manage capability', async (method, url, name) => {
    mockCapabilities = ['access:admin', 'read:configs'];
    expect((await request(app)[method](`/api/admin/voices${url}`)).status).toBe(403);
    expect(mockHandlers[name]).not.toHaveBeenCalled();
    mockCapabilities = ['access:admin', 'manage:configs'];
    expect((await request(app)[method](`/api/admin/voices${url}`)).status).toBe(200);
    expect(mockHandlers[name]).toHaveBeenCalledTimes(1);
  });
});

describe('user routes never accept a voice to clone', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'clip.js'), 'utf8');
  const routes = [...source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)].map(
    ([, method, url]) => `${method} ${url}`,
  );

  it('keeps the upload routes the clip wizard already had, and adds none', () => {
    const uploads = routes.filter((route) => /upload|voice|clone|reference|record/i.test(route));
    expect(uploads.sort()).toEqual(
      [
        'post /wizard/scene-upload',
        'post /wizard/upload',
        'post /wizard/voice-upload',
        'post /wizard/voice-sample',
      ].sort(),
    );
  });

  it('has no studio voice route among the user routes', () => {
    expect(routes.some((route) => /studio|admin\/voices/.test(route))).toBe(false);
  });
});

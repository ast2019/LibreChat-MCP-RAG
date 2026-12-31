import { PermissionTypes, Permissions } from 'librechat-data-provider';
import type { RolePermissions } from '@librechat/data-schemas';
import { computeEffectiveAccess, roleAccessFromPermissions } from './effectiveAccess';

describe('roleAccessFromPermissions', () => {
  it('reads the role the way enforcement does', () => {
    expect(roleAccessFromPermissions(undefined)).toEqual({
      local: true,
      private: true,
      api: false,
    });
    expect(
      roleAccessFromPermissions({
        [PermissionTypes.LOCAL_MODELS]: { [Permissions.USE]: false },
        [PermissionTypes.REMOTE_AGENTS]: { [Permissions.USE]: true },
      } as RolePermissions),
    ).toEqual({ local: false, private: true, api: true });
    expect(roleAccessFromPermissions(null)).toEqual({ local: false, private: false, api: false });
  });
});

describe('computeEffectiveAccess', () => {
  const rules = {
    mediaPaidOnly: true,
    packs: [{ id: 'pro', grants: { private: false, media: true } }],
  };
  const role = { local: true, private: true, api: false };

  it('reads the user pack for model classes and API, and the balance pack for media', () => {
    expect(
      computeEffectiveAccess(
        { role: 'USER', packId: 'pro', balance: { packId: 'starter' } },
        rules,
        role,
      ),
    ).toEqual({
      local: { allowed: true, source: 'role' },
      private: { allowed: false, source: 'pack' },
      api: { allowed: false, source: 'role' },
      /** The balance pack (`starter`) says nothing, but any pack is paid */
      media: { allowed: true, source: 'pack' },
      /** No pack includes the browser, so it stays off */
      browser: { allowed: false, source: 'rule' },
      /** Attached VM is admin-granted only; default deny */
      attachVm: { allowed: false, source: 'rule' },
      /** The shared Higgsfield account is admin-granted only; packs do not open it */
      higgsfield: { allowed: false, source: 'rule' },
      /** No pack includes Hermes, so it stays off */
      hermes: { allowed: false, source: 'rule' },
    });
  });

  it('opens Hermes from the user’s switch or the pack, and always for admins', () => {
    const withHermes = { ...rules, packs: [{ id: 'team', grants: { hermes: true } }] };
    expect(
      computeEffectiveAccess({ role: 'USER', packId: 'team' }, withHermes, role).hermes,
    ).toEqual({ allowed: true, source: 'pack' });
    expect(
      computeEffectiveAccess(
        { role: 'USER', packId: 'team', hermesAccess: false },
        withHermes,
        role,
      ).hermes,
    ).toEqual({ allowed: false, source: 'user' });
    expect(
      computeEffectiveAccess({ role: 'ADMIN', hermesAccess: false }, rules, role).hermes,
    ).toEqual({ allowed: true, source: 'admin' });
  });

  it('opens the shared Higgsfield account only from an explicit user grant (or admin)', () => {
    expect(
      computeEffectiveAccess({ role: 'USER', higgsfieldAccess: true }, rules, role).higgsfield,
    ).toEqual({ allowed: true, source: 'user' });
    expect(
      computeEffectiveAccess({ role: 'USER', mediaAccess: true }, rules, role).higgsfield,
    ).toEqual({ allowed: false, source: 'rule' });
    expect(
      computeEffectiveAccess({ role: 'ADMIN', higgsfieldAccess: false }, rules, role).higgsfield,
    ).toEqual({ allowed: true, source: 'admin' });
  });

  it('opens Attached VM only from an explicit user grant (or admin)', () => {
    expect(
      computeEffectiveAccess({ role: 'USER', attachVmAccess: true }, rules, role).attachVm,
    ).toEqual({ allowed: true, source: 'user' });
    expect(
      computeEffectiveAccess({ role: 'ADMIN', attachVmAccess: false }, rules, role).attachVm,
    ).toEqual({ allowed: true, source: 'admin' });
  });

  it('opens the browser from the user pack or the user override, the override first', () => {
    const withBrowser = { ...rules, packs: [{ id: 'pro', grants: { browser: true } }] };
    expect(
      computeEffectiveAccess({ role: 'USER', packId: 'pro' }, withBrowser, role).browser,
    ).toEqual({
      allowed: true,
      source: 'pack',
    });
    expect(
      computeEffectiveAccess(
        { role: 'USER', packId: 'pro', browserAccess: false },
        withBrowser,
        role,
      ).browser,
    ).toEqual({ allowed: false, source: 'user' });
  });

  it('gives admins the model classes and media whatever the pack says', () => {
    expect(
      computeEffectiveAccess({ role: 'ADMIN', packId: 'pro', balance: null }, rules, role),
    ).toMatchObject({
      private: { allowed: true, source: 'admin' },
      media: { allowed: true, source: 'admin' },
      browser: { allowed: true, source: 'admin' },
    });
    /** Even a stored denial does not switch an admin off */
    expect(
      computeEffectiveAccess({ role: 'ADMIN', browserAccess: false, balance: null }, rules, role)
        .browser,
    ).toEqual({ allowed: true, source: 'admin' });
  });
});

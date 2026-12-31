import { canUseHermes, hermesErrorKey, hermesToolKey } from '../labels';

const on = { hermes: { enabled: true } };

describe('canUseHermes', () => {
  it('needs the site switch, then admin, the user’s own switch or the pack', () => {
    expect(canUseHermes(undefined, { role: 'ADMIN' })).toBe(false);
    expect(canUseHermes({ hermes: { enabled: false } }, { role: 'ADMIN' })).toBe(false);
    expect(canUseHermes(on, undefined)).toBe(false);
    expect(canUseHermes(on, { role: 'ADMIN', hermesAccess: false })).toBe(true);
    expect(canUseHermes(on, { role: 'USER' })).toBe(false);
    expect(canUseHermes(on, { role: 'USER', hermesAccess: true })).toBe(true);
    const packs = { ...on, balance: { packs: [{ id: 'pro', grants: { hermes: true } }] } };
    expect(canUseHermes(packs as never, { role: 'USER', packId: 'pro' })).toBe(true);
    expect(canUseHermes(packs as never, { role: 'USER', packId: 'pro', hermesAccess: false })).toBe(
      false,
    );
  });
});

describe('Hermes copy', () => {
  it('maps a full server to the capacity message and unknown codes to «not available»', () => {
    expect(hermesErrorKey('capacity')).toBe('com_hermes_error_capacity');
    expect(hermesErrorKey('server_full')).toBe('com_hermes_error_capacity');
    expect(hermesErrorKey('EACCES')).toBe('com_hermes_error_unavailable');
  });

  it('names what a tool does, never the tool', () => {
    expect(hermesToolKey('terminal')).toBe('com_hermes_tool_terminal');
    expect(hermesToolKey('write_file')).toBe('com_hermes_tool_file');
    expect(hermesToolKey('web_search')).toBe('com_hermes_tool_web');
    expect(hermesToolKey('mystery')).toBe('com_hermes_tool_other');
  });
});

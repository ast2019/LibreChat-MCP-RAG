import type { TStudioVoice, TStudioVoiceListResponse } from 'librechat-data-provider';
import { hasBuildingVoice } from './queries';

const voice = (a: string, b: string, status = 'ready'): TStudioVoice =>
  ({
    id: 'studio-x',
    status,
    routes: { a: { state: a, hasSample: false }, b: { state: b, hasSample: false } },
  }) as unknown as TStudioVoice;

const list = (voices: TStudioVoice[]) =>
  ({ enabled: true, voices, limits: {} }) as unknown as TStudioVoiceListResponse;

describe('hasBuildingVoice (decides whether the list polls)', () => {
  it('polls while any route is building', () => {
    expect(hasBuildingVoice(list([voice('ready', 'building')]))).toBe(true);
    expect(hasBuildingVoice(list([voice('ready', 'ready', 'building')]))).toBe(true);
  });

  it('stops when nothing is building or there is no data yet', () => {
    expect(hasBuildingVoice(list([voice('ready', 'failed'), voice('idle', 'idle')]))).toBe(false);
    expect(hasBuildingVoice(undefined)).toBe(false);
  });
});

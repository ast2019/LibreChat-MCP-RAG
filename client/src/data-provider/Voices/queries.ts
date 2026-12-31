import { QueryKeys, dataService } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  TStudioVoice,
  TStudioAudioKind,
  TStudioVoiceUpdate,
  TStudioVoiceRoute,
  TStudioVoiceListResponse,
  TStudioVoiceRebuildResponse,
  TStudioVoicesServiceHealth,
} from 'librechat-data-provider';
import type { UseMutationResult, QueryObserverResult } from '@tanstack/react-query';

const POLL_MS = 4_000;

/** True while any route of any voice is still being built. */
export const hasBuildingVoice = (data?: TStudioVoiceListResponse): boolean =>
  data?.voices.some(
    (voice) =>
      voice.status === 'building' ||
      voice.routes.a.state === 'building' ||
      voice.routes.b.state === 'building',
  ) === true;

/** The studio voices; refreshed every few seconds while a build runs. */
export const useAdminVoicesQuery = (): QueryObserverResult<TStudioVoiceListResponse> =>
  useQuery<TStudioVoiceListResponse>([QueryKeys.adminVoices], () => dataService.getAdminVoices(), {
    refetchInterval: (data) => (hasBuildingVoice(data) ? POLL_MS : false),
    refetchOnWindowFocus: false,
    retry: false,
  });

/** One sample or the recording, as an object URL source; the blob is fetched with the session. */
export const useAdminVoiceAudioQuery = (
  id: string,
  kind: TStudioAudioKind,
  revision: string,
  enabled: boolean,
): QueryObserverResult<Blob> =>
  useQuery<Blob>(
    [QueryKeys.adminVoice, id, 'audio', kind, revision],
    () => dataService.getAdminVoiceAudio(id, kind),
    { enabled, staleTime: Infinity, refetchOnWindowFocus: false, retry: false },
  );

function useVoiceMutation<TVariables, TData = TStudioVoice>(
  mutationFn: (variables: TVariables) => Promise<TData>,
): UseMutationResult<TData, unknown, TVariables> {
  const queryClient = useQueryClient();
  return useMutation(mutationFn, {
    onSettled: () => {
      queryClient.invalidateQueries([QueryKeys.adminVoices]);
    },
  });
}

/** Uploads a recording as multipart; `onProgress` gets 0 to 100. */
export const useAdminCreateVoiceMutation = (onProgress?: (percent: number) => void) =>
  useVoiceMutation((data: FormData) =>
    dataService.createAdminVoice(data, (event) => {
      if (onProgress && event.total) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    }),
  );

export const useAdminUpdateVoiceMutation = () =>
  useVoiceMutation(({ id, update }: { id: string; update: TStudioVoiceUpdate }) =>
    dataService.updateAdminVoice(id, update),
  );

/** Builds (or rebuilds) one route, or both when `routes` is left out. */
export const useAdminBuildVoiceMutation = () =>
  useVoiceMutation(({ id, routes }: { id: string; routes?: TStudioVoiceRoute[] }) =>
    dataService.buildAdminVoice(id, routes ? { routes } : {}),
  );

export const useAdminChooseVoiceRouteMutation = () =>
  useVoiceMutation(({ id, route }: { id: string; route: TStudioVoiceRoute }) =>
    dataService.chooseAdminVoiceRoute(id, { route }),
  );

export const useAdminPublishVoiceMutation = () =>
  useVoiceMutation(({ id, publish }: { id: string; publish: boolean }) =>
    publish ? dataService.publishAdminVoice(id) : dataService.unpublishAdminVoice(id),
  );

export const useAdminDeleteVoiceMutation = () =>
  useVoiceMutation((id: string) => dataService.deleteAdminVoice(id));

/** Route B again for every voice whose route B failed («ساخت دوبارهٔ همه»). */
export const useAdminRebuildFailedVoicesMutation = () =>
  useVoiceMutation<void, TStudioVoiceRebuildResponse>(() => dataService.rebuildFailedAdminVoices());

/** The route B services' deep health; read only when the admin asks (`refetch`). */
export const useAdminVoicesServiceQuery = (): QueryObserverResult<TStudioVoicesServiceHealth> =>
  useQuery<TStudioVoicesServiceHealth>(
    [QueryKeys.adminVoicesService],
    () => dataService.getAdminVoicesService(),
    { enabled: false, refetchOnWindowFocus: false, retry: false },
  );

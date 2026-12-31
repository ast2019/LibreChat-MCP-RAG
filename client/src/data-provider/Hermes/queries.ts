import { QueryKeys, dataService } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, QueryObserverResult } from '@tanstack/react-query';
import type { THermesStatus, TAdminHermesStatus } from 'librechat-data-provider';

/** The signed-in user's Hermes: its state and whether memory is stored. */
export const useHermesStatusQuery = (enabled = true): QueryObserverResult<THermesStatus> =>
  useQuery<THermesStatus>([QueryKeys.hermesStatus], () => dataService.getHermesStatus(), {
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

/** Starts, stops or erases the user's Hermes; the answer is its new state. */
function useHermesAction(
  send: () => Promise<THermesStatus>,
): UseMutationResult<THermesStatus, unknown, void> {
  const queryClient = useQueryClient();
  return useMutation(send, {
    onSuccess: (status) => queryClient.setQueryData([QueryKeys.hermesStatus], status),
    onSettled: () => queryClient.invalidateQueries([QueryKeys.hermesStatus]),
  });
}

export const useStartHermesMutation = () => useHermesAction(() => dataService.startHermes());
export const useStopHermesMutation = () => useHermesAction(() => dataService.stopHermes());
export const useResetHermesMutation = () => useHermesAction(() => dataService.resetHermes());

/** Admin: every Hermes instance with its RAM and CPU; refreshed every 10 seconds. */
export const useAdminHermesQuery = (enabled = true): QueryObserverResult<TAdminHermesStatus> =>
  useQuery<TAdminHermesStatus>([QueryKeys.adminHermes], () => dataService.getAdminHermes(), {
    enabled,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

/** Admin: stops (`stop`) or erases (`wipe`) one user's Hermes. */
export const useAdminHermesActionMutation = (): UseMutationResult<
  unknown,
  unknown,
  { userId: string; action: 'stop' | 'wipe' }
> => {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, { userId: string; action: 'stop' | 'wipe' }>(
    ({ userId, action }) =>
      action === 'stop' ? dataService.stopAdminHermes(userId) : dataService.wipeAdminHermes(userId),
    { onSettled: () => queryClient.invalidateQueries([QueryKeys.adminHermes]) },
  );
};

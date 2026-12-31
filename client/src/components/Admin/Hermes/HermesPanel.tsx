import { useState } from 'react';
import { Bot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  OGDialog,
  OGDialogTemplate,
  EmptyState,
  Skeleton,
  Spinner,
  useToastContext,
} from '@librechat/client';
import type { TAdminHermesInstance, THermesState } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatRelative,
} from '~/components/Admin/Status/format';
import { useAdminHermesQuery, useAdminHermesActionMutation } from '~/data-provider';
import { Kpi } from '~/components/Billing/parts';
import { useLocalize } from '~/hooks';

const STATE_KEYS: Record<THermesState, TranslationKeys> = {
  stopped: 'com_hermes_state_stopped',
  starting: 'com_hermes_state_starting',
  ready: 'com_hermes_state_ready',
  sleeping: 'com_hermes_state_sleeping',
  error: 'com_hermes_state_error',
};

/**
 * The admin's Hermes tab: the server's RAM and CPU, each user's instance with its memory, CPU
 * and disk, and a stop and an erase (with confirmation) for each one.
 */
export default function HermesPanel() {
  const localize = useLocalize();
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'fa';
  const { showToast } = useToastContext();
  const status = useAdminHermesQuery();
  const action = useAdminHermesActionMutation();
  const [wiping, setWiping] = useState<TAdminHermesInstance | null>(null);
  const data = status.data;
  const now = status.dataUpdatedAt || Date.now();
  const running =
    data?.instances.filter((item) => item.state === 'ready' || item.state === 'starting') ?? [];

  const run = (userId: string, kind: 'stop' | 'wipe') =>
    action.mutate(
      { userId, action: kind },
      {
        onSuccess: () => showToast({ status: 'success', message: localize('com_admin_saved') }),
        onError: () => showToast({ status: 'error', message: localize('com_admin_save_error') }),
        onSettled: () => setWiping(null),
      },
    );

  const ownerOf = (item: TAdminHermesInstance) => item.user.name || item.user.email || item.user.id;

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-text-primary text-base font-semibold">
          {localize('com_admin_hermes_title')}
        </h2>
        <p className="text-text-secondary text-sm">{localize('com_admin_hermes_description')}</p>
      </div>

      {status.isLoading && <Skeleton className="h-24 rounded-xl" aria-busy="true" />}

      {status.isError && data == null && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-text-destructive text-sm">{localize('com_admin_server_load_error')}</p>
          <Button size="compact" variant="outline" onClick={() => status.refetch()}>
            {localize('com_admin_status_retry')}
          </Button>
        </div>
      )}

      {data != null && !data.enabled && (
        <p className="text-text-secondary text-sm" data-testid="hermes-admin-off">
          {localize('com_admin_hermes_off')}
        </p>
      )}

      {data != null && data.enabled && !data.reachable && (
        <p
          role="status"
          data-testid="hermes-admin-unreachable"
          className="border-status-warning-border bg-status-warning-subtle text-text-primary rounded-xl border px-4 py-3 text-sm"
        >
          {localize('com_admin_hermes_unreachable')}
        </p>
      )}

      {data != null && data.reachable && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi
              label={localize('com_admin_server_ram')}
              value={data.ram ? formatPercent(data.ram.percent, locale) : '—'}
              hint={localize('com_admin_hermes_refuse_at', {
                0: formatPercent(data.limits.capacity.ram, locale),
              })}
            />
            <Kpi
              label={localize('com_admin_server_cpu')}
              value={data.cpu == null ? '—' : formatPercent(data.cpu, locale)}
              hint={localize('com_admin_hermes_refuse_at', {
                0: formatPercent(data.limits.capacity.cpu, locale),
              })}
            />
            <Kpi
              label={localize('com_admin_hermes_running')}
              value={`${formatNumber(running.length, locale)} / ${formatNumber(data.limits.maxInstances, locale)}`}
              hint={localize('com_admin_hermes_limits_hint', {
                0: formatNumber(data.limits.instance.memoryMb, locale),
                1: formatNumber(data.limits.instance.cpus, locale, 2),
                2: formatNumber(data.limits.idleMinutes, locale),
              })}
            />
          </div>

          {data.instances.length === 0 ? (
            <EmptyState icon={Bot} description={localize('com_admin_hermes_empty')} />
          ) : (
            <div className="border-border-light overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <thead className="text-text-secondary text-xs">
                  <tr>
                    {(
                      [
                        'com_admin_server_col_user',
                        'com_admin_hermes_col_state',
                        'com_admin_hermes_col_ram',
                        'com_admin_hermes_col_cpu',
                        'com_admin_hermes_col_disk',
                        'com_admin_server_col_active',
                      ] as const
                    ).map((key) => (
                      <th key={key} scope="col" className="px-3 py-2 text-start font-medium">
                        {localize(key)}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">{localize('com_admin_hermes_col_actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.instances.map((item) => {
                    const live = item.state === 'ready' || item.state === 'starting';
                    return (
                      <tr
                        key={item.user.id}
                        className="border-border-light border-t"
                        data-testid="hermes-instance"
                      >
                        <td className="px-3 py-2">
                          <div className="text-text-primary">{item.user.name || '—'}</div>
                          {item.user.email && (
                            <bdi dir="ltr" className="text-text-secondary text-xs">
                              {item.user.email}
                            </bdi>
                          )}
                        </td>
                        <td className="text-text-secondary px-3 py-2">
                          {localize(STATE_KEYS[item.state])}
                        </td>
                        <td className="text-text-secondary px-3 py-2">
                          {live ? formatBytes(item.rss, locale) : '—'}
                        </td>
                        <td className="text-text-secondary px-3 py-2">
                          {live ? formatPercent(item.cpu, locale) : '—'}
                        </td>
                        <td className="text-text-secondary px-3 py-2">
                          {item.disk == null ? '—' : formatBytes(item.disk, locale)}
                        </td>
                        <td className="text-text-secondary px-3 py-2">
                          {item.lastActiveAt
                            ? formatRelative(new Date(item.lastActiveAt).toISOString(), now, locale)
                            : '—'}
                        </td>
                        <td className="flex justify-end gap-2 px-3 py-2">
                          {live && (
                            <Button
                              size="compact"
                              variant="outline"
                              disabled={action.isLoading}
                              onClick={() => run(item.user.id, 'stop')}
                              aria-label={localize('com_admin_hermes_stop_aria', {
                                0: ownerOf(item),
                              })}
                            >
                              {localize('com_hermes_stop')}
                            </Button>
                          )}
                          <Button
                            size="compact"
                            variant="outline"
                            disabled={action.isLoading}
                            onClick={() => setWiping(item)}
                            aria-label={localize('com_admin_hermes_wipe_aria', {
                              0: ownerOf(item),
                            })}
                          >
                            {localize('com_admin_hermes_wipe')}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <OGDialog
        open={wiping != null}
        onOpenChange={(next) => !next && !action.isLoading && setWiping(null)}
      >
        <OGDialogTemplate
          title={localize('com_admin_hermes_wipe_title', { 0: wiping ? ownerOf(wiping) : '' })}
          description={localize('com_hermes_reset_warning')}
          className="w-11/12 md:max-w-lg"
          showCloseButton={false}
          main={null}
          buttons={
            <Button
              variant="destructive"
              disabled={action.isLoading}
              aria-busy={action.isLoading}
              onClick={() => wiping && run(wiping.user.id, 'wipe')}
            >
              {action.isLoading ? (
                <Spinner className="size-4" />
              ) : (
                localize('com_admin_hermes_wipe')
              )}
            </Button>
          }
        />
      </OGDialog>
    </div>
  );
}

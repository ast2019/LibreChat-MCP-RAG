import { Button, Spinner } from '@librechat/client';
import type { TStudioVoicesServiceHealth } from 'librechat-data-provider';
import { useAdminVoicesServiceQuery } from '~/data-provider';
import { useLocalize } from '~/hooks';

function Line({ good, text }: { good: boolean; text: string }) {
  return <p className={good ? 'text-text-secondary' : 'text-text-destructive'}>{text}</p>;
}

function Report({ data, versions }: { data: TStudioVoicesServiceHealth; versions: string }) {
  const localize = useLocalize();
  if (!data.configured) {
    return <Line good text={localize('com_admin_voices_service_unconfigured')} />;
  }
  if (!data.reachable) {
    return (
      <Line
        good={false}
        text={localize('com_admin_voices_service_unreachable', { 0: data.errorCode ?? '-' })}
      />
    );
  }
  return (
    <>
      <p className={data.ok ? 'text-status-success' : 'text-text-destructive'}>
        {localize(data.ok ? 'com_admin_voices_service_ok' : 'com_admin_voices_service_not_ok')}
      </p>
      <Line
        good={data.engine?.checkpoint === true}
        text={localize(
          data.engine?.checkpoint
            ? 'com_admin_voices_service_model_ok'
            : 'com_admin_voices_service_model_missing',
        )}
      />
      <Line
        good={data.piper?.reachable === true}
        text={localize(
          data.piper?.reachable
            ? 'com_admin_voices_service_base_ok'
            : 'com_admin_voices_service_base_down',
        )}
      />
      {versions !== '' && (
        <p className="text-text-secondary" dir="ltr">
          {localize('com_admin_voices_service_versions', { 0: versions })}
        </p>
      )}
    </>
  );
}

/**
 * Route B's services, checked on demand: whether they answer, the library versions, whether the
 * voice model loaded and whether the base voice service answers. Nothing is read until asked.
 */
export default function ServiceHealth() {
  const localize = useLocalize();
  const service = useAdminVoicesServiceQuery();
  const data = service.data;
  const versions = data?.engine
    ? (['torch', 'numpy', 'librosa'] as const)
        .map((name) => (data.engine?.[name] ? `${name} ${data.engine[name]}` : null))
        .filter(Boolean)
        .join('، ')
    : '';

  return (
    <section
      aria-labelledby="voices-service-title"
      className="border-border-light space-y-2 rounded-lg border p-3"
      data-testid="voices-service"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="voices-service-title" className="text-text-primary flex-1 text-sm font-medium">
          {localize('com_admin_voices_service_title')}
        </h3>
        <Button
          size="compact"
          variant="outline"
          onClick={() => service.refetch()}
          disabled={service.isFetching}
          aria-busy={service.isFetching}
        >
          {service.isFetching && <Spinner className="size-3" />}
          {localize('com_admin_voices_service_check')}
        </Button>
      </div>
      {service.isError && (
        <p role="alert" className="text-text-destructive text-xs">
          {localize('com_admin_voices_service_error')}
        </p>
      )}
      {data != null && (
        <div role="status" className="space-y-1 text-xs">
          <Report data={data} versions={versions} />
        </div>
      )}
    </section>
  );
}

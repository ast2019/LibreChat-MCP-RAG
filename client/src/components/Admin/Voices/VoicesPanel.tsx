import { Skeleton } from '@librechat/client';
import { STUDIO_VOICE_ROUTES } from 'librechat-data-provider';
import { useAdminVoicesQuery } from '~/data-provider';
import UploadForm from './UploadForm';
import { useLocalize } from '~/hooks';
import VoiceCard from './VoiceCard';
import Guidance from './Guidance';

/**
 * The «صداها» tab: record guidance, upload, then compare the offered routes by ear and publish.
 * Route A is shown only when the server offers it; an older server that does not say offers both.
 */
export default function VoicesPanel() {
  const localize = useLocalize();
  const voices = useAdminVoicesQuery();
  const data = voices.data;
  const routes = data?.availableRoutes ?? [...STUDIO_VOICE_ROUTES];
  /** Not shown while loading: production runs without route A, so its copy would only flash */
  const routeA = data != null && routes.includes('a');

  return (
    <section aria-labelledby="admin-voices-title" className="space-y-6">
      <div className="space-y-1">
        <h2 id="admin-voices-title" className="text-text-primary text-lg font-semibold">
          {localize('com_admin_voices_title')}
        </h2>
        <p className="text-text-secondary text-sm">
          {localize(routeA ? 'com_admin_voices_desc' : 'com_admin_voices_desc_single')}
        </p>
      </div>

      <Guidance routeA={routeA} />

      {voices.isLoading && (
        <div role="status" aria-label={localize('com_ui_loading')} className="space-y-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      )}

      {voices.isError && (
        <p role="alert" className="text-text-destructive text-sm">
          {localize('com_admin_voices_load_error')}
        </p>
      )}

      {data != null && !data.enabled && (
        <p role="status" className="border-border-light rounded-lg border p-3 text-sm">
          {localize('com_admin_voices_disabled')}
        </p>
      )}

      {data != null && data.enabled && (
        <>
          <UploadForm limits={data.limits} />
          {data.voices.length === 0 ? (
            <p className="text-text-secondary text-sm" data-testid="voices-empty">
              {localize('com_admin_voices_empty')}
            </p>
          ) : (
            <ul className="space-y-4" aria-label={localize('com_admin_voices_list')}>
              {data.voices.map((voice) => (
                <VoiceCard key={voice.id} voice={voice} routes={routes} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { Skeleton } from '@librechat/client';
import type { TStudioAudioKind } from 'librechat-data-provider';
import { useAdminVoiceAudioQuery } from '~/data-provider';
import { useLocalize } from '~/hooks';

/**
 * An audio player for one recording or sample. The admin routes need the session, so the audio is
 * fetched as a blob and played from an object URL.
 */
export default function AudioSample({
  id,
  kind,
  revision,
  label,
  enabled,
}: {
  id: string;
  kind: TStudioAudioKind;
  /** Changes when the sample is rebuilt, so a stale blob is not reused */
  revision: string;
  label: string;
  enabled: boolean;
}) {
  const localize = useLocalize();
  const audio = useAdminVoiceAudioQuery(id, kind, revision, enabled);
  const [url, setUrl] = useState<string | null>(null);
  const blob = audio.data;

  useEffect(() => {
    if (!(blob instanceof Blob)) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  if (!enabled) {
    return <p className="text-text-secondary text-sm">{localize('com_admin_voices_no_sample')}</p>;
  }
  if (audio.isError) {
    return (
      <p role="alert" className="text-text-destructive text-sm">
        {localize('com_admin_voices_audio_error')}
      </p>
    );
  }
  if (url == null) {
    return <Skeleton className="h-10 w-full" />;
  }
  return (
    <audio controls preload="none" src={url} aria-label={label} className="w-full">
      <track kind="captions" />
    </audio>
  );
}

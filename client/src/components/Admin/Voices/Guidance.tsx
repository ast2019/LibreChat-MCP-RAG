import { useLocalize } from '~/hooks';

/**
 * What to record, so every offered route gets a clean source. No provider is named here, and the
 * route A line is left out when the server does not offer route A.
 */
export default function Guidance({ routeA = true }: { routeA?: boolean }) {
  const localize = useLocalize();
  return (
    <section
      aria-labelledby="voices-guidance-title"
      className="border-border-light bg-surface-secondary space-y-2 rounded-lg border p-4"
      data-testid="voices-guidance"
    >
      <h3 id="voices-guidance-title" className="text-text-primary text-sm font-semibold">
        {localize('com_admin_voices_guidance_title')}
      </h3>
      <ul className="text-text-secondary list-disc space-y-1 ps-5 text-sm">
        <li>{localize('com_admin_voices_guidance_format')}</li>
        <li>{localize('com_admin_voices_guidance_clean')}</li>
        <li>{localize('com_admin_voices_guidance_level')}</li>
        {routeA && <li>{localize('com_admin_voices_guidance_route_a')}</li>}
        <li>{localize('com_admin_voices_guidance_route_b')}</li>
        <li>{localize('com_admin_voices_guidance_tone')}</li>
      </ul>
    </section>
  );
}

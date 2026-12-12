import { useAtom } from 'jotai';
import { Button } from '@librechat/client';
import type { TClipWizardConfigResponse, TClipWizardVoice } from 'librechat-data-provider';
import type { ClipWizardVoiceFilter } from '~/store/clipWizard';
import type { TranslationKeys } from '~/hooks';
import { clipWizardVoiceFilterAtom } from '~/store/clipWizard';
import { useLocalize } from '~/hooks';

type Attribute = keyof ClipWizardVoiceFilter;

const ATTRIBUTES: Attribute[] = ['gender', 'tone', 'age'];

const VALUE_KEYS: Record<string, TranslationKeys> = {
  female: 'com_clipwizard_voice_filter_female',
  male: 'com_clipwizard_voice_filter_male',
  young: 'com_clipwizard_voice_filter_young',
  adult: 'com_clipwizard_voice_filter_adult',
  senior: 'com_clipwizard_voice_filter_senior',
};

const GROUP_KEYS: Record<Attribute, TranslationKeys> = {
  gender: 'com_clipwizard_voice_filter_gender',
  tone: 'com_clipwizard_voice_filter_tone',
  age: 'com_clipwizard_voice_filter_age',
};

/** The values of one attribute the voices carry, in the order they first appear. */
export function filterValues(voices: TClipWizardVoice[], attribute: Attribute): string[] {
  return [...new Set(voices.map((voice) => voice[attribute]).filter((v): v is string => !!v))];
}

/** Voices that match every filter that is not `all`. */
export function filterVoices(
  voices: TClipWizardVoice[],
  filter: ClipWizardVoiceFilter,
): TClipWizardVoice[] {
  return voices.filter((voice) =>
    ATTRIBUTES.every(
      (attribute) => filter[attribute] === 'all' || voice[attribute] === filter[attribute],
    ),
  );
}

/** Gender, tone and age chips; an attribute no voice carries gets no group. */
export default function VoiceFilters({ config }: { config: TClipWizardConfigResponse }) {
  const localize = useLocalize();
  const [filter, setFilter] = useAtom(clipWizardVoiceFilterAtom);
  const groups = ATTRIBUTES.map((attribute) => ({
    attribute,
    values: filterValues(config.voices, attribute),
  })).filter((group) => group.values.length > 0);
  if (groups.length === 0) {
    return null;
  }
  const label = (attribute: Attribute, value: string): string => {
    if (attribute === 'tone') {
      return config.tones?.find((tone) => tone.id === value)?.label ?? value;
    }
    const key = VALUE_KEYS[value];
    return key ? localize(key) : value;
  };
  return (
    <div className="flex flex-col gap-2" data-testid="clipwizard-voice-filters">
      {groups.map(({ attribute, values }) => (
        <div
          key={attribute}
          role="group"
          aria-label={localize(GROUP_KEYS[attribute])}
          className="flex flex-wrap items-center gap-2"
          data-testid={`clipwizard-voice-filter-${attribute}`}
        >
          <span className="text-text-secondary text-xs">{localize(GROUP_KEYS[attribute])}</span>
          {['all', ...values].map((value) => (
            <Button
              key={value}
              size="sm"
              variant={filter[attribute] === value ? 'default' : 'outline'}
              aria-pressed={filter[attribute] === value}
              onClick={() => setFilter({ ...filter, [attribute]: value })}
            >
              {value === 'all'
                ? localize('com_clipwizard_voice_filter_all')
                : label(attribute, value)}
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
}

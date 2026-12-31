import { Dropdown } from '@librechat/client';
import {
  CLIP_TONE_IDS,
  STUDIO_BASE_VOICES,
  STUDIO_VOICE_AGES,
  STUDIO_VOICE_GENDERS,
} from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import { useLocalize } from '~/hooks';

const GENDER_KEYS: Record<(typeof STUDIO_VOICE_GENDERS)[number], TranslationKeys> = {
  female: 'com_admin_voices_gender_female',
  male: 'com_admin_voices_gender_male',
};

const AGE_KEYS: Record<(typeof STUDIO_VOICE_AGES)[number], TranslationKeys> = {
  young: 'com_admin_voices_age_young',
  adult: 'com_admin_voices_age_adult',
  senior: 'com_admin_voices_age_senior',
};

const TONE_KEYS: Record<(typeof CLIP_TONE_IDS)[number], TranslationKeys> = {
  documentary: 'com_admin_voices_tone_documentary',
  news: 'com_admin_voices_tone_news',
  explainer: 'com_admin_voices_tone_explainer',
  storytelling: 'com_admin_voices_tone_storytelling',
  motivational: 'com_admin_voices_tone_motivational',
  advertising: 'com_admin_voices_tone_advertising',
  calm: 'com_admin_voices_tone_calm',
  conversational: 'com_admin_voices_tone_conversational',
  luxury: 'com_admin_voices_tone_luxury',
  children: 'com_admin_voices_tone_children',
  suspense: 'com_admin_voices_tone_suspense',
};

const BASE_VOICE_KEYS: Record<(typeof STUDIO_BASE_VOICES)[number], TranslationKeys> = {
  amir: 'com_admin_voices_base_voice_amir',
  ganji: 'com_admin_voices_base_voice_ganji',
};

type FieldProps = { value: string; onChange: (value: string) => void; idPrefix: string };

function Field({
  label,
  options,
  value,
  onChange,
  idPrefix,
  name,
}: FieldProps & { label: string; name: string; options: { value: string; label: string }[] }) {
  return (
    <div className="space-y-1">
      <span id={`${idPrefix}-${name}-label`} className="text-text-secondary block text-sm">
        {label}
      </span>
      <Dropdown
        variant="compact"
        value={value}
        options={options}
        onChange={onChange}
        aria-labelledby={`${idPrefix}-${name}-label`}
        testId={`${idPrefix}-${name}`}
        sizeClasses="z-50"
      />
    </div>
  );
}

export function LangField(props: FieldProps) {
  const localize = useLocalize();
  return (
    <Field
      {...props}
      name="lang"
      label={localize('com_admin_voices_lang')}
      options={[
        { value: 'fa', label: localize('com_admin_voices_lang_fa') },
        { value: 'en', label: localize('com_admin_voices_lang_en') },
      ]}
    />
  );
}

export function GenderField(props: FieldProps) {
  const localize = useLocalize();
  return (
    <Field
      {...props}
      name="gender"
      label={localize('com_admin_voices_gender')}
      options={STUDIO_VOICE_GENDERS.map((value) => ({
        value,
        label: localize(GENDER_KEYS[value]),
      }))}
    />
  );
}

export function ToneField(props: FieldProps) {
  const localize = useLocalize();
  return (
    <Field
      {...props}
      name="tone"
      label={localize('com_admin_voices_tone')}
      options={[
        { value: '', label: localize('com_admin_voices_tone_none') },
        ...CLIP_TONE_IDS.map((value) => ({ value, label: localize(TONE_KEYS[value]) })),
      ]}
    />
  );
}

export function AgeField(props: FieldProps) {
  const localize = useLocalize();
  return (
    <Field
      {...props}
      name="age"
      label={localize('com_admin_voices_age')}
      options={[
        { value: '', label: localize('com_admin_voices_age_none') },
        ...STUDIO_VOICE_AGES.map((value) => ({ value, label: localize(AGE_KEYS[value]) })),
      ]}
    />
  );
}

/** Route B's base voice: by gender (empty) or one of the bundled Persian base voices. */
export function BaseVoiceField(props: FieldProps) {
  const localize = useLocalize();
  return (
    <Field
      {...props}
      name="base-voice"
      label={localize('com_admin_voices_base_voice')}
      options={[
        { value: '', label: localize('com_admin_voices_base_voice_auto') },
        ...STUDIO_BASE_VOICES.map((value) => ({ value, label: localize(BASE_VOICE_KEYS[value]) })),
      ]}
    />
  );
}

export function useBaseVoiceLabel() {
  const localize = useLocalize();
  return (id?: string) =>
    id != null && id in BASE_VOICE_KEYS
      ? localize(BASE_VOICE_KEYS[id as keyof typeof BASE_VOICE_KEYS])
      : id;
}

/** The tone label for a stored tone id, or the id itself when it is not one of the built-in ones. */
export function useToneLabel() {
  const localize = useLocalize();
  return (id?: string) => {
    if (id == null || id === '') {
      return undefined;
    }
    return id in TONE_KEYS ? localize(TONE_KEYS[id as keyof typeof TONE_KEYS]) : id;
  };
}

export function useGenderLabel() {
  const localize = useLocalize();
  return (id: string) =>
    id in GENDER_KEYS ? localize(GENDER_KEYS[id as keyof typeof GENDER_KEYS]) : id;
}

export function useAgeLabel() {
  const localize = useLocalize();
  return (id?: string) =>
    id != null && id in AGE_KEYS ? localize(AGE_KEYS[id as keyof typeof AGE_KEYS]) : undefined;
}

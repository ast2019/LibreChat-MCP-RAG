import { z } from 'zod';

/**
 * Studio voices: recordings the owner uploads in the back office. Each one can be built on two
 * routes (A: a hosted voice clone, B: a self-hosted converter), compared by ear, then published
 * into the clip wizard's voice list. Users never learn which route made a voice.
 */

export const STUDIO_VOICE_ROUTES = ['a', 'b'] as const;
export type TStudioVoiceRoute = (typeof STUDIO_VOICE_ROUTES)[number];

export const STUDIO_VOICE_GENDERS = ['female', 'male'] as const;
export const STUDIO_VOICE_AGES = ['young', 'adult', 'senior'] as const;
export const STUDIO_VOICE_LANGS = ['fa', 'en'] as const;
export const STUDIO_VOICE_STATUSES = ['draft', 'building', 'ready', 'failed'] as const;
export const STUDIO_ROUTE_STATES = ['idle', 'building', 'ready', 'failed'] as const;

export type TStudioVoiceStatus = (typeof STUDIO_VOICE_STATUSES)[number];
export type TStudioRouteState = (typeof STUDIO_ROUTE_STATES)[number];

/**
 * Persian base voices route B converts (the `piper` service). Only licence-clear (CC0 dataset)
 * voices are bundled. Neither is a female voice: `amir` is male and `ganji` is fine-tuned from it.
 * The other fa_IR Piper voices are not licence-clear (`gyro`: "see URL", `magnoliasis`: no licence)
 * or not reviewed, so a female recording is converted from a male base until one is added.
 */
export const STUDIO_BASE_VOICES = ['amir', 'ganji'] as const;
export type TStudioBaseVoice = (typeof STUDIO_BASE_VOICES)[number];
/** The bundled base voices that are female; empty while no licence-clear one exists */
export const STUDIO_FEMALE_BASE_VOICES: readonly TStudioBaseVoice[] = [];

/** The id a studio voice gets in the wizard catalogue. */
export const STUDIO_VOICE_ID = /^studio-[a-z0-9][a-z0-9-]{1,40}$/;

/** `clipTools.studioVoices`: off by default, so a deployment without it behaves as before. */
export const clipStudioVoicesSchema = z.object({
  enabled: z.boolean().default(false),
  /** Largest recording in MB; the upload stream is cut as soon as it passes this */
  maxUploadMb: z.number().int().min(1).max(500).default(100),
  /** Shortest and longest recording in seconds, read from the audio itself */
  minSeconds: z.number().int().min(1).max(600).default(10),
  maxSeconds: z.number().int().min(10).max(3600).default(600),
  /** Most studio voices stored at once */
  maxVoices: z.number().int().min(1).max(200).default(30),
  /** The line each sample speaks (8 to 12 seconds read aloud) */
  sampleTextFa: z
    .string()
    .min(10)
    .max(400)
    .default(
      'سلام، من صدای شما برای روایت کلیپ هستم. هر متنی بدهید، با همین لحن و آرامش برایتان میخوانم.',
    ),
  sampleTextEn: z
    .string()
    .min(10)
    .max(400)
    .default(
      'Hello, I am the voice that will narrate your clip. Give me any text and I will read it for you in this tone, calmly and clearly.',
    ),
  /** Route A, a hosted voice clone (ELEVENLABS_API_KEY) */
  elevenlabs: z
    .object({
      model: z.string().min(1).max(60).default('eleven_v3'),
      stability: z.number().min(0).max(1).default(0.5),
      similarity: z.number().min(0).max(1).default(0.75),
      /** USD assumed and held per 1000 characters of narration */
      estimateUsdPerKChar: z.number().min(0).max(100).default(0.3),
    })
    .default({}),
  /** Route B, the self-hosted voice service (VOICES_SERVICE_URL, CPU only) */
  selfhosted: z
    .object({
      estimateUsdPerKChar: z.number().min(0).max(100).default(0.02),
      /**
       * Seconds one call to the voice service may take. The service's own queue wait
       * (VOICES_QUEUE_TIMEOUT_S, 60 s) is cut to half of this, so it answers before the api gives up.
       */
      timeoutSec: z.number().int().min(5).max(900).default(120),
      /** The base Persian voice route B converts when nothing else picks one; only open-data voices */
      piperVoice: z.enum(STUDIO_BASE_VOICES).default('amir'),
      /**
       * The base voice by the studio voice's gender, when the voice has no choice of its own
       * (`baseVoice`). Unset genders use `piperVoice`.
       */
      baseVoiceByGender: z
        .object({
          female: z.enum(STUDIO_BASE_VOICES).optional(),
          male: z.enum(STUDIO_BASE_VOICES).optional(),
        })
        .default({}),
    })
    .default({}),
});

export type TClipStudioVoicesConfig = z.infer<typeof clipStudioVoicesSchema>;

export const studioVoiceMetaSchema = z.object({
  label: z.string().trim().min(1).max(60),
  lang: z.enum(STUDIO_VOICE_LANGS),
  gender: z.enum(STUDIO_VOICE_GENDERS),
  /** A narration tone id (`clipTools.tones`) the voice suits; free text is refused */
  tone: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{1,39}$/)
    .optional(),
  age: z.enum(STUDIO_VOICE_AGES).optional(),
  /** Route B's base voice for this recording; by gender (`selfhosted.baseVoiceByGender`) when absent */
  baseVoice: z.enum(STUDIO_BASE_VOICES).optional(),
});

export type TStudioVoiceMeta = z.infer<typeof studioVoiceMetaSchema>;

/** The language is fixed at upload: samples and route B are built for it, so an edit cannot change it. */
export const studioVoiceUpdateSchema = studioVoiceMetaSchema
  .omit({ lang: true })
  /** `null` goes back to the base voice picked by gender */
  .extend({ baseVoice: z.enum(STUDIO_BASE_VOICES).nullable() })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'nothing to update' });

export type TStudioVoiceUpdate = z.infer<typeof studioVoiceUpdateSchema>;

export const studioVoiceBuildSchema = z.object({
  /** Routes to (re)build; every available route when omitted */
  routes: z.array(z.enum(STUDIO_VOICE_ROUTES)).min(1).max(2).optional(),
});
export type TStudioVoiceBuildRequest = z.infer<typeof studioVoiceBuildSchema>;

export const studioVoiceChooseSchema = z.object({ route: z.enum(STUDIO_VOICE_ROUTES) });
export type TStudioVoiceChooseRequest = z.infer<typeof studioVoiceChooseSchema>;

export interface TStudioVoiceRouteInfo {
  state: TStudioRouteState;
  /** Stable failure code, never provider text */
  errorCode?: string;
  /** A sample is stored and can be played */
  hasSample: boolean;
  /** Route B: the base voice it converts (the voice's own choice, else by gender) */
  baseVoice?: TStudioBaseVoice;
  /** Route B: the app version that rebuilt it by itself after a fixed failure (once per version) */
  autoRebuiltFor?: string;
}

/** One studio voice as the back office sees it. */
export interface TStudioVoice extends TStudioVoiceMeta {
  /** The catalogue id (`studio-<slug>`) */
  id: string;
  status: TStudioVoiceStatus;
  published: boolean;
  chosenRoute: TStudioVoiceRoute | null;
  recording: { durationSec: number; bytes: number; sampleRate?: number; sha256: string };
  routes: Record<TStudioVoiceRoute, TStudioVoiceRouteInfo>;
  createdAt?: string;
  updatedAt?: string;
}

export interface TStudioVoiceListResponse {
  enabled: boolean;
  /**
   * The routes this server can build and publish. Route A needs the hosted clone's key; without it
   * only `['b']` is offered. Older servers omit the field, which means both routes.
   */
  availableRoutes?: TStudioVoiceRoute[];
  voices: TStudioVoice[];
  limits: { maxUploadMb: number; minSeconds: number; maxSeconds: number; maxVoices: number };
  /** The running app version (route B failures are rebuilt once per version) */
  appVersion?: string;
}

/** `POST /api/admin/voices/rebuild-failed`: the voices whose route B was queued again. */
export interface TStudioVoiceRebuildResponse {
  queued: string[];
}

/** `GET /api/admin/voices/service`: the route B services' deep health, versions only. */
export interface TStudioVoicesServiceHealth {
  /** VOICES_SERVICE_URL and VOICES_SERVICE_TOKEN are set */
  configured: boolean;
  /** The voices service answered */
  reachable: boolean;
  /** Everything needed to convert is there */
  ok: boolean;
  engine?: {
    torch?: string | null;
    numpy?: string | null;
    librosa?: string | null;
    checkpoint: boolean;
  };
  piper?: { reachable: boolean; voices?: string[] };
  /** Why it could not be read (a stable code) */
  errorCode?: string;
}

/** Which audio the back office plays. */
export const STUDIO_AUDIO_KINDS = ['original', 'a', 'b'] as const;
export type TStudioAudioKind = (typeof STUDIO_AUDIO_KINDS)[number];

/** Stable error codes the studio voice endpoints answer with; the client maps them to copy. */
export const STUDIO_VOICE_ERROR_CODES = [
  'disabled',
  'invalid_request',
  'not_found',
  'invalid_audio',
  'audio_too_short',
  'audio_too_long',
  'upload_too_large',
  'limit_reached',
  'not_ready',
  'route_not_ready',
  'busy',
  /** The route is the published one; unpublish before rebuilding it */
  'route_published',
  /** The route cannot be used on this server (route A without its key) */
  'route_unavailable',
  'provider_failed',
  /** Route B has no base voice for the recording's language */
  'unsupported_lang',
  'storage_failed',
  'server_error',
] as const;
export type TStudioVoiceErrorCode = (typeof STUDIO_VOICE_ERROR_CODES)[number];

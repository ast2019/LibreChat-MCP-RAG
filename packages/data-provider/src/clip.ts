import { z } from 'zod';
import { clipStudioVoicesSchema, STUDIO_VOICE_AGES, STUDIO_VOICE_GENDERS } from './clipStudioVoice';
import { clipToneSchema, DEFAULT_CLIP_TONES } from './clipTone';
import { clipWizardConfigSchema } from './clipWizard';

/** In-chat tool that builds a storyboard motion clip on the HiveGPT Remotion worker. */
export enum ClipTools {
  clip = 'create_remotion_clip',
}

export const CLIP_TOOL_NAMES: readonly string[] = Object.values(ClipTools);

/** Deployment skills that declare the clip tool. */
export const CLIP_TOOL_SKILLS: Readonly<Record<ClipTools, readonly string[]>> = {
  [ClipTools.clip]: ['clip-builder'],
};

/** The file context generated clip files are stored under. */
export const CLIP_FILE_CONTEXT = 'clip_generation';

/** Key of the files a clip tool saved, on its tool artifact. */
export const CLIP_ARTIFACT_KEY = 'clip_files';

/**
 * Longest clip any deployment may allow, in seconds. Raised from 180 to 300; the default clip
 * length stays 90 and an owner opts in per deployment (`maxDurationSec`, with `renderTimeoutSec`).
 */
export const CLIP_HARD_MAX_DURATION_SEC = 300;

/** One narration voice the clip builder offers (a row of the `clipTools.voices` catalogue). */
export const clipVoiceSchema = z
  .object({
    /** Id the model passes as `audio.voice` */
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,59}$/),
    /** Persian name the user picks by */
    label: z.string().min(1).max(60),
    lang: z.enum(['fa', 'en']),
    /**
     * `edge` runs on the render worker; `openrouter` goes through `media.speech` and is billed;
     * `elevenlabs` and `selfhosted` are studio voices, added at run time from the back office
     * (not written in yaml) and billed by `clipTools.studioVoices`
     */
    provider: z.enum(['edge', 'openrouter', 'elevenlabs', 'selfhosted']),
    /** Edge voice name (fa-IR-DilaraNeural), or the provider's voice (Kore) */
    voice: z.string().min(1).max(60),
    /** Speech model, required for `openrouter` */
    model: z.string().min(1).max(100).optional(),
    /** Audio format the model returns; `media.speech.format` when unset (`pcm` is saved as WAV) */
    format: z.enum(['mp3', 'wav', 'pcm']).optional(),
    /** USD held and assumed per 1000 characters when the provider reports no cost; `media.speech.estimateUsd` per call when unset */
    estimateUsdPerKChar: z.number().min(0).max(100).optional(),
    /**
     * Persian TTS models only (`google/gemini-3.8-flash-tts`, `google/gemini-3.8-flash-lite-tts`,
     * `elevenlabs/eleven-v4`, `elevenlabs/eleven-v4-turbo`): the product persona (an optional
     * reading role), the performance preset and the text mode. Combinations the model does not
     * support are refused with a message, never changed.
     */
    personaId: z
      .enum(['support_agent', 'documentary_narrator', 'friendly_host', 'storyteller'])
      .optional(),
    stylePreset: z.enum(['neutral', 'warm', 'curious', 'dramatic', 'whisper']).optional(),
    /** `optimized` rewrites numbers, times, dates and ticket numbers for clearer reading; `original` speaks the text as written */
    textMode: z.enum(['original', 'optimized']).optional(),
    /** Who the voice sounds like, for the wizard's filters */
    gender: z.enum(STUDIO_VOICE_GENDERS).optional(),
    /** A `clipTools.tones` id the voice suits */
    tone: z.string().min(1).max(40).optional(),
    age: z.enum(STUDIO_VOICE_AGES).optional(),
    /** Studio voices: route and recording hash, so a new recording or route gets a new sample */
    revision: z
      .string()
      .regex(/^[ab][a-f0-9]{16}$/)
      .optional(),
  })
  .refine((entry) => entry.provider !== 'openrouter' || Boolean(entry.model), {
    message: 'model is required for the openrouter provider',
    path: ['model'],
  });

export type TClipVoice = z.infer<typeof clipVoiceSchema>;

/** The narration voices offered when `clipTools.voices` is not set (Edge, as before). */
export const DEFAULT_CLIP_VOICES: TClipVoice[] = [
  {
    id: 'fa-IR-DilaraNeural',
    label: 'دیلارا',
    lang: 'fa',
    provider: 'edge',
    voice: 'fa-IR-DilaraNeural',
  },
  {
    id: 'fa-IR-FaridNeural',
    label: 'فرید',
    lang: 'fa',
    provider: 'edge',
    voice: 'fa-IR-FaridNeural',
  },
  {
    id: 'en-US-JennyNeural',
    label: 'جنی',
    lang: 'en',
    provider: 'edge',
    voice: 'en-US-JennyNeural',
  },
];

export const clipToolsSchema = z.object({
  /** Storyboard motion clips from the «کلیپ‌ساز» row */
  clip: z.boolean().default(true),
  /** Longest clip, in seconds (hard cap 300) */
  maxDurationSec: z.number().int().min(5).max(CLIP_HARD_MAX_DURATION_SEC).default(90),
  /** Short side of the output in pixels (9:16 at 720 is 720×1280). Keep 720 to limit load. */
  height: z.number().int().min(360).max(1080).default(720),
  /** Most scenes in one storyboard */
  maxScenes: z.number().int().min(1).max(30).default(20),
  /** Clip jobs one user may have rendering or waiting at once */
  maxJobsPerUser: z.number().int().min(1).max(5).default(1),
  /** Render budget per clip on the worker, in seconds (sent with each job) */
  renderTimeoutSec: z.number().int().min(60).max(1800).default(600),
  /**
   * Assumed render seconds per second of clip, for the wizard's time estimate (an assumption, not
   * a measurement: time a real render on the worker and set it). A clip whose estimate is over
   * `renderTimeoutSec` is flagged before the user renders.
   */
  renderSecPerClipSec: z.number().min(0.1).max(60).default(2),
  /** How long a job may wait in the worker queue before it is given up, in seconds */
  queueTimeoutSec: z.number().int().min(60).max(3600).default(900),
  /** Key-frame previews (renderStill) the model may ask for before the full render */
  preview: z.boolean().default(true),
  /** How long the worker may spend on one preview, in seconds (it stops the render after) */
  previewTimeoutSec: z.number().int().min(10).max(600).default(120),
  /** Most key frames in one preview (one per scene from the start) */
  previewStills: z.number().int().min(1).max(30).default(6),
  /**
   * Images and audio one clip may send to the worker, in MB of file bytes. The worker's body
   * limit (REMOTION_BODY_LIMIT_MB, 80) counts base64, a third larger; keep this under 3/4 of it.
   */
  maxAssetMb: z.number().int().min(1).max(150).default(55),
  /** Times a clip submit is retried after a worker 5xx or a network failure before it fails */
  submitRetries: z.number().int().min(0).max(10).default(3),
  /** Narration with word-synced captions */
  captions: z.boolean().default(true),
  /** Narration voices the user may pick from; the first entry of the clip's language is the default */
  voices: z.array(clipVoiceSchema).min(1).max(30).default(DEFAULT_CLIP_VOICES),
  /**
   * Narration tones, separate from the voice: each carries a Persian Gemini instruction, an
   * ElevenLabs v4 tag, suggested voice ids and a speed factor for the duration estimate.
   */
  tones: z.array(clipToneSchema).max(30).default(DEFAULT_CLIP_TONES),
  /** Bundled CC0 background music with ducking under narration */
  music: z.boolean().default(true),
  /** AI images generated for a clip (opt-in per storyboard), charged like the image tool */
  aiImages: z.boolean().default(false),
  /** Most AI images in one clip */
  maxAiImages: z.number().int().min(1).max(8).default(3),
  /** Pexels stock photos, only when the server has PEXELS_API_KEY */
  stockImages: z.boolean().default(true),
  /** Most stock photos in one clip */
  maxStockImages: z.number().int().min(1).max(12).default(6),
  /**
   * Which stock sources a clip may use (each also needs `stockImages` and, except Openverse, its
   * key in the environment: PEXELS_API_KEY, UNSPLASH_ACCESS_KEY, PIXABAY_API_KEY). Openverse
   * needs no key and is off by default; only CC0 and public domain results are used.
   */
  stockSources: z
    .object({
      pexels: z.boolean().default(true),
      unsplash: z.boolean().default(true),
      pixabay: z.boolean().default(true),
      openverse: z.boolean().default(false),
    })
    .default({}),
  /**
   * Open-licence footage and photo sources that need no key. Each is off until switched on here
   * (and `stockImages` stays on). Only CC0, public domain, CC BY and CC BY-SA results are used.
   */
  footage: z
    .object({
      sources: z
        .object({
          /** Wikimedia Commons, filtered by the licence name Commons reports */
          wikimedia: z.boolean().default(false),
          /** NASA image and video library (credit the source; no endorsement is implied) */
          nasa: z.boolean().default(false),
          /** Internet Archive, only the collections listed in `archiveCollections` */
          archive: z.boolean().default(false),
        })
        .default({}),
      /** Internet Archive collection ids that may be searched; empty keeps the archive off */
      archiveCollections: z
        .array(z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/))
        .max(20)
        .default([]),
      /** Candidates one scene search returns, across all active sources */
      maxCandidates: z.number().int().min(1).max(12).default(6),
      /** Contact (email or URL) added to the User-Agent these sources are called with */
      contact: z.string().max(200).default(''),
      /** Largest Internet Archive video offered, in MB (the stock download itself stops at 25 MB) */
      archiveMaxMb: z.number().int().min(1).max(25).default(25),
      /** Largest search thumbnail the server accepts, in KB */
      thumbMaxKb: z.number().int().min(1).max(5000).default(400),
      /** Seconds a footage source may take to answer */
      timeoutSec: z.number().int().min(3).max(60).default(15),
      /** Pause between two calls to the same source, in milliseconds (low request rate) */
      minIntervalMs: z.number().int().min(0).max(5000).default(300),
    })
    .default({}),
  /**
   * The user's own video, sent as a streamed multipart upload (not base64), checked with ffprobe,
   * converted to a 720p proxy and kept on the shared `clip-assets` volume. Off by default. The
   * ffmpeg and ffprobe paths come from CLIP_FFMPEG_PATH and CLIP_FFPROBE_PATH (default: on PATH).
   */
  uploads: z
    .object({
      enabled: z.boolean().default(false),
      /** Largest upload in MB; the stream is cut as soon as it passes this */
      maxUploadMb: z.number().int().min(1).max(500).default(200),
      /** Longest video in seconds */
      maxSeconds: z.number().int().min(1).max(600).default(180),
      /** All of one user's converted files together, in MB */
      userQuotaMb: z.number().int().min(1).max(100000).default(2000),
      /** Files one user may keep at once */
      maxUploadsPerUser: z.number().int().min(1).max(200).default(20),
      /** Hours a file is kept before cleanup removes it (unless its project still exists) */
      ttlHours: z.number().int().min(1).max(8760).default(72),
      /** Shared volume the api writes and the render worker reads */
      dir: z.string().min(1).max(300).default('/data/clip-assets'),
      /** Conversions (ffmpeg) running at once; more wait their turn */
      maxConversions: z.number().int().min(1).max(8).default(2),
      /** Seconds one ffprobe or ffmpeg run may take */
      timeoutSec: z.number().int().min(10).max(3600).default(600),
    })
    .default({}),
  /**
   * The effects engine (HyperFrames worker, HYPERFRAMES_SERVICE_URL/TOKEN): vetted templates with
   * JSON props, no footage needed. Off by default so other deployments keep the storyboard engine
   * only; the user never sees the engine's name («افکت‌دار» in the wizard).
   */
  hyperframes: z
    .object({
      enabled: z.boolean().default(false),
      /** Template ids the planner and the worker may use; empty allows none */
      templates: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/))
        .max(100)
        .default([]),
      /** Render budget per effects clip on its worker, in seconds */
      timeoutSec: z.number().int().min(60).max(1800).default(600),
      /** Effects renders the worker runs at once (informational; the worker reads HYPERFRAMES_MAX_CONCURRENT) */
      maxConcurrent: z.number().int().min(1).max(4).default(1),
      /** Effects jobs that may wait on the worker (informational; the worker reads HYPERFRAMES_MAX_QUEUE) */
      maxQueue: z.number().int().min(1).max(40).default(4),
    })
    .default({}),
  /**
   * Studio voices: recordings the owner uploads in the back office, built into cloned voices and
   * published into the wizard's voice list. Off by default; no voice appears while it is off.
   */
  studioVoices: clipStudioVoicesSchema.default({}),
  /** Remotion renders the worker runs at once (informational; the worker reads REMOTION_MAX_CONCURRENT) */
  maxConcurrent: z.number().int().min(1).max(4).default(1),
  /** The dedicated clip builder page (a step-by-step wizard) */
  wizard: clipWizardConfigSchema.default({}),
});

export type TClipToolsConfig = z.infer<typeof clipToolsSchema>;

/** Which clip tools ordinary chats offer, for the composer's «ساختن» row. */
export type TClipToolsStartupConfig = {
  clip: boolean;
  /** The wizard page is on; access is checked by its endpoints */
  wizard?: boolean;
};

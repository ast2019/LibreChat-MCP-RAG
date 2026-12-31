import { Schema } from 'mongoose';
import { SystemRoles, STATEFUL_CODE_ENVIRONMENTS } from 'librechat-data-provider';
import { applySearchTokens } from '~/models/plugins/searchTokens';
import { USER_SEARCH_TOKEN_FIELDS } from '~/utils/search';
import { IUser } from '~/types';

// Session sub-schema
const SessionSchema = new Schema(
  {
    refreshToken: {
      type: String,
      default: '',
    },
  },
  { _id: false },
);

// Backup code sub-schema
const BackupCodeSchema = new Schema(
  {
    codeHash: { type: String, required: true },
    used: { type: Boolean, default: false },
    usedAt: { type: Date, default: null },
  },
  { _id: false },
);

const userSchema: Schema<IUser> = new Schema<IUser>(
  {
    name: {
      type: String,
    },
    username: {
      type: String,
      lowercase: true,
      default: '',
    },
    /** Optional since phone registration; `validate` below requires email or phone. */
    email: {
      type: String,
      lowercase: true,
      match: [/\S+@\S+\.\S+/, 'is invalid'],
      index: true,
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    /** Set when a confirmed email change commits; password resets use it to refuse
     * address-less legacy tokens that a mixed-version deployment could still mint. */
    emailChangedAt: {
      type: Date,
    },
    /** E.164 mobile number, normalized before it reaches the schema (e.g. `+989121234567`). */
    phone: {
      type: String,
      trim: true,
      match: [/^\+[1-9]\d{7,14}$/, 'is invalid'],
    },
    phoneVerified: {
      type: Boolean,
      default: false,
    },
    /** The user's own invite code (`/register?ref=…`), made the first time they open it. */
    referralCode: {
      type: String,
      trim: true,
    },
    /** Who invited this user; set once, within a few days of signing up. */
    referredBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    /** When the invite reward for this user was paid, to both sides; set once. */
    referralRewardedAt: {
      type: Date,
    },
    password: {
      type: String,
      trim: true,
      minlength: 8,
      maxlength: 128,
      select: false,
    },
    avatar: {
      type: String,
      required: false,
    },
    provider: {
      type: String,
      required: true,
      default: 'local',
    },
    role: {
      type: String,
      default: SystemRoles.USER,
    },
    googleId: {
      type: String,
    },
    facebookId: {
      type: String,
    },
    openidId: {
      type: String,
    },
    openidIssuer: {
      type: String,
    },
    samlId: {
      type: String,
    },
    ldapId: {
      type: String,
    },
    githubId: {
      type: String,
    },
    discordId: {
      type: String,
    },
    appleId: {
      type: String,
    },
    plugins: {
      type: Array,
    },
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    twoFactorEnrolledAt: {
      type: Date,
      default: null,
    },
    totpSecret: {
      type: String,
      select: false,
    },
    backupCodes: {
      type: [BackupCodeSchema],
      select: false,
    },
    pendingTotpSecret: {
      type: String,
      select: false,
    },
    pendingBackupCodes: {
      type: [BackupCodeSchema],
      select: false,
      default: undefined,
    },
    /**
     * Instant of the last credential change (password reset). Access tokens issued
     * before it are rejected at JWT verification, so a token that outlives the reset
     * cannot keep authenticating.
     */
    credentialsChangedAt: {
      type: Date,
    },
    twoFactorAcknowledgementNonceHash: {
      type: String,
      select: false,
      default: null,
    },
    twoFactorFinalizationNonceHash: {
      type: String,
      select: false,
      default: null,
    },
    refreshToken: {
      type: [SessionSchema],
    },
    expiresAt: {
      type: Date,
      expires: 604800, // 7 days in seconds
    },
    termsAccepted: {
      type: Boolean,
      default: false,
    },
    termsAcceptedAt: {
      type: Date,
      default: null,
    },
    /** Set only when termsAcceptedAt was backfilled rather than recorded at acceptance. */
    termsAcceptedSource: {
      type: String,
      enum: ['migration'],
    },
    agentTriggerDeletionStartedAt: {
      type: Date,
      select: false,
    },
    subagentAdmissionFences: {
      type: [
        {
          token: { type: String, required: true },
          expiresAt: { type: Date, required: true },
        },
      ],
      _id: false,
      select: false,
      default: undefined,
    },
    personalization: {
      type: {
        memories: {
          type: Boolean,
          default: true,
        },
        statefulCodeEnvironment: {
          type: String,
          enum: STATEFUL_CODE_ENVIRONMENTS,
          default: 'user',
        },
        /** The image model the user last chose; unset uses the deployment's default */
        imageModel: {
          type: String,
          maxlength: 200,
        },
      },
      default: {},
    },
    /** Per-user grant (`true`) or denial (`false`) of the programming API; unset follows the role. */
    apiAccess: {
      type: Boolean,
      default: undefined,
    },
    /** Per-user grant (`true`) or denial (`false`) of image/video/speech generation; unset follows
     *  the deployment rule (paid packs only by default). */
    mediaAccess: {
      type: Boolean,
      default: undefined,
    },
    /** Per-user grant (`true`) or denial (`false`) of the agent browser; unset follows the
     *  pack. Admins always have it. */
    browserAccess: {
      type: Boolean,
      default: undefined,
    },
    /** Per-user grant (`true`) or denial (`false`) of Attached VM pairing; unset denies.
     *  Admins always have it. Packs do not grant this. */
    attachVmAccess: {
      type: Boolean,
      default: undefined,
    },
    /** Per-user grant (`true`) or denial (`false`) of the shared Higgsfield account; unset denies.
     *  Admins always have it. Packs and media access do not grant this. */
    higgsfieldAccess: {
      type: Boolean,
      default: undefined,
    },
    /** Per-user grant (`true`) or denial (`false`) of a personal Hermes Agent; unset follows the
     *  pack. Admins always have it. */
    hermesAccess: {
      type: Boolean,
      default: undefined,
    },
    /** The current balance pack, copied from the balance on each grant, so the pack's `grants`
     *  travel on the loaded user. Unset for a user never granted a pack. */
    packId: {
      type: String,
      default: undefined,
    },
    /** Active Claude time-pack id; independent of credit `packId`. */
    timePackId: {
      type: String,
      default: undefined,
    },
    timePackLabel: {
      type: String,
      default: undefined,
    },
    timePackExpiresAt: {
      type: Date,
      default: undefined,
    },
    timePackGrantedAt: {
      type: Date,
      default: undefined,
    },
    /** Dedicated custom endpoint for the active time pack (e.g. ClaudeTime). */
    timePackEndpoint: {
      type: String,
      default: undefined,
    },
    /** Balance-record revision the time-pack fields above were copied from. */
    timePackRevision: {
      type: Number,
      default: undefined,
      select: false,
    },
    /** Per-user grant or denial of local/private model specs; an unset key follows the role. */
    modelAccess: {
      type: {
        _id: false,
        local: { type: Boolean },
        private: { type: Boolean },
      },
      default: undefined,
    },
    favorites: {
      type: [
        {
          _id: false,
          agentId: { type: String, maxlength: 256 },
          model: { type: String, maxlength: 256 },
          endpoint: { type: String, maxlength: 256 },
          spec: { type: String, maxlength: 256 },
        },
      ],
      default: [],
    },
    /** Display order for the sidebar's Pinned section: favorite and pinned-chat
     *  entry keys interleaved (`agent:`, `spec:`, `model:`, `convo:` prefixes).
     *  Keys whose item no longer exists are ignored; unlisted items keep their
     *  natural order after the listed ones. */
    pinnedOrder: {
      type: [String],
      default: [],
      /** Display-only, and allowed to grow large. Every authentication request
       *  loads the user document, so leaving this selected would put hundreds
       *  of kilobytes on paths that never read it. The pinned-order handler
       *  asks for it explicitly with `+pinnedOrder`. */
      select: false,
    },
    skillStates: {
      type: Map,
      of: Boolean,
      default: () => new Map(),
    },
    /** Field for external source identification (for consistency with TPrincipal schema) */
    idOnTheSource: {
      type: String,
      sparse: true,
    },
    tenantId: {
      type: String,
      index: true,
    },
  },
  { timestamps: true },
);

/**
 * Every account carries at least one identifier. Absent fields are left unset, never `null`
 * or `''`, so the partial unique indexes below ignore them.
 */
userSchema.pre('validate', function (next) {
  if (!this.email && !this.phone) {
    this.invalidate('email', 'email or phone is required');
  }
  next();
});

/**
 * Partial so phone-only accounts (no email) do not collide on a missing value. The key order
 * differs from the legacy non-partial `email_1_tenantId_1` index so both can coexist while
 * `migrateUserIdentityIndexes` swaps them; plain `email` lookups use the field's own index.
 */
userSchema.index(
  { tenantId: 1, email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } },
);
userSchema.index(
  { phone: 1, tenantId: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } },
);
userSchema.index(
  { referralCode: 1, tenantId: 1 },
  { unique: true, partialFilterExpression: { referralCode: { $type: 'string' } } },
);
userSchema.index({ referredBy: 1 }, { partialFilterExpression: { referredBy: { $exists: true } } });
userSchema.index({ role: 1, tenantId: 1 });
userSchema.index({ idOnTheSource: 1, openidIssuer: 1, tenantId: 1 });
/* Tenant first: the popular sort's only predicates are the caller's tenant and
   `favorites.agentId: { $exists: true }`, and a multikey existence field in the leading
   position cannot seek into one tenant, so the count would scan favourites across all of
   them. The rare cleanup that pulls a deleted agent from every user names the tenant too;
   the one that does not (`$in` over a batch of ids) is a maintenance write, not a page. */
userSchema.index({ tenantId: 1, 'favorites.agentId': 1 });
applySearchTokens(userSchema, USER_SEARCH_TOKEN_FIELDS);

const oAuthIdFields = [
  'googleId',
  'facebookId',
  'openidId',
  'samlId',
  'ldapId',
  'githubId',
  'discordId',
  'appleId',
] as const;

for (const field of oAuthIdFields) {
  if (field === 'openidId') {
    userSchema.index(
      { openidId: 1, openidIssuer: 1, tenantId: 1 },
      { unique: true, partialFilterExpression: { openidId: { $exists: true } } },
    );
    continue;
  }

  userSchema.index(
    { [field]: 1, tenantId: 1 },
    { unique: true, partialFilterExpression: { [field]: { $exists: true } } },
  );
}

export default userSchema;

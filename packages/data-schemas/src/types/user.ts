import type {
  TUserFavorite,
  RefillIntervalUnit,
  BalanceRefillMode,
  TUserModelAccess,
  StatefulCodeEnvironment,
} from 'librechat-data-provider';
import type { Document, Types } from 'mongoose';

export interface IUser extends Document {
  _id: Types.ObjectId;
  /**
   * Mongoose's `Document.id` virtual is typed `id?: any`. At runtime it's
   * always `_id.toString()` for a hydrated doc, so narrow to a required
   * string. This also lets `IUser` satisfy Express.User augmentations
   * (the OIDC remote-agent middleware assigns `req.user = IUser` where
   * the project's local `Express.User` requires `id: string`).
   */
  id: string;
  name?: string;
  username?: string;
  /** Absent for accounts registered by phone only; at least one of `email` / `phone` is set. */
  email?: string;
  emailVerified: boolean;
  emailChangedAt?: Date;
  /** E.164 mobile number (e.g. `+989121234567`); unique per tenant when present. */
  phone?: string;
  phoneVerified?: boolean;
  /** The user's own invite code, made the first time they open it. */
  referralCode?: string;
  /** Who invited this user. */
  referredBy?: Types.ObjectId | string;
  /** When the invite reward for this user was paid. */
  referralRewardedAt?: Date;
  password?: string;
  avatar?: string;
  provider: string;
  role?: string;
  googleId?: string;
  facebookId?: string;
  openidId?: string;
  samlId?: string;
  ldapId?: string;
  githubId?: string;
  discordId?: string;
  appleId?: string;
  plugins?: string[];
  openidIssuer?: string;
  twoFactorEnabled?: boolean;
  /**
   * When required enrollment promoted this account. Access tokens are stateless, so this is the
   * cutoff that retires the ones minted while the account still had no second factor.
   */
  twoFactorEnrolledAt?: Date | null;
  totpSecret?: string;
  backupCodes?: Array<{
    codeHash: string;
    used: boolean;
    usedAt?: Date | null;
  }>;
  pendingTotpSecret?: string;
  pendingBackupCodes?: Array<{
    codeHash: string;
    used: boolean;
    usedAt?: Date | null;
  }>;
  /** Instant of the last credential change; bearer tokens issued before it are rejected */
  credentialsChangedAt?: Date | null;
  /** SHA-256 hash of the one-time nonce that authorizes the backup-code acknowledgement step. */
  twoFactorAcknowledgementNonceHash?: string | null;
  /** SHA-256 hash of the one-time nonce that authorizes required-enrollment finalization. */
  twoFactorFinalizationNonceHash?: string | null;
  refreshToken?: Array<{
    refreshToken: string;
  }>;
  expiresAt?: Date;
  termsAccepted?: boolean;
  termsAcceptedAt?: Date | null;
  /** Present only when termsAcceptedAt was backfilled by config/migrate-terms-timestamp.js. */
  termsAcceptedSource?: 'migration';
  /** Internal fence that prevents agent-trigger admission during account deletion. */
  agentTriggerDeletionStartedAt?: Date;
  /** Expiring fences closing subagent admission while bulk deletions drain. */
  subagentAdmissionFences?: Array<{
    token: string;
    expiresAt: Date;
  }>;
  personalization?: {
    memories?: boolean;
    statefulCodeEnvironment?: StatefulCodeEnvironment;
    /** The image model the user last chose */
    imageModel?: string;
  };
  /** Per-user programming API override; unset follows the role. */
  apiAccess?: boolean;
  /** Per-user media generation override; unset follows the deployment rule. */
  mediaAccess?: boolean;
  /** Per-user agent browser override; unset follows the pack. */
  browserAccess?: boolean;
  /** Per-user Attached VM override; unset denies (admins always allowed). */
  attachVmAccess?: boolean | null;
  /** Per-user shared Higgsfield account override; unset denies (admins always allowed). */
  higgsfieldAccess?: boolean | null;
  /** Per-user Hermes Agent override; unset follows the pack (admins always allowed). */
  hermesAccess?: boolean | null;
  /** Per-user grant (`true`) or denial (`false`) of local/private model specs; unset follows the role. */
  modelAccess?: TUserModelAccess;
  /** The current balance pack, copied from the balance on each grant; its `grants` apply. */
  packId?: string;
  /** Active Claude time-pack id; independent of credit `packId`. */
  timePackId?: string;
  timePackLabel?: string;
  /** Stored as Date; API responses may serialize to ISO strings. */
  timePackExpiresAt?: Date | string;
  timePackGrantedAt?: Date | string;
  /** Dedicated custom endpoint for the active time pack. */
  timePackEndpoint?: string;
  /** Balance-record revision the time-pack fields were copied from; not selected by default. */
  timePackRevision?: number;
  favorites?: TUserFavorite[];
  /** Display order for the sidebar's Pinned section: favorite and pinned-chat
   *  entry keys interleaved (`agent:`, `spec:`, `model:`, `convo:` prefixes). */
  pinnedOrder?: string[];
  /** Per-skill active/inactive overrides. Key = skillId, value = active state. */
  skillStates?: Record<string, boolean>;
  createdAt?: Date;
  updatedAt?: Date;
  /** Field for external source identification (for consistency with TPrincipal schema) */
  idOnTheSource?: string;
  tenantId?: string;
  /** Derived search tokens (see `~/utils/search`); `select: false`. */
  nameTokens?: string[];
  emailTokens?: string[];
  usernameTokens?: string[];
  federatedTokens?: OIDCTokens;
  openidTokens?: OIDCTokens;
}

/**
 * Predicates that bind a required two-factor enrollment mutation to the exact state its
 * caller observed. Every supplied field is ANDed into the compare-and-swap filter, so a
 * concurrent regeneration, acknowledgement, or finalization loses the race and fails closed.
 */
export interface TwoFactorEnrollmentGuard {
  pendingTotpSecret?: string;
  pendingBackupCodes?: NonNullable<IUser['pendingBackupCodes']>;
  twoFactorAcknowledgementNonceHash?: string;
  twoFactorFinalizationNonceHash?: string;
}

/** Fields a required two-factor enrollment step may write; `null` clears the stored value. */
export interface TwoFactorEnrollmentUpdate {
  totpSecret?: string | null;
  backupCodes?: NonNullable<IUser['backupCodes']>;
  twoFactorEnabled?: boolean;
  twoFactorEnrolledAt?: Date;
  pendingTotpSecret?: string | null;
  pendingBackupCodes?: NonNullable<IUser['pendingBackupCodes']>;
  twoFactorAcknowledgementNonceHash?: string | null;
  twoFactorFinalizationNonceHash?: string | null;
}

export interface OIDCTokens {
  access_token?: string;
  id_token?: string;
  refresh_token?: string;
  expires_at?: number;
}

export interface BalanceConfig {
  enabled?: boolean;
  startBalance?: number;
  autoRefillEnabled?: boolean;
  refillIntervalValue?: number;
  refillIntervalUnit?: RefillIntervalUnit;
  refillAmount?: number;
  refillMode?: BalanceRefillMode;
  reservationTtlMs?: number;
}

export type CreateUserRequest = Partial<IUser> & ({ email: string } | { phone: string });

/** A user's own fields, without Mongoose document members. */
type UserFields = Omit<IUser, keyof Document>;

/**
 * A stored user as plain data with a storage-neutral id: what `.lean()` queries and `.toObject()`
 * return. New contracts take and return this rather than the `IUser` document type.
 */
export type UserRecord = UserFields & { _id: { toString(): string } };

/** The fields a new user is created with, as plain data. */
export type NewUserData = Partial<UserFields> & ({ email: string } | { phone: string });

/** The created user, or `user_exists` when an account already holds its email or provider identity. */
export type CreateUserIfAbsentResult =
  | { ok: true; value: UserRecord }
  | { ok: false; error: { code: 'user_exists' } };

export interface UserDeleteResult {
  deletedCount: number;
  message: string;
}

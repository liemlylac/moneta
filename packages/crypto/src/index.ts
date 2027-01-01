import { randomBytes } from '@noble/hashes/utils.js';
import { KEY_LENGTH } from './aead.js';

export * from './device-keystore.js';
export * from './identity.js';
export { deriveDeviceId, deviceIdMatches } from './device-id.js';
export * from './device-history.js';
export * from './server-key.js';
export * from './records.js';
export { epochMemberHints } from './epoch-hints.js';
export * from './hpke.js';
export * from './sas.js';
export * from './inbox.js';
export * from './ephemeral.js';
export * from './pickle.js';
export { MemoryKeyStore } from './testing/memory-keystore.js';

export { assessSpace, checkpointDue, completeFloors, inflatedVersions } from './integrity.js';
export { purgeFloors, seenFor, stubsOnTop } from './integrity.js';
export type { CheckpointFloors, DevSeqGap, DevSeqMap, HeldEntry } from './integrity.js';
export type { SpaceIntegrity, StubRef, VersionRef } from './integrity.js';

export { KeyringError, kPub, MAX_MEMBERS, memberKey, parseKeyringPayload } from './keyring.js';
export type { Bundle, BundleRecipient, Covered, CoveredRecord, KeyClass } from './keyring.js';
export type { EpochPayload, KeyringErrorCode, KeyringPayload, KeyringState } from './keyring.js';
export type { KeySharePayload, Member, MemberListPayload, MembershipPayload } from './keyring.js';
export type { Role, SealedBundle, SealedEntry, TransitionInvalidReason } from './keyring.js';

export { buildGenesis, buildLeave, buildLinkedTransitions } from './keyring-writer.js';
export { buildRoleChange, buildTransition, buildWithdrawal } from './keyring-writer.js';
export { KEYRING_SCHEMA_VERSION, KeyringWriteError } from './keyring-writer.js';
export type { Add, Built, BuiltTransition, Counters, KeyringChange } from './keyring-writer.js';
export type { KeyringView, KeyringWriteErrorCode, SpaceWrite } from './keyring-writer.js';
export type { StandaloneView, Writer } from './keyring-writer.js';

export { replayFrom, replayKeyring } from './keyring-replay.js';
export type { AppliedEpoch, Held, HeldRow, HeldStub, RecordState } from './keyring-replay.js';
export type { ReplayInput, ReplayResult, ReplayStart } from './keyring-replay.js';
export type { ReplayWarning, Verdict, WarningCode } from './keyring-replay.js';

export { admitJoiner, checkMemberList } from './keyring-joiner.js';
export type { JoinResult, JoinWarning, MemberListCheck } from './keyring-joiner.js';

export { redoAllowed, rewriteTarget, writeBadges, writeBlocks } from './write-rules.js';
export type { RedoHistory, RewriteRecord, RewriteTarget } from './write-rules.js';
export type { WriteBadge, WriteBlock, WriteBlockCode, WriteInput } from './write-rules.js';

export { acceptOpeningSnapshot, balanceOf, buildEdit, buildOpeningSnapshot } from './history.js';
export { buildSnapshotUpdate, openBalances, purgeHint, walletView } from './history.js';
export { snapshotContents, snapshotCut, snapshotOutdated } from './history.js';
export { fromJoinPosition } from './history.js';
export { buildUpgrade, editKeyClass, HistoryError, openKeyShare } from './history.js';
export type { Admission, Budget, Category, Edit, HeldSeq, HistoryErrorCode } from './history.js';
export type { HistoryView, LiveSnapshot, Money, OpeningSnapshotPayload } from './history.js';
export type { ShareRecord, SnapshotConfig, SnapshotInput, SnapshotRecord } from './history.js';
export type { VerifiedAdmission, ViewInput, ViewIssue, WalletMeta } from './history.js';
export type { WalletView, Winner } from './history.js';

export { buildRevocationIndex, deviceRevocationCodec, evaluateUmkRotations } from './revocation.js';
export { isRevoked, RevocationError, rotateCompromised, umkRotationCodec } from './revocation.js';
export { withinRevocationCutoff } from './revocation.js';
export type { CompromisedRotation, DeviceRevocation, RevocationCutoff } from './revocation.js';
export type { RevocationIndex, RevocationReason, RevokedDevice } from './revocation.js';
export type { RotationBlock, RotationVerdict, SignedCert } from './revocation.js';
export type { SignedRevocation, SignedRotation, UmkRotation } from './revocation.js';

export { decodeUserSecrets, deriveBackupKey, encodeUserSecrets } from './recovery.js';
export { generateRecoveryKey, openBackup, recoveryEntropy, sealBackup } from './recovery.js';
export { RecoveryError } from './recovery.js';

export { acceptLinkQr, completeLinkOffer, createLinkOffer } from './device-link.js';
export { decodeLinkQr, DeviceLinkError, encodeLinkQr } from './device-link.js';
export type { LinkChannel, LinkDirection, LinkOffer, LinkQr } from './device-link.js';

export { createDpopProof, jwkThumbprint, verifyDpopProof } from './dpop.js';
export type { DpopClaims, DpopExpectations, DpopFailure, DpopResult } from './dpop.js';

export { SsoNonceError, ssoNonceString } from './sso-nonce.js';

export { checkEscrowPassword, createEscrow, escrowRecordKey } from './escrow.js';
export { EscrowError, openSealedPepper, restoreEscrow } from './escrow.js';
export type { Escrow, EscrowRecord } from './escrow.js';

export {
  canonicalEmail,
  clientFinishLogin,
  clientFinishRegistration,
  createServerSetup,
  OpaqueError,
  serverFinishLogin,
  serverRegistrationResponse,
  serverStartLogin,
  validateServerSetup,
} from './opaque.js';
export { clientStartLogin, clientStartRegistration } from './opaque.js';
export type { ClientFinish, OpaqueIdentity, OpaquePurpose, OpaqueStep } from './opaque.js';

export { AuthRandomnessError, createPkcePair, generateSsoRandom } from './auth-randomness.js';
export { pkceChallenge, recoveryConfirmationIndexes } from './auth-randomness.js';
export type { PkcePair } from './auth-randomness.js';

export function generateSpaceKey(): Uint8Array {
  return randomBytes(KEY_LENGTH);
}

// client-verification § Warning catalogue. Projections are for UI and CLI output, not safeLog.
export type Severity = 'blocking' | 'banner' | 'badge' | 'silent';
export type Blocks = 'none' | 'write' | 'key_sharing' | 'login';

type Space = { spaceId: string };
type Contact = { userId: string; serverName: string };
type Item = Space & { recordId: string };
type Causes = Space & { deviceIds: string[]; recordIds: string[] };

export type ClientWarning =
  | ({ code: 'W1' | 'W2' | 'W11' } & Contact)
  | ({ code: 'W1b'; reasons: string[] } & Contact)
  | ({ code: 'W3'; count: number; recordIds: string[]; reasons: string[] } & Space)
  | ({ code: 'W4'; unsignedUserIds: string[]; unlistedUserIds: string[] } & Space)
  | ({ code: 'W5'; badgeOnly: boolean; stubOnTop: boolean } & Causes)
  // causeRecordId: W5b, the held record or stub; W20, the skipped `epoch` record.
  | ({ code: 'W5b' | 'W20'; badgeOnly: boolean; causeRecordId: string } & Causes)
  | ({ code: 'W6'; count: number; recordIds: string[] } & Space)
  | { code: 'W7'; serverName: string }
  | { code: 'W8'; deviceId: string; at: number }
  | ({ code: 'W9'; userId: string } & Causes)
  | ({ code: 'W10' | 'W14' | 'W15' | 'W16' | 'W17' | 'W21' | 'W22' } & Causes)
  | ({ code: 'W12' | 'W18' } & Item)
  | ({ code: 'W13'; sentAtMs: number; receivedAtMs: number } & Item)
  | ({ code: 'W19'; userId: string; role: 'admin' | 'member' } & Causes)
  | ({ code: 'W23'; badgeOnly: boolean; staleCopyShown: boolean } & Item)
  | ({ code: 'W24'; form: 'not_added'; userId: string; chatId?: string } & Space)
  // No chatId: the client never held the link, so the user picks from the candidates.
  | ({
      code: 'W24';
      form: 'can_still_read';
      userId: string;
      chatId?: string;
      candidateChatIds: string[];
      linkChangedByNonAdmin: boolean;
    } & Space)
  | ({ code: 'W24'; form: 'link_changed'; chatId: string } & Space)
  | ({ code: 'space_kind_changed'; pinnedKind: string; servedKind: string } & Space);

export type WarningCode = ClientWarning['code'];

type Entry = [Severity, Blocks, clearsWhen: string, message: string];

const CATALOGUE: Record<WarningCode, Entry> = {
  W1: ['banner', 'none', 'reverified', "A contact's security key changed; verify it again"],
  W1b: ['blocking', 'key_sharing', 'verified_or_blocked', 'Unproven key change; verify or block'],
  W2: ['blocking', 'key_sharing', 'directory_matches', 'Your server returned outdated keys'],
  W3: ['banner', 'none', 'none_invalid', 'items could not be verified and are not shown'],
  W4: ['banner', 'none', 'lists_match', "Your server's member list differs from the signed one"],
  W5: ['banner', 'none', 'history_complete', 'The server is withholding data'],
  W5b: ['blocking', 'write', 'cause_resolved', 'Changes wait on a device or the server'],
  W6: ['banner', 'none', 'keys_received', 'Some items could not be decrypted; request keys'],
  W7: ['blocking', 'login', 'user_confirms', 'The server identity changed; confirm to continue'],
  W8: [
    'banner',
    'none',
    'acknowledged_or_revoked',
    'New device on your account; revoke if unknown',
  ],
  W9: ['banner', 'none', 'device_revoked', 'A device sent conflicting data'],
  W10: ['silent', 'none', 'never', 'A keyring record was ignored'],
  W11: ['badge', 'none', 'verified', 'Contact not verified'],
  W12: ['badge', 'none', 'stored_or_discarded', 'Not sent'],
  W13: ['badge', 'none', 'never', "Time is the author's claim"],
  W14: ['silent', 'none', 'never', 'A membership record was ignored'],
  W15: ['banner', 'none', 'never', 'Someone tried to re-create this space'],
  W16: ['banner', 'write', 'fork_resolved', 'Membership of this space forked'],
  W17: ['banner', 'none', 'never', 'A new member was shown a wrong member list'],
  W18: ['badge', 'none', 're_sent', 'Could not re-send'],
  W19: ['banner', 'write', 'never', 'An admin froze this space; start a new space'],
  W20: ['banner', 'write', 'branch_redone', "A device is on another member's membership branch"],
  W21: ['banner', 'write', 're_admitted', 'An invite lost to a concurrent change; re-add needed'],
  W22: ['banner', 'none', 'never', 'Your server delivered a change it reported as refused'],
  W23: ['badge', 'write', 'app_updated', 'Written by a newer app version; update to read it'],
  W24: ['banner', 'none', 'chat_link_mirrored', 'A wallet change was not mirrored to its chat'],
  space_kind_changed: ['silent', 'none', 'never', 'The server changed a space kind'],
};

const W24_MESSAGES = {
  not_added: "A user was not added to this wallet's chat",
  can_still_read: "A removed user can still read this wallet's chat",
  link_changed: 'A non-admin changed the chat link',
};

const TEXTS = [
  'causeRecordId',
  'spaceId',
  'userId',
  'serverName',
  'deviceId',
  'recordId',
  'chatId',
  'form',
  'role',
  'pinnedKind',
  'servedKind',
] as const;
const LISTS = [
  'deviceIds',
  'recordIds',
  'reasons',
  'candidateChatIds',
  'unsignedUserIds',
  'unlistedUserIds',
] as const;
const NUMBERS = ['count', 'at', 'sentAtMs', 'receivedAtMs'] as const;
const FLAGS = ['badgeOnly', 'stubOnTop', 'staleCopyShown', 'linkChangedByNonAdmin'] as const;

type Projected = Partial<
  Record<(typeof TEXTS)[number], string> &
    Record<(typeof LISTS)[number], string[]> &
    Record<(typeof NUMBERS)[number], number> &
    Record<(typeof FLAGS)[number], boolean>
>;

export interface WarningDetails extends Projected {
  code: WarningCode;
  severity: Severity;
  blocks: Blocks;
  alsoBadgesItems: boolean;
  countsTowardW3: boolean;
  balancesUnconfirmed: boolean;
  clearsWhen: string;
  message: string;
}

// Ids and codes only: anything with spaces, or not a string, is not projected.
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w.:[\]-]{1,255}$/.test(value);

function project(warning: ClientWarning): Projected {
  const source: Partial<Record<string, unknown>> = warning;
  const out: Record<string, unknown> = {};
  for (const key of TEXTS) if (isToken(source[key])) out[key] = source[key];
  for (const key of LISTS) {
    const list = source[key];
    if (Array.isArray(list)) out[key] = list.filter(isToken);
  }
  for (const key of NUMBERS) if (Number.isSafeInteger(source[key])) out[key] = source[key];
  for (const key of FLAGS) if (typeof source[key] === 'boolean') out[key] = source[key];
  return out;
}

const BADGE_ONLY_CODES: ReadonlySet<WarningCode> = new Set(['W5', 'W5b', 'W20', 'W23']);

export function warningDetails(warning: ClientWarning): WarningDetails {
  const [severity, blocks, clearsWhen, text] = CATALOGUE[warning.code];
  const safe = project(warning);
  const badgeOnly = BADGE_ONLY_CODES.has(warning.code) && safe.badgeOnly === true;
  let message = text;
  if (warning.code === 'W3') message = `${String(safe.count)} ${text}`;
  if (warning.code === 'W24') message = W24_MESSAGES[warning.form];
  if (warning.code === 'W24' && warning.form === 'can_still_read') {
    if (warning.chatId === undefined) message = 'The removed user may still read the chat';
    if (warning.linkChangedByNonAdmin) message += '; a non-admin changed the chat link';
  }
  if (warning.code === 'W5' && warning.stubOnTop) message += ', or a device has not re-sent it';
  return {
    ...safe,
    code: warning.code,
    // W23 is a badge either way; `badgeOnly` only lifts its write block.
    severity: badgeOnly ? 'badge' : severity,
    blocks: badgeOnly ? 'none' : blocks,
    alsoBadgesItems: warning.code === 'W6' || warning.code === 'W9',
    countsTowardW3: warning.code === 'W10' || warning.code === 'W14',
    balancesUnconfirmed: warning.code === 'W23' || (warning.code === 'W5' && !badgeOnly),
    clearsWhen,
    message,
  };
}

const TEN_MINUTES_MS = 600_000;

// Call only for a verified chat message. Both times are display hints, never decisions.
export function sentAtWarning(
  message: Item & { sentAtMs: number; receivedAtMs: number },
): ClientWarning | undefined {
  const { spaceId, recordId, sentAtMs, receivedAtMs } = message;
  if (!Number.isSafeInteger(sentAtMs) || !Number.isSafeInteger(receivedAtMs)) {
    throw new RangeError('message times must be safe integers');
  }
  if (Math.abs(sentAtMs - receivedAtMs) <= TEN_MINUTES_MS) return undefined;
  return { code: 'W13', spaceId, recordId, sentAtMs, receivedAtMs };
}

function keyOf(details: WarningDetails): string {
  const { code, spaceId, serverName, userId, deviceId, recordId, chatId, form } = details;
  const devices = [...(details.deviceIds ?? [])].sort();
  const ids = [spaceId, serverName, userId, deviceId, recordId, chatId, details.causeRecordId];
  return JSON.stringify([code, ...ids, form, devices]);
}

export const warningKey = (warning: ClientWarning): string => keyOf(warningDetails(warning));

export type WarningState = ReadonlyMap<string, { details: WarningDetails; dismissed: boolean }>;

export type WarningEvent =
  | { type: 'emit'; warning: ClientWarning }
  | { type: 'resolve'; key: string }
  | { type: 'dismiss'; key: string };

// In memory only, so a dismissal ends with the session. It never lifts `blocks`.
export function reduceWarnings(state: WarningState, event: WarningEvent): WarningState {
  const next = new Map(state);
  if (event.type === 'emit') {
    const details = warningDetails(event.warning);
    const key = keyOf(details);
    const held = state.get(key);
    const dismissed =
      held?.dismissed === true &&
      held.details.severity === details.severity &&
      held.details.blocks === details.blocks;
    next.set(key, { details, dismissed });
  } else if (event.type === 'resolve') {
    next.delete(event.key);
  } else {
    const held = state.get(event.key);
    if (held?.details.severity === 'banner') next.set(event.key, { ...held, dismissed: true });
  }
  return next;
}

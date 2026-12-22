export type ItemState =
  'verified' | 'pending_key' | 'hidden' | 'superseded' | 'skipped' | 'newer_format' | 'invalid';

function unknownState(state: never): never {
  throw new Error('unknown record state');
}

// Display only: an absent label never says whether a record may be used or written.
export function itemLabel(state: ItemState, showHidden: boolean, own: boolean): string | undefined {
  switch (state) {
    case 'pending_key':
      return 'waiting for keys';
    case 'hidden':
      return showHidden ? 'hidden from me' : undefined;
    case 'skipped':
      return own ? 'not applied' : undefined;
    case 'newer_format':
      return 'update to read it';
    case 'verified':
    case 'superseded':
    case 'invalid':
      return undefined;
    default:
      return unknownState(state);
  }
}

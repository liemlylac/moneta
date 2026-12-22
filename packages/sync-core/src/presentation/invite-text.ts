export type HistoryChoice = 'all' | 'from-join';

const HISTORY_TEXT: Record<HistoryChoice, string> = {
  'from-join':
    'From join (default): the new member sees the opening balance at the join point and every new transaction. Older transactions stay hidden from them.',
  all: 'All history: the new member sees the whole history, including past and future transactions.',
};

export function historyText(choice: HistoryChoice): string {
  if (!Object.hasOwn(HISTORY_TEXT, choice)) throw new Error('unknown history choice');
  return HISTORY_TEXT[choice];
}

export function removalText(): string {
  return 'Removing a member does not erase data they have already downloaded.';
}

import { describe, expect, it } from 'vitest';
import { historyText, removalText } from './invite-text.js';

describe('historyText', () => {
  it('describes from-join as the default with hidden history', () => {
    const text = historyText('from-join');
    expect(text).toContain('(default)');
    expect(text).toContain('opening balance');
    expect(text).toContain('every new transaction');
    expect(text).toContain('Older transactions stay hidden');
  });

  it('describes all as the whole history, promising nothing hidden', () => {
    const text = historyText('all');
    expect(text).toContain('whole history');
    expect(text).toContain('future transactions');
    expect(text).not.toMatch(/default|hidden|never|opening balance/i);
  });

  it.each(['none', 'toString'])('rejects the impossible choice %s', (choice) => {
    // @ts-expect-error an impossible choice must not compile
    expect(() => historyText(choice)).toThrow('unknown history choice');
  });
});

describe('removalText', () => {
  it('says removal keeps prior downloads and promises nothing retroactive', () => {
    expect(removalText()).toBe(
      'Removing a member does not erase data they have already downloaded.',
    );
  });
});

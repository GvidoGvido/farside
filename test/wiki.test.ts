import { describe, expect, it } from 'vitest';
import { lead, sameName } from '../src/app/wiki';

describe('matching a map name to a Wikipedia title', () => {
  it('matches the same name, with accents, case or a disambiguation', () => {
    expect(sameName('Hafelekarspitze', 'Hafelekarspitze')).toBe(true);
    expect(sameName('Monte Mario', 'Monte Mario (Rome)')).toBe(true);
    expect(sameName('Großer Ramolkogel', 'Grosser Ramolkogel')).toBe(false); // ß is not folded: a near miss stays a miss
    expect(sameName('Sankt Engelbert', 'sankt engelbert')).toBe(true);
    expect(sameName('Pic du Midi', 'Pic du Midi de Bigorre')).toBe(true);
  });
  it('does not match a different place nearby', () => {
    expect(sameName('Hafelekarspitze', 'Hafelekar Bergstation')).toBe(false);
    expect(sameName('Rathaus', 'Rat')).toBe(false);
    expect(sameName('', 'Anything')).toBe(false);
  });
});

describe('the lead of an article', () => {
  it('keeps whole sentences up to the limit', () => {
    const t = 'The Hafelekarspitze is a mountain in Austria. It rises north of Innsbruck. A cable car reaches it.';
    expect(lead(t, 80)).toBe('The Hafelekarspitze is a mountain in Austria. It rises north of Innsbruck.');
  });
  it('cuts one very long sentence at a word', () => {
    const t = `${'word '.repeat(80)}end.`;
    const l = lead(t, 60);
    expect(l.endsWith('…')).toBe(true);
    expect(l.length).toBeLessThanOrEqual(62);
  });
});

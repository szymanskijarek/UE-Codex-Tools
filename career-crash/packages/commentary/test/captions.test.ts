import { describe, expect, it } from 'vitest';
import { CAPTION_PACE, CaptionDesk } from '../src/index';

const { min, max, cutIn, stale } = CAPTION_PACE;

describe('captions (13 §6)', () => {
  it('one line at a time: each stays long enough to read, then goes', () => {
    const d = new CaptionDesk();
    expect(d.at(0)).toBeNull();
    d.offer('first', 2, 0);
    expect(d.at(0)!.text).toBe('first');
    d.offer('second', 2, 1000);
    expect(d.at(min - 1)!.text).toBe('first');
    expect(d.at(min)!.text).toBe('second');
    expect(d.at(min + max - 1)!.text).toBe('second');
    expect(d.at(min + max)).toBeNull();
  });

  it('bigger news cuts in on a lesser line, but not on its equal', () => {
    const d = new CaptionDesk();
    d.offer('a chair', 2, 0);
    d.at(0);
    d.offer('LIQUIDATED', 3, 100);
    expect(d.at(cutIn - 1)!.text).toBe('a chair');
    expect(d.at(cutIn)!.text).toBe('LIQUIDATED');
    d.offer('the bell', 3, cutIn + 10);
    expect(d.at(cutIn * 2 + 10)!.text).toBe('LIQUIDATED');
    expect(d.at(cutIn + min)!.text).toBe('the bell');
  });

  it('while a line waits, chatter does not push out news, and old news is dropped', () => {
    const d = new CaptionDesk();
    d.offer('up', 3, 0);
    d.at(0);
    d.offer('news', 3, 100);
    d.offer('chatter', 2, 200);
    d.offer('mumbling', 1, 300);
    expect(d.at(min)!.text).toBe('news');
    d.offer('late', 2, min + 10);
    expect(d.at(min + 10 + stale + 1)).not.toMatchObject({ text: 'late' });
  });
});

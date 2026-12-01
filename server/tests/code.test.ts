import { describe, it, expect } from '@jest/globals';
import { generateCode } from '../src/lib/code.js';

const ALPHABET = /^[a-zA-Z0-9]{8}$/;

describe('generateCode', () => {
  it('возвращает 8 символов из алфавита', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateCode()).toMatch(ALPHABET);
    }
  });

  it('не повторяется сразу (1000 кодов — все разные)', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => generateCode()));
    expect(codes.size).toBe(1000);
  });
});
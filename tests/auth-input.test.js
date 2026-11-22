import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizedUsername, validNewPassword } from '../src/auth/input.js';

test('registration username accepts normalized handles at both length bounds', () => {
	assert.equal(normalizedUsername('  Alice_1  '), 'alice_1');
	assert.equal(normalizedUsername('a'.repeat(32)), 'a'.repeat(32));
});

test('registration username rejects malformed values and lengths outside 3–32', () => {
	for (const value of [undefined, null, 123, '', 'ab', 'a'.repeat(33), '_alice', '1alice', 'alice-name', 'alice name']) {
		assert.equal(normalizedUsername(value), null, `expected ${String(value)} to be rejected`);
	}
});

test('new password accepts the 12-character minimum and bcrypt byte limit', () => {
	assert.equal(validNewPassword('a'.repeat(12)), true);
	assert.equal(validNewPassword('a'.repeat(72)), true);
});

test('new password rejects short, oversized, non-string, and over-72-byte values', () => {
	for (const value of [undefined, null, 123, 'a'.repeat(11), 'a'.repeat(73), 'é'.repeat(37)]) {
		assert.equal(validNewPassword(value), false);
	}
});

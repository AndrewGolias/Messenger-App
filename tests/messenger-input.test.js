import test from 'node:test';
import assert from 'node:assert/strict';
import {
	isObjectId, normalizeClientMessageId, normalizeGroupTitle, normalizeMemberIds,
	normalizeMessageBody, normalizeUsernames
} from '../src/messenger/input.js';

test('Messenger accepts valid IDs and rejects malformed IDs', () => {
	assert.equal(isObjectId('507f1f77bcf86cd799439011'), true);
	assert.equal(isObjectId('not-an-object-id'), false);
	assert.equal(isObjectId(507), false);
});

test('Messenger normalizes member usernames and rejects invalid input', () => {
	assert.deepEqual(normalizeUsernames([' Bob ', 'CAROL']), ['bob', 'carol']);
	assert.deepEqual(normalizeUsernames(['bob', 'BOB']), ['bob']);
	assert.equal(normalizeUsernames(['x']), null);
	assert.equal(normalizeUsernames('bob'), null);
});

test('Messenger trims and bounds group titles and message bodies', () => {
	assert.equal(normalizeGroupTitle('  Study group  '), 'Study group');
	assert.equal(normalizeGroupTitle(' '.repeat(4)), null);
	assert.equal(normalizeGroupTitle('x'.repeat(81)), null);
	assert.equal(normalizeMessageBody('  hello  '), 'hello');
	assert.equal(normalizeMessageBody(' '), null);
	assert.equal(normalizeMessageBody('x'.repeat(2001)), null);
});

test('Messenger requires a bounded client message id', () => {
	assert.equal(normalizeClientMessageId('client-123'), 'client-123');
	assert.equal(normalizeClientMessageId('x'), 'x');
	assert.equal(normalizeClientMessageId('x'.repeat(100)), 'x'.repeat(100));
	assert.equal(normalizeClientMessageId(''), null);
	assert.equal(normalizeClientMessageId('x'.repeat(101)), null);
	assert.equal(normalizeClientMessageId(123), null);
});

test('Messenger validates member ID lists, bounds, duplicates, and self membership', () => {
	const actor = 'aaaaaaaaaaaaaaaaaaaaaaaa';
	const one = 'bbbbbbbbbbbbbbbbbbbbbbbb';
	const many = Array.from({ length: 49 }, (_, index) => (index + 1).toString(16).padStart(24, '0'));
	assert.deepEqual(normalizeMemberIds([one], actor), [one]);
	assert.equal(normalizeMemberIds(many, actor).length, 49);
	assert.equal(normalizeMemberIds([], actor), null);
	assert.equal(normalizeMemberIds([...many, 'cccccccccccccccccccccccc'], actor), null);
	assert.equal(normalizeMemberIds([one, one], actor), null);
	assert.equal(normalizeMemberIds([actor], actor), null);
	assert.equal(normalizeMemberIds(['bad-id'], actor), null);
	assert.equal(normalizeMemberIds('not-an-array', actor), null);
});

test('Messenger username lists enforce types, count bounds, syntax, and normalization', () => {
	assert.deepEqual(normalizeUsernames(['Bob']), ['bob']);
	assert.equal(normalizeUsernames(Array.from({ length: 49 }, (_, index) => `user${index}`)).length, 49);
	assert.equal(normalizeUsernames(Array.from({ length: 50 }, (_, index) => `user${index}`)), null);
	assert.equal(normalizeUsernames([]), null);
	assert.equal(normalizeUsernames(['bob', 3]), null);
	assert.equal(normalizeUsernames(['bad-name']), null);
});

test('Messenger title and message validators accept inclusive limits and reject wrong types', () => {
	assert.equal(normalizeGroupTitle('x'), 'x');
	assert.equal(normalizeGroupTitle(` ${'x'.repeat(80)} `), 'x'.repeat(80));
	assert.equal(normalizeGroupTitle(null), null);
	assert.equal(normalizeMessageBody('x'), 'x');
	assert.equal(normalizeMessageBody('x'.repeat(2000)), 'x'.repeat(2000));
	assert.equal(normalizeMessageBody(undefined), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { PrimerUser } from '../src/models/PrimerUser.js';

test('PrimerUser rejects plaintext in the passwordHash field', () => {
	const user = new PrimerUser({
		username: 'test_user',
		passwordHash: 'plain text must not be stored'
	});
	assert.ok(user.validateSync()?.errors.passwordHash);
	assert.equal(user.password, undefined);
});

test('PrimerUser accepts bcrypt hashes, hides them by default, and omits them from JSON', async () => {
	const passwordHash = await bcrypt.hash('test-only-long-password', 4);
	const user = new PrimerUser({ username: 'test_user', passwordHash });
	assert.equal(user.validateSync(), undefined);
	assert.equal(PrimerUser.schema.path('passwordHash').options.select, false);
	assert.equal(Object.hasOwn(user.toJSON(), 'passwordHash'), false);
});

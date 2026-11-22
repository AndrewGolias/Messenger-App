import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MessengerProfile } from '../src/models/MessengerProfile.js';

test('Messenger profiles default to light mode and validate per-account themes', () => {
	const profile = new MessengerProfile({ user: new mongoose.Types.ObjectId() });
	assert.equal(profile.theme, 'light');
	assert.equal(profile.validateSync(), undefined);

	profile.theme = 'system';
	assert.ok(profile.validateSync()?.errors.theme);
});

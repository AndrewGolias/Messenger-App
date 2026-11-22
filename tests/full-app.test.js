import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { io } from 'socket.io-client';
import { PrimerUser } from '../src/models/PrimerUser.js';
import { StudyBoard } from '../src/models/StudyBoard.js';
import { StudyEntry } from '../src/models/StudyEntry.js';
import { MessengerConversation } from '../src/models/Conversation.js';
import { MessengerMessage } from '../src/models/Message.js';
import { MessengerProfile } from '../src/models/MessengerProfile.js';
import { PrivateNote } from '../src/models/PrivateNote.js';
import { Note } from '../src/models/Note.js';

const origin = process.env.E2E_API_ORIGIN;
const mongoUri = process.env.E2E_MONGODB_URI;
const enabled = Boolean(origin && mongoUri);
const password = 'E2E disposable account phrase 42!';
const timeoutMs = 8000;

function makeUsername(role) {
	return `e2e_${randomBytes(6).toString('hex')}_${role}`;
}

async function request(path, { token, method = 'GET', body } = {}) {
	const response = await fetch(new URL(path, origin), {
		method,
		headers: {
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
		},
		...(body !== undefined ? { body: JSON.stringify(body) } : {})
	});
	const data = await response.json().catch(() => ({}));
	return { response, data };
}

function connectSocket(token) {
	return new Promise((resolve, reject) => {
		const socket = io(origin, {
			auth: token ? { token } : {},
			reconnection: false,
			transports: ['websocket'],
			timeout: timeoutMs
		});
		const timer = setTimeout(() => {
			socket.disconnect();
			reject(new Error('Socket connection timed out'));
		}, timeoutMs);
		socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
		socket.once('connect_error', error => { clearTimeout(timer); socket.disconnect(); reject(error); });
	});
}

function emitAck(socket, event, payload) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${event} acknowledgement timed out`)), timeoutMs);
		socket.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
	});
}

function waitForEvent(socket, event) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			socket.off(event, onEvent);
			reject(new Error(`Timed out waiting for ${event}`));
		}, timeoutMs);
		function onEvent(value) { clearTimeout(timer); resolve(value); }
		socket.once(event, onEvent);
	});
}

test('full application: auth, Study Board, Messenger HTTP, Socket.IO, and authorization', {
	skip: enabled ? false : 'Set E2E_API_ORIGIN and E2E_MONGODB_URI to run against a disposable test database.'
}, async () => {
	const databaseName = new URL(mongoUri).pathname.replace(/^\//, '').split('/')[0];
	assert.match(databaseName, /(^|[_-])test([_-]|$)/i,
		'E2E_MONGODB_URI must name a database containing "test"; no production database cleanup is performed.');

	const users = {
		owner: makeUsername('owner'),
		member: makeUsername('member'),
		invitee: makeUsername('invitee'),
		outsider: makeUsername('outsider')
	};
	const userIds = [];
	const boardIds = [];
	const conversationIds = [];
	const privateNoteIds = [];
	const publicNoteIds = [];
	const sockets = [];
	let connectedToMongo = false;

	try {
		await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
		connectedToMongo = true;

		const health = await request('/api/health');
		assert.equal(health.response.status, 200);
		const ready = await request('/api/ready');
		assert.equal(ready.response.status, 200);

		const unauthenticatedBoards = await request('/api/study/boards');
		assert.equal(unauthenticatedBoards.response.status, 401);
		const unauthenticatedMessenger = await request('/api/messenger/conversations');
		assert.equal(unauthenticatedMessenger.response.status, 401);
		const invalidTokenMessenger = await request('/api/messenger/conversations', { token: 'not-a-valid-token' });
		assert.equal(invalidTokenMessenger.response.status, 401);
		const unauthenticatedPrivateNotes = await request('/api/private/notes');
		assert.equal(unauthenticatedPrivateNotes.response.status, 401);
		await assert.rejects(connectSocket('not-a-valid-token'));

		const tokens = {};
		for (const [role, username] of Object.entries(users)) {
			const registered = await request('/api/auth/register', {
				method: 'POST', body: { username, password }
			});
			assert.equal(registered.response.status, 201);
			assert.equal(Object.hasOwn(registered.data.user, 'passwordHash'), false);
			userIds.push(registered.data.user.id);

			const login = await request('/api/auth/login', {
				method: 'POST', body: { username, password }
			});
			assert.equal(login.response.status, 200);
			assert.equal(login.data.tokenType, 'Bearer');
			tokens[role] = login.data.token;
		}
		const duplicateRegistration = await request('/api/auth/register', {
			method: 'POST', body: { username: users.owner, password }
		});
		assert.equal(duplicateRegistration.response.status, 409);
		for (const invalidUsername of ['ab', 'bad-name', 'a'.repeat(33)]) {
			const invalidRegistration = await request('/api/auth/register', {
				method: 'POST', body: { username: invalidUsername, password }
			});
			assert.equal(invalidRegistration.response.status, 400);
		}
		for (const invalidPassword of ['short', 'x'.repeat(73)]) {
			const invalidRegistration = await request('/api/auth/register', {
				method: 'POST', body: { username: makeUsername('invalid'), password: invalidPassword }
			});
			assert.equal(invalidRegistration.response.status, 400);
		}
		const ownerRecord = await PrimerUser.findById(userIds[0]).select('+passwordHash').lean();
		const memberRecord = await PrimerUser.findById(userIds[1]).select('+passwordHash').lean();
		assert.equal(ownerRecord.password, undefined);
		assert.match(ownerRecord.passwordHash, /^\$2[aby]\$12\$/);
		assert.equal(await bcrypt.compare(password, ownerRecord.passwordHash), true);
		assert.notEqual(ownerRecord.passwordHash, memberRecord.passwordHash,
			'Bcrypt should generate a distinct salt for accounts using the same password.');

		const defaultPreferences = await request('/api/messenger/profile/preferences', { token: tokens.owner });
		assert.equal(defaultPreferences.response.status, 200);
		assert.equal(defaultPreferences.data.preferences.theme, 'light');
		const savedDarkTheme = await request('/api/messenger/profile/preferences', {
			token: tokens.owner, method: 'PATCH', body: { theme: 'dark' }
		});
		assert.equal(savedDarkTheme.response.status, 200);
		assert.equal(savedDarkTheme.data.preferences.theme, 'dark');
		const ownerThemeReload = await request('/api/messenger/profile/preferences', { token: tokens.owner });
		const otherUserTheme = await request('/api/messenger/profile/preferences', { token: tokens.member });
		assert.equal(ownerThemeReload.data.preferences.theme, 'dark');
		assert.equal(otherUserTheme.data.preferences.theme, 'light');
		const invalidTheme = await request('/api/messenger/profile/preferences', {
			token: tokens.owner, method: 'PATCH', body: { theme: 'system' }
		});
		assert.equal(invalidTheme.response.status, 400);
		const badLogin = await request('/api/auth/login', {
			method: 'POST', body: { username: users.owner, password: 'incorrect password' }
		});
		assert.equal(badLogin.response.status, 401);
		const unknownLogin = await request('/api/auth/login', {
			method: 'POST', body: { username: makeUsername('missing'), password }
		});
		assert.equal(unknownLogin.response.status, 401);

		// The prior private-note and public teaching-note APIs remain part of the server.
		const privateNote = await request('/api/private/notes', {
			token: tokens.owner, method: 'POST', body: { text: 'Owner-only E2E note' }
		});
		assert.equal(privateNote.response.status, 201);
		privateNoteIds.push(privateNote.data.note.id);
		const privateNoteOwner = await request(`/api/private/notes/${privateNote.data.note.id}`, { token: tokens.owner });
		assert.equal(privateNoteOwner.response.status, 200);
		const privateNoteOther = await request(`/api/private/notes/${privateNote.data.note.id}`, { token: tokens.member });
		assert.equal(privateNoteOther.response.status, 404);
		const publicNote = await request('/api/examples/notes', {
			method: 'POST', body: { text: 'Public teaching note from E2E' }
		});
		assert.equal(publicNote.response.status, 201);
		publicNoteIds.push(publicNote.data.note.id);
		const publicNotes = await request('/api/examples/notes');
		assert.ok(publicNotes.data.notes.some(note => note.id === publicNote.data.note.id));

		// Study Board HTTP: create, member visibility, persist an entry, deny a nonmember.
		const boardResponse = await request('/api/study/boards', {
			token: tokens.owner, method: 'POST',
			body: { title: 'E2E Study Board', invitees: [users.member] }
		});
		assert.equal(boardResponse.response.status, 201);
		const boardId = boardResponse.data.board.id;
		boardIds.push(boardId);

		const boardList = await request('/api/study/boards', { token: tokens.member });
		assert.ok(boardList.data.boards.some(board => board.id === boardId));
		const outsiderBoard = await request(`/api/study/boards/${boardId}/entries`, { token: tokens.outsider });
		assert.equal(outsiderBoard.response.status, 404);
		const invalidEntry = await request(`/api/study/boards/${boardId}/entries`, {
			token: tokens.owner, method: 'POST', body: { body: '   ' }
		});
		assert.equal(invalidEntry.response.status, 400);
		const entryResponse = await request(`/api/study/boards/${boardId}/entries`, {
			token: tokens.owner, method: 'POST', body: { body: 'Saved by the full-app test' }
		});
		assert.equal(entryResponse.response.status, 201);
		assert.equal(entryResponse.data.entry.body, 'Saved by the full-app test');

		// Study Board Socket.IO: authorized join, persisted post, and live member notification.
		const studyOwnerSocket = await connectSocket(tokens.owner);
		const studyMemberSocket = await connectSocket(tokens.member);
		sockets.push(studyOwnerSocket, studyMemberSocket);
		assert.equal((await emitAck(studyMemberSocket, 'study:join', { boardId })).ok, true);
		const studyEvent = waitForEvent(studyMemberSocket, 'study:entry');
		const studyPost = await emitAck(studyOwnerSocket, 'study:post', {
			boardId, body: 'Socket entry from the full-app test'
		});
		assert.equal(studyPost.ok, true);
		assert.equal((await studyEvent).body, 'Socket entry from the full-app test');

		// Direct identity: creating the pair from either side returns one conversation.
		const [direct, reverseDirect] = await Promise.all([
			request('/api/messenger/direct', {
				token: tokens.owner, method: 'POST', body: { username: users.member }
			}),
			request('/api/messenger/direct', {
				token: tokens.member, method: 'POST', body: { username: users.owner }
			})
		]);
		assert.equal(direct.response.status, 200);
		assert.equal(reverseDirect.response.status, 200);
		const directId = String(direct.data.conversation._id);
		conversationIds.push(directId);
		assert.equal(String(reverseDirect.data.conversation._id), directId);
		for (const [username, expectedStatus] of [['bad-name', 400], [users.owner, 404], [makeUsername('missing'), 404]]) {
			const rejectedDirect = await request('/api/messenger/direct', {
				token: tokens.owner, method: 'POST', body: { username }
			});
			assert.equal(rejectedDirect.response.status, expectedStatus);
		}

		const directMessageBody = { body: 'Direct message persisted over HTTP', clientMessageId: `http-${randomBytes(8).toString('hex')}` };
		const directMessage = await request(`/api/messenger/conversations/${directId}/messages`, {
			token: tokens.owner, method: 'POST', body: directMessageBody
		});
		assert.equal(directMessage.response.status, 201);
		const retriedDirectMessage = await request(`/api/messenger/conversations/${directId}/messages`, {
			token: tokens.owner, method: 'POST', body: directMessageBody
		});
		assert.equal(retriedDirectMessage.response.status, 200);
		assert.equal(String(retriedDirectMessage.data.message._id), String(directMessage.data.message._id));
		const directHistory = await request(`/api/messenger/conversations/${directId}/messages`, { token: tokens.member });
		assert.ok(directHistory.data.messages.some(message => message.body === directMessageBody.body));
		const malformedDirectHistory = await request('/api/messenger/conversations/not-an-id/messages', { token: tokens.owner });
		assert.equal(malformedDirectHistory.response.status, 404);
		const malformedCursor = await request(`/api/messenger/conversations/${directId}/messages?before=bad`, { token: tokens.member });
		assert.equal(malformedCursor.response.status, 400);
		const conflictingRetry = await request(`/api/messenger/conversations/${directId}/messages`, {
			token: tokens.owner, method: 'POST',
			body: { ...directMessageBody, body: 'different content with the same key' }
		});
		assert.equal(conflictingRetry.response.status, 409);
		const outsiderDirect = await request(`/api/messenger/conversations/${directId}/messages`, { token: tokens.outsider });
		assert.equal(outsiderDirect.response.status, 404);

		// Keep invitees online before group creation to verify their live conversation list is notified.
		const messengerOwnerSocket = await connectSocket(tokens.owner);
		const messengerMemberSocket = await connectSocket(tokens.member);
		const messengerOutsiderSocket = await connectSocket(tokens.outsider);
		sockets.push(messengerOwnerSocket, messengerMemberSocket, messengerOutsiderSocket);
		assert.equal((await emitAck(messengerOwnerSocket, 'messenger:join', { conversationId: directId })).ok, true);
		assert.equal((await emitAck(messengerMemberSocket, 'messenger:join', { conversationId: directId })).ok, true);
		const directLiveEvent = waitForEvent(messengerMemberSocket, 'messenger:message');
		const directLiveMessage = await emitAck(messengerOwnerSocket, 'messenger:send', {
			conversationId: directId, body: 'Direct message delivered live',
			clientMessageId: `direct-live-${randomBytes(8).toString('hex')}`
		});
		assert.equal(directLiveMessage.ok, true);
		assert.equal((await directLiveEvent).body, 'Direct message delivered live');
		assert.equal((await emitAck(messengerOutsiderSocket, 'messenger:join', { conversationId: directId })).ok, false);
		assert.equal((await emitAck(messengerOwnerSocket, 'messenger:join', { conversationId: 'bad-id' })).ok, false);

		// Group flow: creation notification, roles, member invitation, history, and read cursor.
		const groupCreatedEvent = waitForEvent(messengerMemberSocket, 'messenger:conversation');
		const group = await request('/api/messenger/groups', {
			token: tokens.owner, method: 'POST',
			body: { title: 'E2E Messenger Group', usernames: [users.member] }
		});
		assert.equal(group.response.status, 201);
		const groupId = String(group.data.conversation._id);
		conversationIds.push(groupId);
		assert.deepEqual(await groupCreatedEvent, { conversationId: groupId, type: 'group' });
		for (const body of [
			{ title: ' ', usernames: [users.member] },
			{ title: 'x'.repeat(81), usernames: [users.member] },
			{ title: 'Invalid invite', usernames: [makeUsername('missing')] },
			{ title: 'Self invite', usernames: [users.owner] },
			{ title: 'Invalid invite list', usernames: 'bob' }
		]) {
			const rejectedGroup = await request('/api/messenger/groups', { token: tokens.owner, method: 'POST', body });
			assert.equal(rejectedGroup.response.status, 400);
		}
		const ownerMembership = group.data.conversation.members.find(member => String(member.user) === userIds[0]);
		assert.equal(ownerMembership.role, 'owner');

		const promoteMember = await request(`/api/messenger/conversations/${groupId}/members/${userIds[1]}`, {
			token: tokens.owner, method: 'PATCH', body: { action: 'role' }
		});
		assert.equal(promoteMember.response.status, 200);
		assert.equal(promoteMember.data.conversation.members.find(member => String(member.user) === userIds[1]).role, 'admin');
		const invalidMemberAction = await request(`/api/messenger/conversations/${groupId}/members/${userIds[2]}`, {
			token: tokens.owner, method: 'PATCH', body: { action: 'ban' }
		});
		assert.equal(invalidMemberAction.response.status, 400);
		const addInvitee = await request(`/api/messenger/conversations/${groupId}/members`, {
			token: tokens.member, method: 'POST', body: { usernames: [users.invitee] }
		});
		assert.equal(addInvitee.response.status, 200);
		const adminCannotChangeRoles = await request(`/api/messenger/conversations/${groupId}/members/${userIds[2]}`, {
			token: tokens.member, method: 'PATCH', body: { action: 'role' }
		});
		assert.equal(adminCannotChangeRoles.response.status, 403);
		const memberCannotRemove = await request(`/api/messenger/conversations/${groupId}/members/${userIds[1]}`, {
			token: tokens.invitee, method: 'PATCH', body: { action: 'remove' }
		});
		assert.equal(memberCannotRemove.response.status, 403);
		const memberCannotChangeRole = await request(`/api/messenger/conversations/${groupId}/members/${userIds[1]}`, {
			token: tokens.invitee, method: 'PATCH', body: { action: 'role' }
		});
		assert.equal(memberCannotChangeRole.response.status, 403);
		const duplicateInvite = await request(`/api/messenger/conversations/${groupId}/members`, {
			token: tokens.member, method: 'POST', body: { usernames: [users.invitee] }
		});
		assert.equal(duplicateInvite.response.status, 409);
		const memberCannotInvite = await request(`/api/messenger/conversations/${groupId}/members`, {
			token: tokens.invitee, method: 'POST', body: { usernames: [users.outsider] }
		});
		assert.equal(memberCannotInvite.response.status, 404);
		const invalidInvite = await request(`/api/messenger/conversations/${groupId}/members`, {
			token: tokens.member, method: 'POST', body: { usernames: ['bad-name'] }
		});
		assert.equal(invalidInvite.response.status, 400);

		const groupMessageId = `group-${randomBytes(8).toString('hex')}`;
		const groupUpdatedEvent = waitForEvent(messengerMemberSocket, 'messenger:conversation-updated');
		const groupMessage = await request(`/api/messenger/conversations/${groupId}/messages`, {
			token: tokens.owner, method: 'POST',
			body: { body: 'Group message persisted over HTTP', clientMessageId: groupMessageId }
		});
		assert.equal(groupMessage.response.status, 201);
		assert.deepEqual(await groupUpdatedEvent, { conversationId: groupId });
		const readReceipt = await request(`/api/messenger/conversations/${groupId}/read`, {
			token: tokens.member, method: 'POST', body: { messageId: groupMessage.data.message._id }
		});
		assert.equal(readReceipt.response.status, 200);
		const invalidReadCursor = await request(`/api/messenger/conversations/${groupId}/read`, {
			token: tokens.member, method: 'POST', body: { messageId: 'bad-id' }
		});
		assert.equal(invalidReadCursor.response.status, 400);
		const outsiderRead = await request(`/api/messenger/conversations/${groupId}/read`, {
			token: tokens.outsider, method: 'POST', body: { messageId: groupMessage.data.message._id }
		});
		assert.equal(outsiderRead.response.status, 404);
		const invalidMessage = await request(`/api/messenger/conversations/${groupId}/messages`, {
			token: tokens.owner, method: 'POST',
			body: { body: 'x'.repeat(2001), clientMessageId: `invalid-${randomBytes(8).toString('hex')}` }
		});
		assert.equal(invalidMessage.response.status, 400);
		const emptyMessage = await request(`/api/messenger/conversations/${groupId}/messages`, {
			token: tokens.owner, method: 'POST', body: { body: '  ', clientMessageId: `empty-${randomBytes(8).toString('hex')}` }
		});
		assert.equal(emptyMessage.response.status, 400);
		const outsiderGroup = await request(`/api/messenger/conversations/${groupId}/messages`, { token: tokens.outsider });
		assert.equal(outsiderGroup.response.status, 404);

		// Messenger Socket.IO: membership-checked room join and live persisted message.
		assert.equal((await emitAck(messengerOwnerSocket, 'messenger:join', { conversationId: groupId })).ok, true);
		assert.equal((await emitAck(messengerMemberSocket, 'messenger:join', { conversationId: groupId })).ok, true);
		const outsiderJoin = await emitAck(messengerOutsiderSocket, 'messenger:join', { conversationId: groupId });
		assert.equal(outsiderJoin.ok, false);
		const outsiderSend = await emitAck(messengerOutsiderSocket, 'messenger:send', {
			conversationId: groupId, body: 'Unauthorized group message',
			clientMessageId: `outsider-${randomBytes(8).toString('hex')}`
		});
		assert.equal(outsiderSend.ok, false);
		const malformedSocketSend = await emitAck(messengerOwnerSocket, 'messenger:send', {
			conversationId: groupId, body: 'Malformed message key', clientMessageId: ''
		});
		assert.equal(malformedSocketSend.ok, false);
		const messengerEvent = waitForEvent(messengerMemberSocket, 'messenger:message');
		const socketMessage = await emitAck(messengerOwnerSocket, 'messenger:send', {
			conversationId: groupId,
			body: 'Group message persisted over Socket.IO',
			clientMessageId: `socket-${randomBytes(8).toString('hex')}`
		});
		assert.equal(socketMessage.ok, true);
		assert.equal((await messengerEvent).body, 'Group message persisted over Socket.IO');

		// Removal revokes HTTP access and later socket writes for the removed account.
		const removeMember = await request(`/api/messenger/conversations/${groupId}/members/${userIds[1]}`, {
			token: tokens.owner, method: 'PATCH', body: { action: 'remove' }
		});
		assert.equal(removeMember.response.status, 200);
		const removedMemberDelivery = new Promise(resolve => {
			const onMessage = message => {
				if (String(message.conversation) === groupId) {
					messengerMemberSocket.off('messenger:message', onMessage);
					resolve(true);
				}
			};
			messengerMemberSocket.on('messenger:message', onMessage);
			setTimeout(() => { messengerMemberSocket.off('messenger:message', onMessage); resolve(false); }, 250);
		});
		const afterRemovalMessage = await emitAck(messengerOwnerSocket, 'messenger:send', {
			conversationId: groupId, body: 'Broadcast after member removal',
			clientMessageId: `after-removal-${randomBytes(8).toString('hex')}`
		});
		assert.equal(afterRemovalMessage.ok, true);
		assert.equal(await removedMemberDelivery, false, 'removed member must not receive later group broadcasts');
		const removedHistory = await request(`/api/messenger/conversations/${groupId}/messages`, { token: tokens.member });
		assert.equal(removedHistory.response.status, 404);
		const removedSocketSend = await emitAck(messengerMemberSocket, 'messenger:send', {
			conversationId: groupId,
			body: 'This should be denied',
			clientMessageId: `removed-${randomBytes(8).toString('hex')}`
		});
		assert.equal(removedSocketSend.ok, false);
	} finally {
		for (const socket of sockets) socket.disconnect();
		if (connectedToMongo) {
			try {
				await Promise.all([
					StudyEntry.deleteMany({ board: { $in: boardIds } }),
					StudyBoard.deleteMany({ _id: { $in: boardIds } }),
					PrivateNote.deleteMany({ _id: { $in: privateNoteIds } }),
					Note.deleteMany({ _id: { $in: publicNoteIds } }),
					MessengerMessage.deleteMany({ conversation: { $in: conversationIds } }),
					MessengerConversation.deleteMany({ _id: { $in: conversationIds } }),
					MessengerProfile.deleteMany({ user: { $in: userIds } }),
					PrimerUser.deleteMany({ _id: { $in: userIds } })
				]);
			} finally {
				await mongoose.disconnect();
			}
		}
	}
});

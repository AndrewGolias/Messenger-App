import { Router } from 'express';
import { PrimerUser } from '../models/PrimerUser.js';
import { MessengerConversation } from '../models/Conversation.js';
import { MessengerProfile } from '../models/MessengerProfile.js';
import {
	changeGroupMember, createGroup, createOrFindDirect, listConversations,
	listMessages, markConversationRead, MessengerError, sendMessage
} from '../messenger/service.js';
import {
	isObjectId, normalizeClientMessageId, normalizeGroupTitle,
	normalizeUsernames
} from '../messenger/input.js';
import { evictConversationMember, notifyConversationUsers } from '../messenger/socket.js';

// Every route in this router is mounted behind the shared verified-token middleware.
export const messengerRouter = Router();

/** Keep user settings private by deriving the profile owner from the verified token. */
messengerRouter.get('/profile/preferences', async (req, res, next) => {
	try {
		let profile;
		try {
			profile = await MessengerProfile.findOneAndUpdate(
				{ user: req.auth.userId },
				{ $setOnInsert: { user: req.auth.userId, theme: 'light' } },
				{ new: true, upsert: true, setDefaultsOnInsert: true }
			).select('theme').lean();
		} catch (error) {
			// If two first-time requests race, read the profile created by the winning upsert.
			if (error?.code !== 11000) throw error;
			profile = await MessengerProfile.findOne({ user: req.auth.userId }).select('theme').lean();
		}
		return res.status(200).json({ preferences: { theme: profile?.theme ?? 'light' } });
	} catch (error) { return handle(error, res, next); }
});

/** Persist an allow-listed theme on the authenticated user's own Messenger profile. */
messengerRouter.patch('/profile/preferences', async (req, res, next) => {
	const theme = req.body?.theme;
	if (theme !== 'light' && theme !== 'dark') {
		return res.status(400).json({ error: 'invalid_theme' });
	}
	try {
		const profile = await MessengerProfile.findOneAndUpdate(
			{ user: req.auth.userId },
			{ $set: { theme }, $setOnInsert: { user: req.auth.userId } },
			{ new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
		).select('theme').lean();
		return res.status(200).json({ preferences: { theme: profile.theme } });
	} catch (error) { return handle(error, res, next); }
});

// Convert domain errors to stable API responses and delegate unexpected failures to Express.
function handle(error, res, next) {
	if (error instanceof MessengerError) return res.status(error.status).json({ error: error.code });
	if (error?.code === 11000) return res.status(409).json({ error: 'conversation_conflict' });
	return next(error);
}

// Return the signed-in account's active conversations only.
messengerRouter.get('/conversations', async (req, res, next) => {
	try {
		const conversations = await listConversations(req.auth.userId);
		return res.status(200).json({ conversations });
	} catch (error) { return handle(error, res, next); }
});

// Resolve usernames to account IDs on the server before creating a canonical direct pair.
messengerRouter.post('/direct', async (req, res, next) => {
	const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
	if (!/^[a-z][a-z0-9_]{2,31}$/.test(username)) return res.status(400).json({ error: 'invalid_username' });
	try {
		const person = await PrimerUser.findOne({ username }).select('_id').lean();
		if (!person || String(person._id) === req.auth.userId) return res.status(404).json({ error: 'Username not found' });
		const conversation = await createOrFindDirect(req.auth.userId, person._id);
		notifyConversationUsers(req.app.get('messengerIo'), conversation.members, 'messenger:conversation', {
			conversationId: String(conversation._id), type: 'direct'
		});
		return res.status(200).json({ conversation });
	} catch (error) { return handle(error, res, next); }
});

// Create the group first, then notify invitees through their private user rooms.
messengerRouter.post('/groups', async (req, res, next) => {
	const title = normalizeGroupTitle(req.body?.title);
	const usernames = normalizeUsernames(req.body?.usernames);
	if (!title || !usernames) return res.status(400).json({ error: 'Group creation must include a title and at least one user' });
	try {
		const users = await PrimerUser.find({ username: { $in: usernames } }).select('_id username').lean();
		if (users.length !== usernames.length || users.some(user => String(user._id) === req.auth.userId)) {
			return res.status(400).json({ error: 'group_member_unavailable' });
		}
		const conversation = await createGroup(req.auth.userId, users.map(user => user._id), title);
		notifyConversationUsers(req.app.get('messengerIo'), conversation.members, 'messenger:conversation', {
			conversationId: String(conversation._id), type: 'group'
		});
		return res.status(201).json({ conversation });
	} catch (error) { return handle(error, res, next); }
});

// Return one bounded history page; the cursor lets the client load older messages incrementally.
messengerRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
	if (!isObjectId(req.params.conversationId)) return res.status(404).json({ error: 'conversation_not_found' });
	const before = req.query.before;
	if (before !== undefined && !isObjectId(before)) return res.status(400).json({ error: 'invalid_cursor' });
	try {
		return res.status(200).json(await listMessages(req.params.conversationId, req.auth.userId, before));
	} catch (error) { return handle(error, res, next); }
});

// Save through the idempotent service before broadcasting the durable message to connected members.
messengerRouter.post('/conversations/:conversationId/messages', async (req, res, next) => {
	if (!isObjectId(req.params.conversationId)) return res.status(404).json({ error: 'conversation_not_found' });
	const clientMessageId = normalizeClientMessageId(req.body?.clientMessageId);
	if (!clientMessageId) return res.status(400).json({ error: 'invalid_client_message_id' });
	try {
		const result = await sendMessage({
			conversationId: req.params.conversationId,
			senderId: req.auth.userId,
			body: req.body?.body,
			clientMessageId
		});
		if (!result.duplicate) {
			const io = req.app.get('messengerIo');
			io?.to(`messenger:conversation:${req.params.conversationId}`).emit('messenger:message', result.message);
			notifyConversationUsers(io, result.memberIds, 'messenger:conversation-updated', {
				conversationId: req.params.conversationId
			});
		}
		return res.status(result.duplicate ? 200 : 201).json(result);
	} catch (error) { return handle(error, res, next); }
});

// Advance the caller's read receipt only after the service verifies membership and message ownership.
messengerRouter.post('/conversations/:conversationId/read', async (req, res, next) => {
	if (!isObjectId(req.params.conversationId) || !isObjectId(req.body?.messageId)) {
		return res.status(400).json({ error: 'invalid_read_cursor' });
	}
	try {
		const receipt = await markConversationRead(req.params.conversationId, req.auth.userId, req.body.messageId);
		req.app.get('messengerIo')?.to(`messenger:conversation:${req.params.conversationId}`).emit('messenger:read', receipt);
		return res.status(200).json({ receipt });
	} catch (error) { return handle(error, res, next); }
});

// Apply role/removal policy in the service and evict removed users from their live socket room.
messengerRouter.patch('/conversations/:conversationId/members/:userId', async (req, res, next) => {
	const { conversationId, userId } = req.params;
	if (!isObjectId(conversationId) || !isObjectId(userId)) return res.status(400).json({ error: 'invalid_id' });
	const action = req.body?.action;
	if (!['remove', 'role'].includes(action)) return res.status(400).json({ error: 'invalid_action' });
	try {
		const conversation = await changeGroupMember(conversationId, req.auth.userId, userId, action);
		if (action === 'remove') await evictConversationMember(req.app.get('messengerIo'), conversationId, userId);
		return res.status(200).json({ conversation });
	} catch (error) { return handle(error, res, next); }
});

// Allow only active owners/admins to invite registered users to an existing group.
messengerRouter.post('/conversations/:conversationId/members', async (req, res, next) => {
	const { conversationId } = req.params;
	if (!isObjectId(conversationId)) return res.status(404).json({ error: 'conversation_not_found' });
	const usernames = normalizeUsernames(req.body?.usernames);
	if (!usernames) return res.status(400).json({ error: 'invalid_usernames' });
	try {
		const conversation = await MessengerConversation.findOne({
			_id: conversationId, type: 'group',
			members: { $elemMatch: { user: req.auth.userId, role: { $in: ['owner', 'admin'] }, state: 'active' } }
		});
		if (!conversation) return res.status(404).json({ error: 'conversation_not_found' });
		const users = await PrimerUser.find({ username: { $in: usernames } }).select('_id').lean();
		if (users.length !== usernames.length || users.some(user => String(user._id) === req.auth.userId)) {
			return res.status(400).json({ error: 'group_member_unavailable' });
		}
		const existingIds = new Set(conversation.members.map(member => String(member.user)));
		for (const user of users) {
			const current = conversation.members.find(member => String(member.user) === String(user._id));
			if (current) {
				if (current.state === 'active') return res.status(409).json({ error: 'already_group_member' });
				current.state = 'active';
				current.role = 'member';
				current.joinedAt = new Date();
			} else if (!existingIds.has(String(user._id))) {
				conversation.members.push({ user: user._id, role: 'member', state: 'active' });
			}
		}
		await conversation.save();
		return res.status(200).json({ conversation });
	} catch (error) { return handle(error, res, next); }
});

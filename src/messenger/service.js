import { MessengerConversation } from '../models/Conversation.js';
import { MessengerMessage } from '../models/Message.js';
import { normalizeMessageBody } from './input.js';

/** Carry an API-safe error code and HTTP status out of Messenger services. */
export class MessengerError extends Error {
	constructor(code, status) {
		super(code);
		this.code = code;
		this.status = status;
	}
}

const activeMember = userId => ({
	user: userId,
	state: 'active'
});

/** Return the private Socket.IO room name used for one conversation. */
export function conversationRoom(conversationId) {
	return `messenger:conversation:${conversationId}`;
}

/** List only active conversations owned by the authenticated account. */
export async function listConversations(userId) {
	return MessengerConversation.find({ members: { $elemMatch: activeMember(userId) } })
		.populate('members.user', 'username').sort({ updatedAt: -1, _id: -1 }).limit(100).lean();
}

/** Load a conversation only when the caller has active stored membership. */
export async function requireMember(conversationId, userId) {
	const conversation = await MessengerConversation.findOne({
		_id: conversationId,
		members: { $elemMatch: activeMember(userId) }
	}).lean();
	if (!conversation) throw new MessengerError('conversation_not_found', 404);
	return conversation;
}

/** Find or atomically create the one direct conversation for a sorted user pair. */
export async function createOrFindDirect(actorId, otherUserId) {
	const pair = [String(actorId), String(otherUserId)].sort();
	const directKey = pair.join(':');
	try {
		return await MessengerConversation.findOneAndUpdate(
			{ type: 'direct', directKey },
			{ $setOnInsert: {
				type: 'direct', directKey, createdBy: actorId,
				members: pair.map(user => ({ user, role: 'member', state: 'active' }))
			} },
			{ new: true, upsert: true, setDefaultsOnInsert: true }
		);
	} catch (error) {
		if (error?.code !== 11000) throw error;
		return MessengerConversation.findOne({ type: 'direct', directKey });
	}
}

/** Create a group and assign the creator the owner role. */
export async function createGroup(actorId, memberIds, title) {
	return MessengerConversation.create({
		type: 'group', title, createdBy: actorId,
		members: [
			{ user: actorId, role: 'owner', state: 'active' },
			...memberIds.map(user => ({ user, role: 'member', state: 'active' }))
		]
	});
}

/** Apply the current owner/admin rules to a member removal or role change. */
export async function changeGroupMember(conversationId, actorId, targetId, action) {
	const conversation = await requireMember(conversationId, actorId);
	if (conversation.type !== 'group') throw new MessengerError('group_required', 400);
	const actor = conversation.members.find(member => String(member.user) === String(actorId));
	const target = conversation.members.find(member => String(member.user) === String(targetId));
	if (!target) throw new MessengerError('member_not_found', 404);
	if (actor.role !== 'owner' && actor.role !== 'admin') {
		throw new MessengerError('group_admin_required', 403);
	}
	if (target.role === 'owner') throw new MessengerError('owner_transfer_required', 409);
	if (action === 'role' && actor.role !== 'owner') {
		throw new MessengerError('owner_required', 403);
	}
	if (action === 'role') {
		if (!['admin', 'member'].includes(target.role)) throw new MessengerError('invalid_role', 400);
		target.role = target.role === 'admin' ? 'member' : 'admin';
	} else if (action === 'remove') {
		target.state = 'removed';
	} else {
		throw new MessengerError('invalid_action', 400);
	}
	await MessengerConversation.updateOne({ _id: conversationId }, { $set: { members: conversation.members } });
	return MessengerConversation.findById(conversationId);
}

/** Read a stable, cursor-paginated history page after checking membership. */
export async function listMessages(conversationId, userId, before, limit = 50) {
	await requireMember(conversationId, userId);
	const query = { conversation: conversationId };
	if (before) {
		const anchor = await MessengerMessage.findOne({ _id: before, conversation: conversationId })
			.select('_id createdAt').lean();
		if (!anchor) throw new MessengerError('invalid_cursor', 400);
		query.$or = [
			{ createdAt: { $lt: anchor.createdAt } },
			{ createdAt: anchor.createdAt, _id: { $lt: anchor._id } }
		];
	}
	const rows = await MessengerMessage.find(query).populate('sender', 'username')
		.sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	const page = rows.slice(0, limit).reverse();
	return {
		messages: page,
		nextBefore: rows.length > limit ? rows[limit - 1]._id.toString() : null
	};
}

/** Persist a message once and return active recipients for sidebar notifications. */
export async function sendMessage({ conversationId, senderId, body: rawBody, clientMessageId }) {
	const conversation = await requireMember(conversationId, senderId);
	const memberIds = conversation.members
		.filter(member => member.state === 'active')
		.map(member => String(member.user));
	const body = normalizeMessageBody(rawBody);
	if (!body) throw new MessengerError('invalid_message', 400);
	const existing = await MessengerMessage.findOne({ sender: senderId, clientMessageId }).lean();
	if (existing) {
		if (String(existing.conversation) !== String(conversationId) || existing.body !== body) {
			throw new MessengerError('idempotency_key_conflict', 409);
		}
		const hydrated = await MessengerMessage.findById(existing._id).populate('sender', 'username').lean();
		return { message: hydrated, duplicate: true, memberIds };
	}
	try {
		const message = await MessengerMessage.create({
			conversation: conversationId, sender: senderId, body, clientMessageId
		});
		await MessengerConversation.updateOne(
			{ _id: conversationId }, { $set: { updatedAt: message.createdAt } }
		);
		const hydrated = await MessengerMessage.findById(message._id).populate('sender', 'username').lean();
		return { message: hydrated, duplicate: false, memberIds };
	} catch (error) {
		if (error?.code !== 11000) throw error;
		const retry = await MessengerMessage.findOne({ sender: senderId, clientMessageId }).lean();
		if (retry && String(retry.conversation) === String(conversationId) && retry.body === body) {
			const hydrated = await MessengerMessage.findById(retry._id).populate('sender', 'username').lean();
			return { message: hydrated, duplicate: true, memberIds };
		}
		throw new MessengerError('idempotency_key_conflict', 409);
	}
}

/** Advance a member's read timestamp only for a message in that conversation. */
export async function markConversationRead(conversationId, userId, messageId) {
	const conversation = await requireMember(conversationId, userId);
	const message = await MessengerMessage.findOne({ _id: messageId, conversation: conversationId })
		.select('_id createdAt').lean();
	if (!message) throw new MessengerError('message_not_found', 404);
	const index = conversation.members.findIndex(member => String(member.user) === String(userId));
	const previous = conversation.members[index].lastReadAt;
	if (!previous || message.createdAt > previous) {
		await MessengerConversation.updateOne(
			{ _id: conversationId, 'members.user': userId },
			{ $set: { 'members.$.lastReadAt': message.createdAt } }
		);
	}
	return { conversationId, userId: String(userId), lastReadAt: message.createdAt };
}

import jwt from 'jsonwebtoken';
import { verifyAccessToken } from '../auth/token.js';
import { MessengerError, conversationRoom, requireMember, sendMessage } from './service.js';
import { isObjectId, normalizeClientMessageId } from './input.js';

/** Give each authenticated account an isolated room for inbox refresh events. */
export function messengerUserRoom(userId) {
	return `messenger:user:${userId}`;
}

/** Send a profile-scoped event to active members without requiring a chat-room join. */
export function notifyConversationUsers(io, members, event, payload) {
	if (!io || !Array.isArray(members)) return;
	for (const member of members) {
		if (typeof member !== 'string' && member.state !== 'active') continue;
		const userId = typeof member === 'string'
			? member
			: String(member.user?._id ?? member.user);
		io.to(messengerUserRoom(userId)).emit(event, payload);
	}
}

/** Authenticate socket sessions, authorize joins/writes, and broadcast only saved messages. */
export function attachMessengerSocket(io) {
	io.use(async (socket, next) => {
		try {
			const token = socket.handshake.auth?.token;
			if (typeof token !== 'string') throw new Error('missing token');
			const userId = verifyAccessToken(token);
			const claims = jwt.decode(token);
			if (typeof claims?.exp !== 'number') throw new Error('missing token expiry');
			socket.data.userId = userId;
			socket.data.expiresAt = claims.exp * 1000;
			await socket.join(messengerUserRoom(userId));
			next();
		} catch { next(new Error('authentication required')); }
	});

	io.on('connection', socket => {
		const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()));
		socket.on('disconnect', () => clearTimeout(expiry));

		socket.on('messenger:join', async (payload, ack) => {
			if (typeof ack !== 'function') return;
			if (!isObjectId(payload?.conversationId)) return ack({ ok: false, code: 'conversation_not_found' });
			try {
				await requireMember(payload.conversationId, socket.data.userId);
				await socket.join(conversationRoom(payload.conversationId));
				return ack({ ok: true, conversationId: payload.conversationId });
			} catch (error) {
				return ack({ ok: false, code: error instanceof MessengerError ? error.code : 'server_error' });
			}
		});

		socket.on('messenger:send', async (payload, ack) => {
			if (typeof ack !== 'function') return;
			if (!isObjectId(payload?.conversationId) || !normalizeClientMessageId(payload?.clientMessageId)) {
				return ack({ ok: false, code: 'invalid_payload' });
			}
			try {
				const result = await sendMessage({
					conversationId: payload.conversationId,
					senderId: socket.data.userId,
					body: payload.body,
					clientMessageId: payload.clientMessageId
				});
				ack({ ok: true, message: result.message, duplicate: result.duplicate });
				if (!result.duplicate) {
					io.to(conversationRoom(payload.conversationId)).emit('messenger:message', result.message);
					notifyConversationUsers(io, result.memberIds, 'messenger:conversation-updated', {
						conversationId: payload.conversationId
					});
				}
			} catch (error) {
				ack({ ok: false, code: error instanceof MessengerError ? error.code : 'server_error' });
			}
		});

		socket.on('messenger:leave', async (payload, ack) => {
			if (!isObjectId(payload?.conversationId)) return typeof ack === 'function' && ack({ ok: false, code: 'invalid_id' });
			socket.leave(conversationRoom(payload.conversationId));
			if (typeof ack === 'function') ack({ ok: true });
		});
	});
}

/** Remove all of one account's sockets from a room after group membership removal. */
export async function evictConversationMember(io, conversationId, userId) {
	const room = conversationRoom(conversationId);
	for (const socket of await io.in(room).fetchSockets()) {
		if (String(socket.data.userId) === String(userId)) socket.leave(room);
	}
}

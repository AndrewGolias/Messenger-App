import { attachMessengerSocket } from './socket.js';
import { messengerRouter } from '../routes/messenger.js';
import mongoose from 'mongoose';
import { MessengerConversation } from '../models/Conversation.js';
import { MessengerMessage } from '../models/Message.js';
import { MessengerProfile } from '../models/MessengerProfile.js';

/** Attach Messenger to the existing HTTP server after its Socket.IO server is created. */
export function attachMessenger(app, io, requireAuth) {
	app.set('messengerIo', io);
	app.use('/api/messenger', (_req, res, next) => {
		if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'database unavailable' });
		return next();
	}, requireAuth, messengerRouter);
	attachMessengerSocket(io);
}

/** Build Messenger's unique/search indexes before the HTTP server accepts requests. */
export async function initializeMessengerIndexes() {
	await Promise.all([
		MessengerConversation.init(),
		MessengerMessage.init(),
		MessengerProfile.init()
	]);
}

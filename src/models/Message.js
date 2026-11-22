import mongoose from 'mongoose';

// A message belongs to one Messenger conversation and records its verified sender.
const messageSchema = new mongoose.Schema({
	conversation: {
		type: mongoose.Schema.Types.ObjectId,
		ref: 'MessengerConversation', required: true, index: true
	},
	sender: { type: mongoose.Schema.Types.ObjectId, ref: 'PrimerUser', required: true },
	body: { type: String, required: true, trim: true, maxlength: 2000 },
	// Supplied by the client and reused after an ambiguous timeout to avoid duplicate sends.
	clientMessageId: { type: String, required: true, maxlength: 100 },
	createdAt: { type: Date, default: Date.now, immutable: true }
});

messageSchema.index({ conversation: 1, createdAt: -1, _id: -1 });
messageSchema.index({ sender: 1, clientMessageId: 1 }, { unique: true });

export const MessengerMessage = mongoose.model('MessengerMessage', messageSchema);

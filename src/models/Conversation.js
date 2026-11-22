import mongoose from 'mongoose';

// Membership state and role are conversation-specific; they do not modify account records.
const membershipSchema = new mongoose.Schema({
	user: { type: mongoose.Schema.Types.ObjectId, ref: 'PrimerUser', required: true },
	role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
	state: { type: String, enum: ['active', 'left', 'removed'], default: 'active' },
	joinedAt: { type: Date, default: Date.now },
	lastReadAt: { type: Date, default: null }
}, { _id: false });

// Direct and group conversations live in their own collection, separate from StudyBoard.
const conversationSchema = new mongoose.Schema({
	type: { type: String, enum: ['direct', 'group'], required: true },
	// For direct conversations this is the two sorted PrimerUser IDs, joined by ':'.
	// A partial unique index makes create-or-find safe when both users start a DM at once.
	directKey: { type: String, default: undefined },
	title: { type: String, trim: true, maxlength: 80, default: '' },
	createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PrimerUser', required: true },
	members: { type: [membershipSchema], validate: value => value.length >= 1 }
}, { timestamps: true });

conversationSchema.index(
	{ directKey: 1 },
	{ unique: true, partialFilterExpression: { type: 'direct' } }
);
conversationSchema.index({ 'members.user': 1, 'members.state': 1, updatedAt: -1 });

export const MessengerConversation = mongoose.model('MessengerConversation', conversationSchema);

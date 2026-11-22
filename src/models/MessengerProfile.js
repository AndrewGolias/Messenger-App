import mongoose from 'mongoose';

// Store preferences by account so one user's theme never changes another user's UI.
const messengerProfileSchema = new mongoose.Schema({
	user: {
		type: mongoose.Schema.Types.ObjectId,
		ref: 'PrimerUser',
		required: true,
		unique: true
	},
	theme: { type: String, enum: ['light', 'dark'], default: 'light', required: true }
}, { timestamps: true });

/** Each account owns one Messenger profile; appearance preferences never live globally. */
export const MessengerProfile = mongoose.model('MessengerProfile', messengerProfileSchema);

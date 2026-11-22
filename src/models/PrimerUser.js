import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  username: {
    type: String, required: true, trim: true,
    lowercase: true, unique: true,
    match: /^[a-z][a-z0-9_]{2,31}$/
  },
  passwordHash: {
    type: String,
    required: true,
    select: false,
    match: /^\$2[aby]\$(?:0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/
  }
}, { timestamps: true });

userSchema.set('toJSON', {
  transform(_document, value) {
    delete value.passwordHash;
    return value;
  }
});

export const PrimerUser = mongoose.model('PrimerUser', userSchema);

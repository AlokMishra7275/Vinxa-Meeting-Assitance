import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    preferences: {
      defaultAudioSource: {
        type: String,
        enum: ['microphone', 'tab', 'combined'],
        default: 'microphone',
      },
      autoScrollTranscript: {
        type: Boolean,
        default: true,
      },
      autoGenerateNotes: {
        type: Boolean,
        default: true,
      },
      interfaceLanguage: {
        type: String,
        enum: ['en', 'hi'],
        default: 'en',
      },
      defaultTranscriptLanguage: {
        type: String,
        default: 'en',
      },
      defaultOutputLanguage: {
        type: String,
        default: 'same',
      },
    },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = function comparePassword(plainPassword) {
  return bcrypt.compare(plainPassword, this.passwordHash);
};

userSchema.statics.hashPassword = function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, 12);
};

export const User = mongoose.model('User', userSchema);

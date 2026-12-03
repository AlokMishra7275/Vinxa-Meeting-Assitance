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
      required: false,
      default: '',
      select: false,
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    authProvider: {
      type: String,
      enum: ['local', 'google', 'both'],
      default: 'local',
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    avatarUrl: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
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
      theme: {
        type: String,
        enum: ['dark', 'light'],
        default: 'dark',
      },
      defaultTranscriptLanguage: {
        type: String,
        default: 'auto',
      },
      explicitTranscriptLanguage: {
        type: Boolean,
        default: false,
      },
      defaultOutputLanguage: {
        type: String,
        default: 'same',
      },
    },
    integrations: {
      webhooks: {
        type: [
          new mongoose.Schema(
            {
              name: { type: String, required: true, trim: true, maxlength: 80 },
              type: {
                type: String,
                enum: ['generic', 'jira', 'azure_devops'],
                default: 'generic',
              },
              url: { type: String, required: true, trim: true, maxlength: 500 },
              authScheme: {
                type: String,
                enum: ['none', 'bearer', 'basic', 'api_key'],
                default: 'none',
              },
              authHeaderName: { type: String, default: 'Authorization', trim: true, maxlength: 80 },
              encryptedSecret: { type: String, default: '', select: false },
              emailOrUser: { type: String, default: '', trim: true, maxlength: 160 },
              projectKey: { type: String, default: '', trim: true, maxlength: 80 },
              organization: { type: String, default: '', trim: true, maxlength: 120 },
              issueType: { type: String, default: 'Task', trim: true, maxlength: 60 },
              workItemType: { type: String, default: 'Task', trim: true, maxlength: 60 },
              enabled: { type: Boolean, default: true },
              lastTestedAt: { type: Date, default: null },
              lastTestOk: { type: Boolean, default: null },
              lastTestMessage: { type: String, default: '' },
            },
            { _id: true, timestamps: true }
          ),
        ],
        default: [],
      },
    },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = function comparePassword(plainPassword) {
  if (!this.passwordHash) return Promise.resolve(false);
  return bcrypt.compare(plainPassword, this.passwordHash);
};

userSchema.statics.hashPassword = function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, 12);
};

export const User = mongoose.model('User', userSchema);

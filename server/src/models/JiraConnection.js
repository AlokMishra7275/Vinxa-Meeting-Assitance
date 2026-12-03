import mongoose from 'mongoose';

const jiraSiteSchema = new mongoose.Schema(
  {
    cloudId: { type: String, required: true, trim: true },
    name: { type: String, default: '', trim: true },
    url: { type: String, default: '', trim: true },
    avatarUrl: { type: String, default: '', trim: true },
    scopes: { type: [String], default: [] },
  },
  { _id: false }
);

const jiraConnectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    cloudId: {
      type: String,
      required: true,
      trim: true,
    },
    siteName: {
      type: String,
      default: '',
      trim: true,
    },
    siteUrl: {
      type: String,
      default: '',
      trim: true,
    },
    avatarUrl: {
      type: String,
      default: '',
      trim: true,
    },
    availableSites: {
      type: [jiraSiteSchema],
      default: [],
    },
    accountId: {
      type: String,
      default: '',
      trim: true,
    },
    accountName: {
      type: String,
      default: '',
      trim: true,
    },
    accountEmail: {
      type: String,
      default: '',
      trim: true,
    },
    scopes: {
      type: [String],
      default: [],
    },
    encryptedAccessToken: {
      type: String,
      required: true,
      select: false,
    },
    encryptedRefreshToken: {
      type: String,
      default: '',
      select: false,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    connectedAt: {
      type: Date,
      default: Date.now,
    },
    lastRefreshedAt: {
      type: Date,
      default: null,
    },
    needsReauth: {
      type: Boolean,
      default: false,
    },
    lastError: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true }
);

const jiraOAuthStateSchema = new mongoose.Schema(
  {
    stateHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    returnOrigin: {
      type: String,
      required: true,
      trim: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
    },
  },
  { timestamps: true }
);

export const JiraConnection = mongoose.model('JiraConnection', jiraConnectionSchema);
export const JiraOAuthState = mongoose.model('JiraOAuthState', jiraOAuthStateSchema);

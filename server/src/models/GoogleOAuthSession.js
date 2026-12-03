import mongoose from 'mongoose';

const googleOAuthStateSchema = new mongoose.Schema(
  {
    stateHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    csrfHash: {
      type: String,
      required: true,
    },
    nonceHash: {
      type: String,
      required: true,
    },
    returnOrigin: {
      type: String,
      required: true,
      trim: true,
    },
    mode: {
      type: String,
      enum: ['login', 'register'],
      default: 'login',
    },
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
    },
  },
  { timestamps: true }
);

const googleAuthHandoffSchema = new mongoose.Schema(
  {
    codeHash: {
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
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
    },
  },
  { timestamps: true }
);

export const GoogleOAuthState = mongoose.model('GoogleOAuthState', googleOAuthStateSchema);
export const GoogleAuthHandoff = mongoose.model('GoogleAuthHandoff', googleAuthHandoffSchema);

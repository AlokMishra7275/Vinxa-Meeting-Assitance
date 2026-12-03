import mongoose from 'mongoose';

const audioChunkSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    mimeType: {
      type: String,
      default: 'audio/webm',
      trim: true,
    },
    byteLength: {
      type: Number,
      required: true,
      min: 1,
    },
    data: {
      type: Buffer,
      required: true,
    },
    clientSentAt: {
      type: Number,
      default: null,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// Prevent duplicate storage for the same meeting + sequence number
audioChunkSchema.index({ meetingId: 1, seq: 1 }, { unique: true });

export const AudioChunk = mongoose.model('AudioChunk', audioChunkSchema);

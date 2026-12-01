import mongoose from 'mongoose';

const transcriptSegmentSchema = new mongoose.Schema(
  {
    segmentId: { type: String, required: true },
    speaker: { type: String, default: 'Speaker 1' },
    text: { type: String, required: true },
    startSeconds: { type: Number, default: 0 },
    endSeconds: { type: Number, default: 0 },
    timestampLabel: { type: String, default: '00:00:00' },
    confidence: { type: Number, min: 0, max: 1, default: null },
    language: { type: String, default: null },
  },
  { _id: false }
);

const actionItemSchema = new mongoose.Schema(
  {
    task: { type: String, required: true, trim: true },
    assignee: { type: String, default: 'Unassigned', trim: true },
    deadline: { type: String, default: 'Unspecified', trim: true },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'completed'],
      default: 'pending',
    },
  },
  { _id: true }
);

const deadlineSchema = new mongoose.Schema(
  {
    item: { type: String, required: true, trim: true },
    date: { type: String, default: 'Unspecified', trim: true },
    owner: { type: String, default: 'Unassigned', trim: true },
  },
  { _id: false }
);

const highlightSchema = new mongoose.Schema(
  {
    speaker: { type: String, default: 'Speaker 1' },
    text: { type: String, required: true },
    timestampLabel: { type: String, default: '00:00:00' },
    category: {
      type: String,
      enum: ['decision', 'action', 'key_point', 'question'],
      default: 'key_point',
    },
  },
  { _id: true }
);

const meetingSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      default: 'Untitled Meeting',
      trim: true,
      maxlength: 200,
    },
    audioSource: {
      type: String,
      enum: ['microphone', 'tab', 'combined'],
      default: 'microphone',
    },
    transcriptLanguage: {
      type: String,
      default: 'en',
      trim: true,
    },
    recordingLanguageMode: {
      type: String,
      enum: ['single', 'auto', 'mixed'],
      default: 'single',
    },
    detectedLanguages: {
      type: [String],
      default: [],
    },
    outputLanguage: {
      type: String,
      default: 'same',
      trim: true,
    },
    status: {
      type: String,
      enum: ['recording', 'paused', 'processing', 'completed', 'failed'],
      default: 'recording',
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    durationSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    speakerCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    transcript: {
      type: [transcriptSegmentSchema],
      default: [],
    },
    notes: {
      summary: { type: String, default: '' },
      keyPoints: { type: [String], default: [] },
      decisions: { type: [String], default: [] },
      actionItems: { type: [actionItemSchema], default: [] },
      deadlines: { type: [deadlineSchema], default: [] },
      participants: { type: [String], default: [] },
      highlights: { type: [highlightSchema], default: [] },
      questions: { type: [String], default: [] },
      followUpTopics: { type: [String], default: [] },
      generatedAt: { type: Date, default: null },
      providerUsed: { type: String, default: null },
      outputLanguage: { type: String, default: null },
    },
    share: {
      enabled: { type: Boolean, default: false },
      token: { type: String, unique: true, sparse: true },
      createdAt: { type: Date, default: null },
      revokedAt: { type: Date, default: null },
    },
    errorMessage: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

meetingSchema.index({ ownerId: 1, createdAt: -1 });

export const Meeting = mongoose.model('Meeting', meetingSchema);

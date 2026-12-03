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

const webhookDeliverySchema = new mongoose.Schema(
  {
    integrationId: { type: String, default: null },
    integrationName: { type: String, default: '' },
    integrationType: { type: String, enum: ['generic', 'jira', 'azure_devops'], default: 'generic' },
    status: { type: String, enum: ['success', 'failed'], required: true },
    idempotencyKey: { type: String, required: true },
    externalId: { type: String, default: null },
    externalUrl: { type: String, default: null },
    attempts: { type: Number, default: 1 },
    errorMessage: { type: String, default: '' },
    dispatchedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const actionItemSchema = new mongoose.Schema(
  {
    task: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    assignee: { type: String, default: 'Unassigned', trim: true },
    deadline: { type: String, default: 'Unspecified', trim: true },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'completed'],
      default: 'pending',
    },
    sourceTimestamp: { type: String, default: null },
    webhookDeliveries: {
      type: [webhookDeliverySchema],
      default: [],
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
    note: { type: String, default: '', trim: true },
    segmentId: { type: String, default: null },
    startSeconds: { type: Number, default: 0 },
    timestampLabel: { type: String, default: '00:00:00' },
    category: {
      type: String,
      enum: ['decision', 'action', 'commitment', 'key_point', 'discussion', 'risk', 'blocker', 'question'],
      default: 'key_point',
    },
    isManual: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const translatedSegmentSchema = new mongoose.Schema(
  {
    segmentId: { type: String, required: true },
    speaker: { type: String, default: 'Speaker 1' },
    timestampLabel: { type: String, default: '00:00:00' },
    originalText: { type: String, required: true },
    translatedText: { type: String, required: true },
  },
  { _id: false }
);

const transcriptTranslationSchema = new mongoose.Schema(
  {
    targetLanguage: { type: String, required: true, trim: true },
    targetLabel: { type: String, default: '' },
    translatedAt: { type: Date, default: Date.now },
    providerUsed: { type: String, default: null },
    segments: { type: [translatedSegmentSchema], default: [] },
  },
  { _id: false }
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
      default: 'auto',
      trim: true,
    },
    recordingLanguageMode: {
      type: String,
      enum: ['single', 'auto', 'mixed'],
      default: 'auto',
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
    template: {
      type: String,
      enum: [
        'general',
        'daily_standup',
        'sprint_planning',
        'client_meeting',
        'interview',
        'project_review',
      ],
      default: 'general',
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
    translations: {
      type: [transcriptTranslationSchema],
      default: [],
    },
    latencyMetrics: {
      sampleCount: { type: Number, default: 0 },
      avgEndToEndMs: { type: Number, default: null },
      minEndToEndMs: { type: Number, default: null },
      maxEndToEndMs: { type: Number, default: null },
      lastMeasuredMs: { type: Number, default: null },
      avgServerToSttMs: { type: Number, default: null },
    },
    audioPersistence: {
      lastChunkSeq: { type: Number, default: 0, min: 0 },
      lastUploadAt: { type: Date, default: null },
      uploadedChunksCount: { type: Number, default: 0, min: 0 },
      totalBytes: { type: Number, default: 0, min: 0 },
      mimeType: { type: String, default: '' },
    },
    lastHeartbeatAt: {
      type: Date,
      default: null,
    },
    lastCaptureAt: {
      type: Date,
      default: null,
    },
    connectionLostAt: {
      type: Date,
      default: null,
    },
    interruptionGaps: {
      type: [
        new mongoose.Schema(
          {
            reason: { type: String, default: 'interruption', maxlength: 120 },
            startedAt: { type: Date, required: true },
            endedAt: { type: Date, default: null },
            durationMs: { type: Number, default: 0, min: 0 },
            seqBefore: { type: Number, default: 0, min: 0 },
            seqAfter: { type: Number, default: null },
          },
          { _id: false }
        ),
      ],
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
      expiresAt: { type: Date, default: null },
      includeSummary: { type: Boolean, default: true },
      includeKeyPoints: { type: Boolean, default: true },
      includeDecisions: { type: Boolean, default: true },
      includeActionItems: { type: Boolean, default: true },
      includeDeadlines: { type: Boolean, default: false },
      includeParticipants: { type: Boolean, default: false },
      includeHighlights: { type: Boolean, default: false },
      includeTranscript: { type: Boolean, default: false },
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

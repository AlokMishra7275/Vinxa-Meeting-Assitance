export const MEETING_TEMPLATES = [
  {
    id: 'general',
    label: 'General Meeting',
    description: 'Balanced summary, decisions, action items, deadlines, and highlights.',
    promptHint: 'Organize notes evenly across discussion points, decisions, action items, and deadlines.',
  },
  {
    id: 'daily_standup',
    label: 'Daily Standup',
    description: 'Highlights completed work, today priorities, and blockers.',
    promptHint: 'Group key points clearly around progress updates, next-step tasks, and any explicitly mentioned blockers.',
  },
  {
    id: 'sprint_planning',
    label: 'Sprint Planning',
    description: 'Captures scope commitments, owners, priorities, and target dates.',
    promptHint: 'Emphasize sprint goals, task ownership, priorities, and agreed scope or timeline decisions.',
  },
  {
    id: 'client_meeting',
    label: 'Client Meeting',
    description: 'Tracks client requirements, feedback, commitments, and follow-ups.',
    promptHint: 'Highlight client requests, agreed deliverables, open questions, and next steps.',
  },
  {
    id: 'interview',
    label: 'Interview',
    description: 'Summarizes candidate/stakeholder discussion points, strengths, and next steps.',
    promptHint: 'Focus summary and key points on topics discussed, direct answers given, and hiring/follow-up next steps.',
  },
  {
    id: 'project_review',
    label: 'Project Review',
    description: 'Covers milestone status, risks, decisions, and upcoming deadlines.',
    promptHint: 'Highlight milestone status, risks or issues raised, decisions made, and upcoming deadlines.',
  },
];

const TEMPLATE_MAP = new Map(MEETING_TEMPLATES.map((t) => [t.id, t]));

export function normalizeMeetingTemplate(code) {
  const key = String(code || 'general').trim().toLowerCase();
  return TEMPLATE_MAP.has(key) ? key : 'general';
}

export function getMeetingTemplateConfig(code) {
  return TEMPLATE_MAP.get(normalizeMeetingTemplate(code));
}

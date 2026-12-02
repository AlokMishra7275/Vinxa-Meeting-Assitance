export const MEETING_TEMPLATES = [
  { id: 'general', label: 'General Meeting' },
  { id: 'daily_standup', label: 'Daily Standup' },
  { id: 'sprint_planning', label: 'Sprint Planning' },
  { id: 'client_meeting', label: 'Client Meeting' },
  { id: 'interview', label: 'Interview' },
  { id: 'project_review', label: 'Project Review' },
];

export function getTemplateLabel(id) {
  return MEETING_TEMPLATES.find((t) => t.id === id)?.label || 'General Meeting';
}

import { jsPDF } from 'jspdf';
import { formatDurationHuman, formatMeetingDateTime } from '../../utils/formatters.js';

export function exportMeetingToPdf(meeting) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed = 24) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 52;
    }
  };

  const addHeading = (text) => {
    ensureSpace(32);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(30, 41, 59);
    doc.text(text, margin, y);
    y += 18;
  };

  const addParagraph = (text, fontSize = 10, color = [51, 65, 85]) => {
    if (!text) return;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(String(text), maxWidth);
    for (const line of lines) {
      ensureSpace(16);
      doc.text(line, margin, y);
      y += 14;
    }
    y += 6;
  };

  // Title & Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(meeting.title || 'Untitled Meeting', maxWidth);
  for (const line of titleLines) {
    doc.text(line, margin, y);
    y += 22;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Vinxa Meeting Notes  |  ${formatMeetingDateTime(meeting.startedAt)}  |  Duration: ${formatDurationHuman(
      meeting.durationSeconds
    )}  |  Speakers: ${meeting.speakerCount || 0}`,
    margin,
    y
  );
  y += 22;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  const notes = meeting.notes || {};

  addHeading('1. Meeting Summary');
  addParagraph(notes.summary || 'No summary generated.');

  addHeading('2. Key Discussion Points');
  if (notes.keyPoints?.length) {
    notes.keyPoints.forEach((pt) => addParagraph(`• ${pt}`));
  } else {
    addParagraph('None recorded.');
  }

  addHeading('3. Decisions Made');
  if (notes.decisions?.length) {
    notes.decisions.forEach((d) => addParagraph(`• ${d}`));
  } else {
    addParagraph('No explicit decisions recorded.');
  }

  addHeading('4. Action Items');
  if (notes.actionItems?.length) {
    notes.actionItems.forEach((a) => {
      addParagraph(
        `• [${a.status || 'pending'}] ${a.task} — Owner: ${a.assignee || 'Unassigned'} | Due: ${
          a.deadline || 'Unspecified'
        }`
      );
    });
  } else {
    addParagraph('No action items recorded.');
  }

  addHeading('5. Deadlines');
  if (notes.deadlines?.length) {
    notes.deadlines.forEach((d) => {
      addParagraph(`• ${d.item} — ${d.date || 'Unspecified'} (${d.owner || 'Unassigned'})`);
    });
  } else {
    addParagraph('No deadlines specified.');
  }

  addHeading('6. Participants');
  addParagraph(
    notes.participants?.length ? notes.participants.join(', ') : 'Unspecified'
  );

  addHeading('7. Full Transcript');
  if (meeting.transcript?.length) {
    meeting.transcript.forEach((seg) => {
      addParagraph(`[${seg.timestampLabel}] ${seg.speaker}: ${seg.text}`, 9.5);
    });
  } else {
    addParagraph('No transcript segments.');
  }

  const safeFilename = (meeting.title || 'vinxa-meeting-notes')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  doc.save(`${safeFilename || 'vinxa-meeting'}.pdf`);
}

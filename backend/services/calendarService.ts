export interface CalendarEventInput {
  eventId: string;
  title: string;
  description: string;
  location: string;
  isRemote: boolean;
  startDate: Date | string;
  endDate: Date | string;
  status: string;
  organizerName?: string;
  updatedAt?: Date | string | null;
}

function toIcsUtc(dateInput: Date | string): string {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildEventIcs(input: CalendarEventInput): {
  filename: string;
  content: string;
} {
  const isCancelled = input.status === 'cancelled';
  const startMs = new Date(input.startDate).getTime();
  const updatedMs = input.updatedAt ? new Date(input.updatedAt).getTime() : startMs;
  const sequence =
    Number.isFinite(updatedMs) && updatedMs > 0
      ? Math.max(0, Math.floor(updatedMs / 1000) % 100000)
      : 0;
  const locationText = input.isRemote ? 'Online / Remote' : input.location || 'TBD';
  const descriptionParts = [input.description || ''];
  if (input.organizerName) {
    descriptionParts.push(`Organizer: ${input.organizerName}`);
  }
  if (isCancelled) {
    descriptionParts.unshift('CANCELLED: This volunteering event has been cancelled.');
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VOLUNTEERLY//Volunteer Calendar//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${isCancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:volunteerly-event-${input.eventId}@volunteerly.local`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(input.startDate)}`,
    `DTEND:${toIcsUtc(input.endDate)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${isCancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `SUMMARY:${escapeIcsText(isCancelled ? `[CANCELLED] ${input.title}` : input.title)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.filter(Boolean).join('\n\n'))}`,
    `LOCATION:${escapeIcsText(locationText)}`,
  ];

  if (!isCancelled) {
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Reminder: ${input.title} starts tomorrow`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-PT1H',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Reminder: ${input.title} starts in 1 hour`)}`,
      'END:VALARM'
    );
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  const safeSlug = String(input.eventId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'event';
  return {
    filename: `volunteerly-${safeSlug}.ics`,
    content: lines.join('\r\n') + '\r\n',
  };
}

export function buildGoogleCalendarUrl(input: CalendarEventInput): string | null {
  if (input.status === 'cancelled') {
    return null;
  }
  const locationText = input.isRemote ? 'Online / Remote' : input.location || '';
  const details = input.organizerName
    ? `${input.description || ''}\n\nOrganizer: ${input.organizerName}`.trim()
    : input.description || '';
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: input.title,
    dates: `${toIcsUtc(input.startDate)}/${toIcsUtc(input.endDate)}`,
    details,
    location: locationText,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

import { format } from 'date-fns';

export type CrewCalendarExportPassage = {
  kind: 'underway' | 'standby';
  routeLabel: string;
  whenLabel: string;
  metaLabel?: string;
};

export type CrewCalendarExportMismatch = {
  date: string;
  vesselState: string;
  personalState: string;
};

export type CrewCalendarExportSummaryRow = {
  name: string;
  role: string;
  atSea: number;
  standby: number;
  underway: number;
  anchor: number;
  moored: number;
  yard: number;
  leave: number;
  logged: number;
  mismatches: number;
  mismatchDetails: CrewCalendarExportMismatch[];
  passages: CrewCalendarExportPassage[];
};

export type CrewCalendarExportInput = {
  vesselName: string;
  from: string;
  to: string;
  logSource: 'vessel' | 'crew';
  rows: CrewCalendarExportSummaryRow[];
};

function csvEscape(value: string | number): string {
  const s = String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'vessel'
  );
}

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Build and download the crew-calendar range CSV. */
export function exportCrewCalendarRangeCsv(input: CrewCalendarExportInput): void {
  const sections: string[] = [];

  sections.push('Meta');
  sections.push(['Field', 'Value'].map(csvEscape).join(','));
  sections.push(
    ['Vessel', input.vesselName].map(csvEscape).join(','),
    ['From', input.from].map(csvEscape).join(','),
    ['To', input.to].map(csvEscape).join(','),
    [
      'Log source',
      input.logSource === 'vessel' ? 'Vessel logs' : 'Crew personal logs',
    ]
      .map(csvEscape)
      .join(','),
    ['Exported at', format(new Date(), "yyyy-MM-dd'T'HH:mm:ss")].map(csvEscape).join(','),
  );
  sections.push('');

  sections.push('Summary');
  sections.push(
    [
      'Name',
      'Role',
      'At sea',
      'Standby',
      'Underway',
      'Anchor',
      'Moored',
      'Yard',
      'Leave',
      'Logged',
      'Mismatches',
    ]
      .map(csvEscape)
      .join(','),
  );
  for (const row of input.rows) {
    sections.push(
      [
        row.name,
        row.role,
        row.atSea,
        row.standby,
        row.underway,
        row.anchor,
        row.moored,
        row.yard,
        row.leave,
        row.logged,
        row.mismatches,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  sections.push('');

  const mismatchRows = input.rows.flatMap((row) =>
    row.mismatchDetails.map((d) => ({ name: row.name, ...d })),
  );
  if (mismatchRows.length > 0) {
    sections.push('Mismatch detail');
    sections.push(
      ['Name', 'Date', 'Vessel state', 'Personal state'].map(csvEscape).join(','),
    );
    for (const d of mismatchRows) {
      sections.push(
        [d.name, d.date, d.vesselState, d.personalState].map(csvEscape).join(','),
      );
    }
    sections.push('');
  }

  const passageRows = input.rows.flatMap((row) =>
    row.passages.map((p) => ({ name: row.name, ...p })),
  );
  if (passageRows.length > 0) {
    sections.push('Passage detail');
    sections.push(
      ['Name', 'Kind', 'Route', 'When', 'Meta'].map(csvEscape).join(','),
    );
    for (const p of passageRows) {
      sections.push(
        [p.name, p.kind, p.routeLabel, p.whenLabel, p.metaLabel ?? '']
          .map(csvEscape)
          .join(','),
      );
    }
  }

  const filename = `crew-calendar-${slugify(input.vesselName)}-${input.from}-to-${input.to}.csv`;
  downloadCsv(sections.join('\n'), filename);
}

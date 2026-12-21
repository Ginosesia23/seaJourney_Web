import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getSeaJourneyLogoDataUrl } from './seajourney-logo-png';
import { invoiceDate, type VesselInvoicePreview } from './vessel-invoice-preview';

export function vesselInvoiceEstimate(preview: VesselInvoicePreview, vessel: string | null) {
  const pdf = new jsPDF();
  pdf.setFillColor(255, 255, 255).rect(0, 0, 210, 297, 'F');
  pdf.setFillColor(7, 25, 48).rect(0, 0, 210, 37, 'F');
  pdf.addImage(getSeaJourneyLogoDataUrl(), 'PNG', 16, 14, 53, 8.55);
  pdf.setTextColor(255, 255, 255).setFontSize(11);
  pdf.text(preview.test ? 'TEST MODE   /   ESTIMATE' : 'ESTIMATE', 194, 21, { align: 'right' });
  pdf.setTextColor(14, 36, 61).setFont('helvetica', 'bold').setFontSize(23);
  pdf.text('Upcoming invoice', 16, 58);
  pdf.setFontSize(11).setFont('helvetica', 'normal');
  pdf.text('Expected billing date   ' + invoiceDate(preview.date), 16, 69);
  const name = pdf.splitTextToSize(vessel || 'Vessel subscription', 175) as string[];
  pdf.text(name, 16, 78);
  autoTable(pdf, {
    startY: 84 + name.length * 5,
    margin: { left: 16, right: 16 },
    theme: 'plain',
    head: [['Item', 'Quantity and rate', 'Amount']],
    body: preview.lines.map((line) => [line.label, line.detail, line.amount]),
    foot: [['Estimated amount due', '', preview.total]],
    showFoot: 'lastPage',
    styles: { cellPadding: 4, fontSize: 10, textColor: [14, 36, 61] },
    headStyles: { fillColor: [14, 36, 61], textColor: 255 },
    footStyles: { fillColor: [226, 242, 254], textColor: [14, 36, 61] },
    alternateRowStyles: { fillColor: [246, 249, 252] },
    columnStyles: { 2: { halign: 'right' } },
    didParseCell: (cell) => {
      if (cell.column.index === 2) cell.cell.styles.halign = 'right';
    },
  });
  let y = (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
  if (y > 268) {
    pdf.addPage();
    y = 20;
  }
  pdf.setTextColor(76, 96, 118).setFont('helvetica', 'normal').setFontSize(10);
  pdf.text(
    'Stripe preview only. No payment is due on this estimate. Crew changes, taxes and credits may affect the final invoice.',
    16,
    y,
    { maxWidth: 174 },
  );
  return pdf;
}

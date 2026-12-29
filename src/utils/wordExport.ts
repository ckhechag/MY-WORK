import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  PageOrientation,
  BorderStyle,
  VerticalAlign,
  ShadingType,
} from 'docx';
import { saveAs } from 'file-saver';
import { OfficialDocument, Task, User } from '../types';
import {
  formatDocDateVi,
  getDeadlineInfo,
  getFileCategory,
  getVietnamDateParts,
  safeFormatDate,
} from './dateUtils';

const thinBorder = {
  style: BorderStyle.SINGLE,
  size: 4,
  color: 'CBD5E1',
};

const tableBorders = {
  top: thinBorder,
  bottom: thinBorder,
  left: thinBorder,
  right: thinBorder,
  insideHorizontal: thinBorder,
  insideVertical: thinBorder,
};

const noBorder = {
  style: BorderStyle.NONE,
  size: 0,
  color: 'FFFFFF',
};

const noTableBorders = {
  top: noBorder,
  bottom: noBorder,
  left: noBorder,
  right: noBorder,
  insideHorizontal: noBorder,
  insideVertical: noBorder,
};

function makeCell(
  text: string | TextRun[],
  options: {
    widthPct?: number;
    bold?: boolean;
    italics?: boolean;
    color?: string;
    fill?: string;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    colSpan?: number;
    size?: number;
  } = {}
): TableCell {
  const runs = Array.isArray(text)
    ? text
    : [
        new TextRun({
          text,
          bold: options.bold,
          italics: options.italics,
          color: options.color || '0F172A',
          size: options.size ?? 20, // 10pt
          font: 'Times New Roman',
        }),
      ];

  return new TableCell({
    columnSpan: options.colSpan,
    verticalAlign: VerticalAlign.CENTER,
    width: options.widthPct
      ? { size: options.widthPct, type: WidthType.PERCENTAGE }
      : undefined,
    shading: options.fill
      ? { type: ShadingType.CLEAR, color: 'auto', fill: options.fill }
      : undefined,
    margins: { top: 80, bottom: 80, left: 110, right: 110 },
    children: [
      new Paragraph({
        alignment: options.align ?? AlignmentType.LEFT,
        spacing: { before: 20, after: 20 },
        children: runs,
      }),
    ],
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function exportTasksDocx(
  tasks: Task[],
  user: User,
  agencyName: string,
  unitName: string,
  onProgress?: (pct: number, label: string) => void
): Promise<void> {
  onProgress?.(15, 'Đang tổng hợp dữ liệu công việc...');
  await sleep(120);

  const nowParts = getVietnamDateParts();
  const exportTime = `${String(nowParts.day).padStart(2, '0')}/${String(nowParts.month).padStart(2, '0')}/${nowParts.year}; ${String(nowParts.hour).padStart(2, '0')}:${String(nowParts.minute).padStart(2, '0')}:${String(nowParts.second).padStart(2, '0')}`;

  const totalCount = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'completed');
  const inProgressTasks = tasks.filter((t) => t.status === 'in_progress');
  const pendingTasks = tasks.filter((t) => t.status === 'pending');
  const upcomingTasks = [...pendingTasks, ...inProgressTasks];

  onProgress?.(40, 'Đang thiết lập tiêu đề & quốc hiệu hành chính...');
  await sleep(120);

  const headerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: noTableBorders,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 45, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: (agencyName || 'CƠ QUAN CHỦ QUẢN').toUpperCase(),
                    size: 22,
                    font: 'Times New Roman',
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: (unitName || 'ĐƠN VỊ TRỰC THUỘC').toUpperCase(),
                    bold: true,
                    size: 22,
                    font: 'Times New Roman',
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: '─────────',
                    size: 18,
                    font: 'Times New Roman',
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 55, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
                    bold: true,
                    size: 22,
                    font: 'Times New Roman',
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'Độc lập - Tự do - Hạnh phúc',
                    bold: true,
                    size: 22,
                    font: 'Times New Roman',
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: '───────────────────',
                    size: 18,
                    font: 'Times New Roman',
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const infoRowTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: noTableBorders,
    rows: [
      new TableRow({
        children: [
          makeCell(`Người báo cáo: ${user.name || 'Người dùng cục bộ'}`, {
            widthPct: 33,
            align: AlignmentType.LEFT,
            italics: true,
            size: 19,
          }),
          makeCell(`Email: ${user.email || 'Chưa đăng nhập'}`, {
            widthPct: 34,
            align: AlignmentType.CENTER,
            italics: true,
            size: 19,
          }),
          makeCell(`Thời gian xuất: ${exportTime}`, {
            widthPct: 33,
            align: AlignmentType.RIGHT,
            italics: true,
            size: 19,
          }),
        ],
      }),
    ],
  });

  onProgress?.(65, 'Đang dựng bảng thống kê tổng quan...');
  await sleep(120);

  const summaryTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: tableBorders,
    rows: [
      new TableRow({
        children: [
          makeCell('TỔNG SỐ CÔNG VIỆC', { widthPct: 25, bold: true, color: 'FFFFFF', fill: '0F2C59', align: AlignmentType.CENTER }),
          makeCell('ĐÃ HOÀN THÀNH', { widthPct: 25, bold: true, color: 'FFFFFF', fill: '0F2C59', align: AlignmentType.CENTER }),
          makeCell('ĐANG THỰC HIỆN', { widthPct: 25, bold: true, color: 'FFFFFF', fill: '0F2C59', align: AlignmentType.CENTER }),
          makeCell('CHƯA THỰC HIỆN', { widthPct: 25, bold: true, color: 'FFFFFF', fill: '0F2C59', align: AlignmentType.CENTER }),
        ],
      }),
      new TableRow({
        children: [
          makeCell(String(totalCount), { widthPct: 25, bold: true, align: AlignmentType.CENTER, size: 24 }),
          makeCell(String(completedTasks.length), { widthPct: 25, bold: true, color: '047857', align: AlignmentType.CENTER, size: 24 }),
          makeCell(String(inProgressTasks.length), { widthPct: 25, bold: true, color: 'B45309', align: AlignmentType.CENTER, size: 24 }),
          makeCell(String(pendingTasks.length), { widthPct: 25, bold: true, color: '991B1B', align: AlignmentType.CENTER, size: 24 }),
        ],
      }),
    ],
  });

  onProgress?.(80, 'Đang lập danh sách chi tiết công việc...');
  await sleep(120);

  const detailRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        makeCell('STT', { widthPct: 6, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
        makeCell('TÊN CÔNG VIỆC', { widthPct: 24, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
        makeCell('NỘI DUNG CÔNG VIỆC', { widthPct: 32, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
        makeCell('NGÀY KẾT THÚC', { widthPct: 12, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
        makeCell('TIẾN TRÌNH', { widthPct: 12, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
        makeCell('THỜI HẠN', { widthPct: 14, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER }),
      ],
    }),
    new TableRow({
      children: [
        makeCell('A', { widthPct: 6, bold: true, fill: 'ECFDF5', color: '065F46', align: AlignmentType.CENTER }),
        makeCell('A. CÔNG VIỆC ĐÃ THỰC HIỆN', { colSpan: 5, bold: true, fill: 'ECFDF5', color: '065F46' }),
      ],
    }),
  ];

  if (completedTasks.length === 0) {
    detailRows.push(
      new TableRow({
        children: [
          makeCell('—', { align: AlignmentType.CENTER }),
          makeCell('Chưa có công việc nào đã hoàn thành trong kỳ báo cáo.', {
            colSpan: 5,
            italics: true,
            color: '64748B',
          }),
        ],
      })
    );
  } else {
    completedTasks.forEach((task, idx) => {
      detailRows.push(
        new TableRow({
          children: [
            makeCell(String(idx + 1), { align: AlignmentType.CENTER }),
            makeCell(task.title, { bold: true }),
            makeCell(task.shortDescription || task.detailedNotes || '—'),
            makeCell(safeFormatDate(task.dueDate), { align: AlignmentType.CENTER }),
            makeCell('100%', { align: AlignmentType.CENTER, color: '047857', bold: true }),
            makeCell('Đã hoàn thành', { align: AlignmentType.CENTER, color: '047857' }),
          ],
        })
      );
    });
  }

  detailRows.push(
    new TableRow({
      children: [
        makeCell('B', { widthPct: 6, bold: true, fill: 'FEF2F2', color: '991B1B', align: AlignmentType.CENTER }),
        makeCell('B. PHƯƠNG HƯỚNG, NHIỆM VỤ CHO TUẦN/THÁNG TỚI', {
          colSpan: 5,
          bold: true,
          fill: 'FEF2F2',
          color: '991B1B',
        }),
      ],
    })
  );

  if (upcomingTasks.length === 0) {
    detailRows.push(
      new TableRow({
        children: [
          makeCell('—', { align: AlignmentType.CENTER }),
          makeCell('Không có công việc tồn đọng hoặc sắp tới.', {
            colSpan: 5,
            italics: true,
            color: '64748B',
          }),
        ],
      })
    );
  } else {
    upcomingTasks.forEach((task, idx) => {
      const deadline = getDeadlineInfo(task);
      const deadlineText = deadline.variant === 'none' ? 'Chưa có hạn' : deadline.label;
      const deadlineColor =
        deadline.variant === 'overdue'
          ? '991B1B'
          : deadline.variant === 'today'
          ? 'B45309'
          : deadline.variant === 'upcoming'
          ? '1E40AF'
          : '64748B';
      const statusText = task.status === 'in_progress' ? 'Đang thực hiện' : 'Chưa thực hiện';

      detailRows.push(
        new TableRow({
          children: [
            makeCell(String(idx + 1), { align: AlignmentType.CENTER }),
            makeCell(task.title, { bold: true }),
            makeCell(task.shortDescription || task.detailedNotes || '—'),
            makeCell(safeFormatDate(task.dueDate), { align: AlignmentType.CENTER }),
            makeCell(statusText, { align: AlignmentType.CENTER, color: task.status === 'in_progress' ? 'B45309' : '475569' }),
            makeCell(deadlineText, { align: AlignmentType.CENTER, color: deadlineColor, bold: deadline.variant === 'overdue' }),
          ],
        })
      );
    });
  }

  const detailTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: tableBorders,
    rows: detailRows,
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: PageOrientation.LANDSCAPE,
            },
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        children: [
          headerTable,
          new Paragraph({ text: '', spacing: { before: 160, after: 80 } }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 100, after: 80 },
            children: [
              new TextRun({
                text: `BÁO CÁO CÔNG TÁC THÁNG ${nowParts.month}, NĂM ${nowParts.year}`,
                bold: true,
                size: 28,
                color: 'C1272D',
                font: 'Times New Roman',
              }),
            ],
          }),
          infoRowTable,
          new Paragraph({
            spacing: { before: 180, after: 80 },
            children: [
              new TextRun({
                text: 'I. Thống kê tổng quan tình hình công việc',
                bold: true,
                size: 22,
                color: '0F2C59',
                font: 'Times New Roman',
              }),
            ],
          }),
          summaryTable,
          new Paragraph({
            spacing: { before: 200, after: 80 },
            children: [
              new TextRun({
                text: 'II. Danh sách báo cáo chi tiết công việc',
                bold: true,
                size: 22,
                color: 'C1272D',
                font: 'Times New Roman',
              }),
            ],
          }),
          detailTable,
        ],
      },
    ],
  });

  onProgress?.(95, 'Đang đóng gói tệp Word (.docx)...');
  const blob = await Packer.toBlob(doc);
  saveAs(blob, 'Xuất báo cáo công việc.docx');
  onProgress?.(100, 'Xuất báo cáo hoàn tất!');
}

export function exportTasksCSV(tasks: Task[]): void {
  const { year, month, day } = getVietnamDateParts();
  const stamp = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  const header = ['STT', 'Tên công việc', 'Nội dung', 'Ưu tiên', 'Trạng thái', 'Ngày bắt đầu', 'Ngày kết thúc', 'Thời hạn', 'Liên kết'];

  const statusLabel: Record<Task['status'], string> = {
    pending: 'Chưa làm',
    in_progress: 'Đang làm',
    completed: 'Hoàn thành',
  };
  const priorityLabel: Record<Task['priority'], string> = {
    high: 'Cao',
    medium: 'Trung bình',
    low: 'Thấp',
  };

  const escapeCsv = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;

  const rows = tasks.map((t, i) => [
    String(i + 1),
    t.title,
    t.shortDescription || '',
    priorityLabel[t.priority] || t.priority,
    statusLabel[t.status] || t.status,
    safeFormatDate(t.startDate),
    safeFormatDate(t.dueDate),
    getDeadlineInfo(t).label,
    t.linkUrl || '',
  ]);

  const csvContent =
    '\uFEFF' + [header, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  saveAs(blob, `cong_viec_${stamp}.csv`);
}

export function exportTasksTxt(tasks: Task[]): void {
  const { year, month, day } = getVietnamDateParts();
  const stamp = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  const statusLabel: Record<Task['status'], string> = {
    pending: 'Chưa làm',
    in_progress: 'Đang làm',
    completed: 'Hoàn thành',
  };
  const lines = [
    `DANH SÁCH CÔNG VIỆC - MY WORK (${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year})`,
    `Tổng số: ${tasks.length} công việc`,
    '='.repeat(60),
    '',
  ];
  tasks.forEach((t, i) => {
    lines.push(`${i + 1}. ${t.title} [${statusLabel[t.status]}]`);
    if (t.shortDescription) lines.push(`   Nội dung: ${t.shortDescription}`);
    lines.push(`   Hạn: ${safeFormatDate(t.dueDate)} (${getDeadlineInfo(t).label})`);
    if (t.linkUrl) lines.push(`   Link: ${t.linkUrl}`);
    if (t.detailedNotes) lines.push(`   Ghi chú: ${t.detailedNotes.replace(/\n/g, ' | ')}`);
    lines.push('');
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8;' });
  saveAs(blob, `cong_viec_${stamp}.txt`);
}

export async function exportOfficialDocsDocx(
  docs: OfficialDocument[],
  selectedYear: string | number
): Promise<void> {
  const nowParts = getVietnamDateParts();
  const exportTime = `${String(nowParts.day).padStart(2, '0')}/${String(nowParts.month).padStart(2, '0')}/${nowParts.year} ${String(nowParts.hour).padStart(2, '0')}:${String(nowParts.minute).padStart(2, '0')}:${String(nowParts.second).padStart(2, '0')}`;
  const yearHeading = selectedYear === 'all' ? 'TẤT CẢ CÁC NĂM' : `NĂM ${selectedYear}`;
  const fileSuffix = selectedYear === 'all' ? 'Tat_Ca' : String(selectedYear);

  const tableRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        makeCell('STT', { widthPct: 4, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('LOẠI VĂN BẢN', { widthPct: 12, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('SỐ VĂN BẢN', { widthPct: 12, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('NGÀY TẠO', { widthPct: 10, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('NĂM', { widthPct: 6, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('NỘI DUNG TÓM TẮT', { widthPct: 28, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('NGUỒN VĂN BẢN', { widthPct: 13, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
        makeCell('FILE ĐÍNH KÈM', { widthPct: 15, bold: true, color: 'FFFFFF', fill: 'C1272D', align: AlignmentType.CENTER, size: 18 }),
      ],
    }),
  ];

  docs.forEach((d, idx) => {
    const isIncoming = d.documentType === 'đến';
    const fileParagraphs: Paragraph[] =
      d.attachments && d.attachments.length > 0
        ? d.attachments.map((att) => {
            const cat = getFileCategory(att.name, att.mimeType);
            return new Paragraph({
              spacing: { before: 15, after: 15 },
              children: [
                new TextRun({
                  text: `[${cat.label}] ${att.name}`,
                  size: 17,
                  font: 'Times New Roman',
                  color: '1E293B',
                }),
              ],
            });
          })
        : [
            new Paragraph({
              children: [
                new TextRun({
                  text: 'Không có file',
                  italics: true,
                  color: '94A3B8',
                  size: 17,
                  font: 'Times New Roman',
                }),
              ],
            }),
          ];

    tableRows.push(
      new TableRow({
        children: [
          makeCell(String(idx + 1), { widthPct: 4, align: AlignmentType.CENTER, size: 18 }),
          makeCell(isIncoming ? 'Văn bản Đến' : 'Văn bản Đi', {
            widthPct: 12,
            bold: true,
            color: isIncoming ? '1E40AF' : '991B1B',
            align: AlignmentType.CENTER,
            size: 18,
          }),
          makeCell(d.docNumber || '—', { widthPct: 12, bold: true, align: AlignmentType.CENTER, size: 18 }),
          makeCell(formatDocDateVi(d.releaseDate), { widthPct: 10, align: AlignmentType.CENTER, size: 18 }),
          makeCell(String(d.year || '—'), { widthPct: 6, align: AlignmentType.CENTER, size: 18 }),
          makeCell(d.summary || '—', { widthPct: 28, size: 18 }),
          makeCell(d.source || '—', { widthPct: 13, size: 18 }),
          new TableCell({
            width: { size: 15, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 60, bottom: 60, left: 90, right: 90 },
            children: fileParagraphs,
          }),
        ],
      })
    );
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { orientation: PageOrientation.LANDSCAPE },
            margin: { top: 600, bottom: 600, left: 560, right: 560 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 40, after: 80 },
            children: [
              new TextRun({
                text: `BẢNG THỐNG KÊ VĂN BẢN ĐI VÀ ĐẾN ${yearHeading}`,
                bold: true,
                size: 28,
                color: 'C1272D',
                font: 'Times New Roman',
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 180 },
            children: [
              new TextRun({
                text: `Thời điểm xuất báo cáo: ${exportTime}  |  Tổng số văn bản: ${docs.length}`,
                italics: true,
                size: 20,
                color: '475569',
                font: 'Times New Roman',
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: tableBorders,
            rows: tableRows,
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `Thong_Ke_Van_Ban_${fileSuffix}.docx`);
}

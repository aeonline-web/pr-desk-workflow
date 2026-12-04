// Minimal dependency-free .xlsx writer for PR Desk reports.
// Supports: several sheets, inline strings, numbers, formulas with cached values,
// fixed cell styles, column widths, merged cells, frozen header row and auto filter.

export type XlsxCell = { v?: string | number | null; f?: string; s?: number };
export type XlsxInput = XlsxCell | string | number | null;
export type XlsxSheet = {
  name: string;
  rows: XlsxInput[][];
  colWidths?: number[];
  merges?: string[];
  freezeHeader?: boolean;
  autoFilter?: boolean;
  showGridLines?: boolean;
};

// Style indexes into <cellXfs> below.
export const XS = {
  none: 0, title: 1, subtitle: 2, header: 3, label: 4, text: 5, int: 6, money: 7, percent: 8, qty: 9,
  totalText: 10, totalInt: 11, totalPercent: 12,
  amber: 13, violet: 14, orange: 15, blue: 16, emerald: 17, slate: 18,
} as const;

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function esc(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function colName(index: number): string {
  let n = index + 1, out = "";
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}
function normalize(input: XlsxInput): XlsxCell {
  if (input === null || input === undefined) return {};
  if (typeof input === "string" || typeof input === "number") return { v: input };
  return input;
}

function cellXml(ref: string, input: XlsxInput): string {
  const cell = normalize(input);
  const style = cell.s ? ` s="${cell.s}"` : "";
  const v = cell.v;
  if (cell.f !== undefined) {
    const isText = typeof v === "string";
    const cached = v === undefined || v === null ? "" : `<v>${esc(String(v))}</v>`;
    return `<c r="${ref}"${style}${isText ? ' t="str"' : ""}><f>${esc(cell.f)}</f>${cached}</c>`;
  }
  if (v === undefined || v === null || v === "") return style ? `<c r="${ref}"${style}/>` : "";
  if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"${style}><v>${v}</v></c>` : `<c r="${ref}"${style}/>`;
  // Stored as a string cell, so text like "=1+1" is never evaluated as a formula.
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheet, selected: boolean): string {
  const lastCol = Math.max(1, ...sheet.rows.map((row) => row.length));
  const rowsXml = sheet.rows.map((row, r) => {
    const cells = row.map((cell, c) => cellXml(`${colName(c)}${r + 1}`, cell)).join("");
    return `<row r="${r + 1}">${cells}</row>`;
  }).join("");
  const pane = sheet.freezeHeader ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : "";
  const cols = sheet.colWidths?.length ? `<cols>${sheet.colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const filter = sheet.autoFilter ? `<autoFilter ref="A1:${colName(lastCol - 1)}${Math.max(1, sheet.rows.length)}"/>` : "";
  const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  return `${XML_HEAD}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ""}${sheet.showGridLines === false ? ' showGridLines="0"' : ""}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowsXml}</sheetData>${filter}${merges}</worksheet>`;
}

function stylesXml(): string {
  const font = (extra: string, size = 11) => `<font>${extra}<sz val="${size}"/><name val="Arial"/></font>`;
  const fonts = [
    font(""), font("<b/>"), font('<b/><color rgb="FFFFFFFF"/>'), font('<b/><color rgb="FF1E1B4B"/>', 16), font('<i/><color rgb="FF64748B"/>', 10),
  ];
  const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = [
    '<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
    fill("4338CA"), fill("F1F5F9"), fill("FEF3C7"), fill("EDE9FE"), fill("FFEDD5"), fill("DBEAFE"), fill("D1FAE5"), fill("E2E8F0"),
  ];
  const side = (name: string) => `<${name} style="thin"><color rgb="FFCBD5E1"/></${name}>`;
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', `<border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border>`];
  // [numFmtId, fontId, fillId, borderId, alignment]
  const xf = (num: number, fontId: number, fillId: number, borderId: number, align = "") =>
    `<xf numFmtId="${num}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${align ? ' applyAlignment="1">' + align + "</xf>" : "/>"}`;
  const top = '<alignment vertical="top" wrapText="1"/>';
  const topPlain = '<alignment vertical="top"/>';
  const status = (fillId: number) => xf(0, 0, fillId, 1, '<alignment vertical="top" horizontal="center" wrapText="1"/>');
  const xfs = [
    xf(0, 0, 0, 0), xf(0, 3, 0, 0), xf(0, 4, 0, 0),
    xf(0, 2, 2, 1, '<alignment horizontal="center" vertical="center" wrapText="1"/>'),
    xf(0, 1, 3, 1, '<alignment vertical="center" wrapText="1"/>'),
    xf(0, 0, 0, 1, top), xf(3, 0, 0, 1, topPlain), xf(164, 0, 0, 1, topPlain), xf(165, 0, 0, 1, topPlain), xf(166, 0, 0, 1, topPlain),
    xf(0, 1, 3, 1, topPlain), xf(3, 1, 3, 1, topPlain), xf(165, 1, 3, 1, topPlain),
    status(4), status(5), status(6), status(7), status(8), status(9),
  ];
  return `${XML_HEAD}<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="#,##0.###"/></numFmts><fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="${borders.length}">${borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

// ---- ZIP (store only, no compression) ----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
function crc32(data: Uint8Array): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const entries = files.map((file) => ({ ...file, nameBytes: encoder.encode(file.name), crc: crc32(file.data), offset: 0 }));
  const localSize = entries.reduce((sum, e) => sum + 30 + e.nameBytes.length + e.data.length, 0);
  const centralSize = entries.reduce((sum, e) => sum + 46 + e.nameBytes.length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let pos = 0;
  for (const e of entries) {
    e.offset = pos;
    view.setUint32(pos, 0x04034b50, true); view.setUint16(pos + 4, 20, true); view.setUint16(pos + 6, 0x0800, true);
    view.setUint16(pos + 8, 0, true); view.setUint16(pos + 10, dosTime, true); view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, e.crc, true); view.setUint32(pos + 18, e.data.length, true); view.setUint32(pos + 22, e.data.length, true);
    view.setUint16(pos + 26, e.nameBytes.length, true); view.setUint16(pos + 28, 0, true);
    out.set(e.nameBytes, pos + 30); out.set(e.data, pos + 30 + e.nameBytes.length);
    pos += 30 + e.nameBytes.length + e.data.length;
  }
  const centralStart = pos;
  for (const e of entries) {
    view.setUint32(pos, 0x02014b50, true); view.setUint16(pos + 4, 20, true); view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, 0x0800, true); view.setUint16(pos + 10, 0, true); view.setUint16(pos + 12, dosTime, true); view.setUint16(pos + 14, dosDate, true);
    view.setUint32(pos + 16, e.crc, true); view.setUint32(pos + 20, e.data.length, true); view.setUint32(pos + 24, e.data.length, true);
    view.setUint16(pos + 28, e.nameBytes.length, true); view.setUint16(pos + 30, 0, true); view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true); view.setUint16(pos + 36, 0, true); view.setUint32(pos + 38, 0, true); view.setUint32(pos + 42, e.offset, true);
    out.set(e.nameBytes, pos + 46);
    pos += 46 + e.nameBytes.length;
  }
  view.setUint32(pos, 0x06054b50, true); view.setUint16(pos + 4, 0, true); view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, entries.length, true); view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, pos - centralStart, true); view.setUint32(pos + 16, centralStart, true); view.setUint16(pos + 20, 0, true);
  return out;
}

export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const encoder = new TextEncoder();
  const text = (name: string, content: string) => ({ name, data: encoder.encode(content) });
  const definedNames = sheets
    .map((sheet, index) => sheet.autoFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${esc(sheet.name)}!$A$1:$${colName(Math.max(1, ...sheet.rows.map((r) => r.length)) - 1)}$${Math.max(1, sheet.rows.length)}</definedName>` : "")
    .join("");
  return zip([
    text("[Content_Types].xml", `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    text("_rels/.rels", `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    text("xl/workbook.xml", `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`),
    text("xl/_rels/workbook.xml.rels", `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`),
    text("xl/styles.xml", stylesXml()),
    ...sheets.map((sheet, i) => text(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet, i === 0))),
  ]);
}

export function downloadXlsx(fileName: string, sheets: XlsxSheet[]) {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName; anchor.click();
  URL.revokeObjectURL(url);
}

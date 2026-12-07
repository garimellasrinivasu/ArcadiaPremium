import JSZip from "jszip";

/**
 * Turn the first <table> of an HTML string into a real .xlsx file and download it.
 * Keeps inline cell styles that matter in Excel: background colour, text colour,
 * bold, font size, alignment, borders, colspan (merged cells) and line breaks.
 * Plain numbers become numeric cells unless the cell asks for text (mso-number-format:'\@').
 */
export async function downloadHtmlTableAsXlsx(html: string, sheetName: string, fileName: string): Promise<void> {
  const blob = await htmlTableToXlsx(html, sheetName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName.replace(/\.xlsx?$/i, "") + ".xlsx";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type CellStyle = { bg?: string; color?: string; bold: boolean; size: number; align?: string; border: boolean; wrap: boolean; numFmt: number };

const xmlEsc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    // characters not allowed in XML 1.0
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/** "#abc", "#aabbcc" or "rgb(r, g, b)" → "FFAABBCC"; undefined for transparent/unknown. */
function toArgb(c: string | undefined): string | undefined {
  if (!c) return undefined;
  c = c.trim().toLowerCase();
  let m = c.match(/^#([0-9a-f]{3})$/);
  if (m) return "FF" + m[1].split("").map((x) => x + x).join("").toUpperCase();
  m = c.match(/^#([0-9a-f]{6})$/);
  if (m) return "FF" + m[1].toUpperCase();
  m = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return undefined;
    return "FF" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  const named: Record<string, string> = { white: "FFFFFFFF", black: "FF000000", red: "FFFF0000" };
  return named[c];
}

function colName(i: number): string {
  let s = "";
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

function cellText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return (clone.textContent || "").replace(/[ \t\r]+/g, " ").replace(/ *\n */g, "\n").trim();
}

export async function htmlTableToXlsx(html: string, sheetName: string): Promise<Blob> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table");
  const rows = table ? Array.from(table.querySelectorAll("tr")) : [];

  // Style registries (index 0 = default for each)
  const fonts: string[] = ['<font><sz val="10"/><name val="Arial"/></font>'];
  const fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders: string[] = ["<border><left/><right/><top/><bottom/><diagonal/></border>",
    '<border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="thin"><color rgb="FF999999"/></top><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border>'];
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const xfIndex = new Map<string, number>();
  const idx = (list: string[], item: string) => {
    let i = list.indexOf(item);
    if (i < 0) { list.push(item); i = list.length - 1; }
    return i;
  };
  const styleId = (s: CellStyle): number => {
    const key = JSON.stringify(s);
    const hit = xfIndex.get(key);
    if (hit !== undefined) return hit;
    const fontId = idx(fonts, `<font>${s.bold ? "<b/>" : ""}<sz val="${s.size}"/>${s.color ? `<color rgb="${s.color}"/>` : ""}<name val="Arial"/></font>`);
    const fillId = s.bg ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${s.bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const borderId = s.border ? 1 : 0;
    const align = `<alignment vertical="top"${s.align ? ` horizontal="${s.align}"` : ""}${s.wrap ? ' wrapText="1"' : ""}/>`;
    xfs.push(`<xf numFmtId="${s.numFmt}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${s.numFmt ? ' applyNumberFormat="1"' : ""}>${align}</xf>`);
    xfIndex.set(key, xfs.length - 1);
    return xfs.length - 1;
  };

  const occupied = new Set<string>(); // "r:c" taken by an earlier merge
  const merges: string[] = [];
  const colWidths: number[] = [];
  const sheetRows: string[] = [];
  const rowHeights: (number | undefined)[] = [];

  rows.forEach((tr, r) => {
    const trStyle = (tr as HTMLElement).style;
    const trBg = toArgb(trStyle.backgroundColor || trStyle.background);
    const trColor = toArgb(trStyle.color);
    const trBold = /bold|[6-9]00/.test(trStyle.fontWeight || "");
    let c = 0;
    const cellsXml: string[] = [];
    let maxLines = 1;
    let maxSize = 10;
    Array.from(tr.children).forEach((cell) => {
      if (!/^(TD|TH)$/.test(cell.tagName)) return;
      while (occupied.has(`${r}:${c}`)) c++;
      const el = cell as HTMLElement;
      const raw = el.getAttribute("style") || "";
      const st = el.style;
      const span = Math.max(1, parseInt(el.getAttribute("colspan") || "1", 10) || 1);
      const text = cellText(el);
      const px = parseFloat(st.fontSize || "");
      const size = px ? Math.round(px * 0.75 * 2) / 2 + 1 : 10;
      const forceText = /mso-number-format\s*:\s*['"]?\\?@/.test(raw);
      const thousands = /mso-number-format\s*:\s*['"]?#\\?,##0/.test(raw);
      const numeric = !forceText && /^-?\d+(\.\d+)?$/.test(text.replace(/,/g, "")) && text.replace(/,/g, "").length < 15
        && !(text.length > 1 && text.startsWith("0") && !text.startsWith("0."));
      const style: CellStyle = {
        bg: toArgb(st.backgroundColor || st.background) ?? trBg,
        color: toArgb(st.color) ?? trColor,
        bold: el.tagName === "TH" || /bold|[6-9]00/.test(st.fontWeight || "") || trBold,
        size,
        align: st.textAlign === "center" ? "center" : st.textAlign === "right" ? "right" : undefined,
        border: /border/.test(raw) || el.tagName === "TH",
        wrap: text.includes("\n") || /width\s*:/.test(raw) || (span === 1 && text.length > 58),
        numFmt: numeric && thousands ? 3 : 0,
      };
      const ref = `${colName(c)}${r + 1}`;
      const s = styleId(style);
      if (text === "") cellsXml.push(`<c r="${ref}" s="${s}"/>`);
      else if (numeric) cellsXml.push(`<c r="${ref}" s="${s}"><v>${Number(text.replace(/,/g, ""))}</v></c>`);
      else cellsXml.push(`<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(text)}</t></is></c>`);

      const lines = text.split("\n");
      // long single-column text wraps at ~58 characters
      const visualLines = span === 1 ? lines.reduce((t, l) => t + Math.max(1, Math.ceil(l.length / 58)), 0) : lines.length;
      maxLines = Math.max(maxLines, visualLines);
      maxSize = Math.max(maxSize, size);
      if (span > 1) {
        merges.push(`${ref}:${colName(c + span - 1)}${r + 1}`);
        // styled empty cells keep the merged area's border/fill
        for (let k = 1; k < span; k++) cellsXml.push(`<c r="${colName(c + k)}${r + 1}" s="${s}"/>`);
        for (let k = 1; k < span; k++) occupied.add(`${r}:${c + k}`);
      } else {
        const longest = Math.max(...lines.map((l) => l.length));
        const w = Math.min(60, Math.max(6, longest * (size / 10) + 2));
        colWidths[c] = Math.max(colWidths[c] || 8, w);
      }
      c += span;
    });
    rowHeights.push(maxLines > 1 || maxSize > 11 ? Math.max(maxLines, 1) * maxSize * 1.35 : undefined);
    sheetRows.push(`<row r="${r + 1}"${rowHeights[r] ? ` ht="${rowHeights[r]!.toFixed(1)}" customHeight="1"` : ""}>${cellsXml.join("")}</row>`);
  });

  const cols = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${(w || 10).toFixed(1)}" customWidth="1"/>`).join("")}</cols>`
    : "";

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0" showGridLines="1"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>${cols}
<sheetData>${sheetRows.join("")}</sheetData>
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="${fonts.length}">${fonts.join("")}</fonts>
<fills count="${fills.length}">${fills.join("")}</fills>
<borders count="${borders.length}">${borders.join("")}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const safeSheet = xmlEsc(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);
  zip.file("xl/worksheets/sheet1.xml", sheet);
  zip.file("xl/styles.xml", styles);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

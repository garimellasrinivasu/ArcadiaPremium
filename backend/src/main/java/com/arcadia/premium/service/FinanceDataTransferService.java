package com.arcadia.premium.service;

import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Arcadia Financials data to and from Excel: one sheet per table, row 1 = column names, every value as text (ISO dates).
 * Export is for Admins anywhere. Import REPLACES these tables and is refused unless the database is on this computer
 * (production's database host is "db", so production never imports) or app.finance.data-import=on.
 * Attachments (files on the server's disk) are not in the file: the names come across, the files do not.
 */
@Service
public class FinanceDataTransferService {

    /** parents first; import deletes in reverse and inserts in this order */
    public static final List<String> TABLES = List.of(
            "finance_request_types", "finance_vendor_options", "finance_requests", "finance_approvals", "finance_payments",
            "finance_request_events", "finance_invoices", "finance_request_invoices", "finance_receipts");
    private static final DateTimeFormatter TS = DateTimeFormatter.ISO_LOCAL_DATE_TIME;

    private final JdbcTemplate jdbc;
    private final String datasourceUrl;
    private final String importSetting;

    public FinanceDataTransferService(JdbcTemplate jdbc,
                                      @Value("${spring.datasource.url:}") String datasourceUrl,
                                      @Value("${app.finance.data-import:auto}") String importSetting) {
        this.jdbc = jdbc; this.datasourceUrl = datasourceUrl; this.importSetting = importSetting;
    }

    /** on = always, off = never, auto = only when the database runs on this computer */
    public boolean importEnabled() {
        String s = importSetting == null ? "auto" : importSetting.trim().toLowerCase();
        if (s.equals("on") || s.equals("true")) return true;
        if (s.equals("off") || s.equals("false")) return false;
        String u = datasourceUrl == null ? "" : datasourceUrl.toLowerCase();
        return u.startsWith("jdbc:postgresql://localhost") || u.startsWith("jdbc:postgresql://127.0.0.1");
    }

    private boolean exists(String table) {
        Integer n = jdbc.queryForObject("select count(*) from information_schema.tables where table_schema = current_schema() and table_name = ?", Integer.class, table);
        return n != null && n > 0;
    }

    /** column name -> data_type, in table order */
    private LinkedHashMap<String, String> columns(String table) {
        LinkedHashMap<String, String> m = new LinkedHashMap<>();
        jdbc.query("select column_name, data_type from information_schema.columns where table_schema = current_schema() and table_name = ? order by ordinal_position",
                rs -> { m.put(rs.getString(1), rs.getString(2)); }, table);
        return m;
    }

    // ---------------------------------------------------------------- export

    public byte[] exportXlsx(String byName) throws IOException {
        try (Workbook wb = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            CellStyle bold = wb.createCellStyle();
            Font f = wb.createFont(); f.setBold(true); bold.setFont(f);
            Sheet about = wb.createSheet("About");
            int ar = 0;
            about.createRow(ar++).createCell(0).setCellValue("Arcadia Financials data export");
            Row r1 = about.createRow(ar++); r1.createCell(0).setCellValue("Exported at"); r1.createCell(1).setCellValue(LocalDateTime.now().withNano(0).format(TS));
            Row r2 = about.createRow(ar++); r2.createCell(0).setCellValue("Exported by"); r2.createCell(1).setCellValue(byName == null ? "" : byName);
            about.createRow(ar++).createCell(0).setCellValue("Import this file in a test copy of Arcadia Premium (Arcadia Financials › InFlow › Import). Do not edit the sheets.");
            ar++;
            Row h = about.createRow(ar++); h.createCell(0).setCellValue("Sheet"); h.createCell(1).setCellValue("Rows");
            h.getCell(0).setCellStyle(bold); h.getCell(1).setCellStyle(bold);
            for (String t : TABLES) {
                if (!exists(t)) continue;
                List<String> cols = new ArrayList<>(columns(t).keySet());
                Sheet sh = wb.createSheet(t);
                Row hr = sh.createRow(0);
                for (int i = 0; i < cols.size(); i++) { Cell c = hr.createCell(i); c.setCellValue(cols.get(i)); c.setCellStyle(bold); }
                int[] n = {0};
                jdbc.query("select * from " + t + " order by id", rs -> {
                    Row row = sh.createRow(++n[0]);
                    for (int i = 0; i < cols.size(); i++) {
                        String v = text(rs.getObject(cols.get(i)));
                        if (v == null) continue;
                        if (v.length() > 32000) throw new IllegalStateException(t + "." + cols.get(i) + " row id " + rs.getObject("id") + " is too long for Excel");
                        row.createCell(i).setCellValue(v);
                    }
                });
                sh.createFreezePane(0, 1);
                Row cr = about.createRow(ar++); cr.createCell(0).setCellValue(t); cr.createCell(1).setCellValue(n[0]);
            }
            about.setColumnWidth(0, 30 * 256); about.setColumnWidth(1, 22 * 256);
            wb.write(out);
            return out.toByteArray();
        }
    }

    private static String text(Object o) {
        if (o == null) return null;
        if (o instanceof Timestamp t) return t.toLocalDateTime().format(TS);
        if (o instanceof java.sql.Date d) return d.toLocalDate().toString();
        if (o instanceof BigDecimal b) return b.toPlainString();
        return String.valueOf(o);
    }

    // ---------------------------------------------------------------- import

    /** Replaces the Arcadia Financials tables found in the file with the file's rows (same ids). Returns rows per table. */
    @Transactional
    public Map<String, Object> importXlsx(MultipartFile file) throws IOException {
        if (!importEnabled()) throw new IllegalStateException("Import is switched off here: it only runs on a test copy (database on this computer)");
        if (file == null || file.isEmpty()) throw new IllegalArgumentException("Choose the exported .xlsx file");
        if (!String.valueOf(file.getOriginalFilename()).toLowerCase().endsWith(".xlsx")) throw new IllegalArgumentException("Upload the .xlsx file from Export");
        Map<String, List<Map<String, String>>> data = new LinkedHashMap<>();
        try (InputStream in = file.getInputStream(); Workbook wb = WorkbookFactory.create(in)) {
            DataFormatter fmt = new DataFormatter();
            for (String t : TABLES) {
                Sheet sh = wb.getSheet(t);
                if (sh == null) continue;
                Row hr = sh.getRow(0);
                if (hr == null) continue;
                List<String> hdr = new ArrayList<>();
                for (int i = 0; i < hr.getLastCellNum(); i++) hdr.add(fmt.formatCellValue(hr.getCell(i)).trim());
                List<Map<String, String>> rows = new ArrayList<>();
                for (int r = 1; r <= sh.getLastRowNum(); r++) {
                    Row row = sh.getRow(r);
                    if (row == null) continue;
                    Map<String, String> m = new LinkedHashMap<>();
                    for (int i = 0; i < hdr.size(); i++) {
                        if (hdr.get(i).isEmpty()) continue;
                        Cell c = row.getCell(i);
                        String v = c == null ? null : fmt.formatCellValue(c);
                        m.put(hdr.get(i), v == null || v.isEmpty() ? null : v);
                    }
                    if (m.get("id") != null) rows.add(m);
                }
                data.put(t, rows);
            }
        }
        if (!data.containsKey("finance_requests")) throw new IllegalArgumentException("This is not an Arcadia Financials export: the finance_requests sheet is missing");

        // partner user ids differ between servers: match approvers to this copy's members by name
        Map<String, Long> memberIds = new HashMap<>();
        if (exists("finance_approval_members"))
            jdbc.query("select display_name, user_id from finance_approval_members", rs -> { memberIds.put(norm(rs.getString(1)), rs.getLong(2)); });
        int remapped = 0;
        for (Map<String, String> a : data.getOrDefault("finance_approvals", List.of())) {
            Long id = memberIds.get(norm(a.get("partner_name")));
            if (id != null && !String.valueOf(id).equals(a.get("partner_user_id"))) { a.put("partner_user_id", String.valueOf(id)); remapped++; }
        }

        List<String> present = TABLES.stream().filter(data::containsKey).filter(this::exists).toList();
        for (int i = present.size() - 1; i >= 0; i--) jdbc.update("delete from " + present.get(i));
        Map<String, Object> counts = new LinkedHashMap<>();
        for (String t : present) {
            LinkedHashMap<String, String> types = columns(t);
            List<Map<String, String>> rows = data.get(t);
            if (rows.isEmpty()) { counts.put(t, 0); continue; }
            List<String> cols = rows.get(0).keySet().stream().filter(types::containsKey).toList();
            String sql = "insert into " + t + " (" + String.join(", ", cols) + ") values (" + String.join(", ", Collections.nCopies(cols.size(), "?")) + ")";
            int rn = 1;
            for (Map<String, String> row : rows) {
                rn++;
                Object[] args = new Object[cols.size()];
                for (int i = 0; i < cols.size(); i++) {
                    try { args[i] = convert(row.get(cols.get(i)), types.get(cols.get(i))); }
                    catch (RuntimeException e) { throw new IllegalArgumentException(t + " row " + rn + ", " + cols.get(i) + ": \"" + row.get(cols.get(i)) + "\" is not valid"); }
                }
                jdbc.update(sql, args);
            }
            String seq = jdbc.queryForObject("select pg_get_serial_sequence(?, 'id')", String.class, t);
            if (seq != null) jdbc.queryForObject("select setval('" + seq + "', greatest(coalesce((select max(id) from " + t + "), 0), 1))", Long.class);
            counts.put(t, rows.size());
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("tables", counts);
        res.put("approversMatchedByName", remapped);
        return res;
    }

    private static String norm(String s) { return s == null ? "" : s.trim().replaceAll("\\s+", " ").toLowerCase(); }

    private static Object convert(String v, String type) {
        if (v == null) return null;
        String t = type == null ? "" : type.toLowerCase();
        if (t.equals("bigint")) return Long.valueOf(v.trim());
        if (t.equals("integer") || t.equals("smallint")) return Integer.valueOf(v.trim());
        if (t.equals("numeric") || t.startsWith("double") || t.equals("real")) return new BigDecimal(v.trim());
        if (t.equals("boolean")) return Boolean.valueOf(v.trim());
        if (t.equals("date")) return LocalDate.parse(v.trim());
        if (t.startsWith("timestamp")) return LocalDateTime.parse(v.trim());
        return v;
    }
}

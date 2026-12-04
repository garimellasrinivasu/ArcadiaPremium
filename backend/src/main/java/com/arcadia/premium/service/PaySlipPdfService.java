package com.arcadia.premium.service;

import com.arcadia.premium.dto.PaySlipDto;
import com.lowagie.text.Chunk;
import com.lowagie.text.Document;
import com.lowagie.text.Element;
import com.lowagie.text.Font;
import com.lowagie.text.Image;
import com.lowagie.text.PageSize;
import com.lowagie.text.Paragraph;
import com.lowagie.text.Phrase;
import com.lowagie.text.Rectangle;
import com.lowagie.text.pdf.PdfPCell;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfWriter;
import com.lowagie.text.pdf.draw.LineSeparator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;

/** Builds the pay slip as an A4 PDF, laid out like the printed pay slip. */
@Service
public class PaySlipPdfService {

    private static final Logger log = LoggerFactory.getLogger(PaySlipPdfService.class);

    private static final Color NAVY = new Color(0x1e, 0x3a, 0x5f);
    private static final Color TEXT_NAVY = new Color(0x1F, 0x38, 0x64);
    private static final Color RED = new Color(0xE3, 0x06, 0x13);
    private static final Color GRID = new Color(0xDD, 0xDD, 0xDD);
    private static final Color TOTAL_BG = new Color(0xF0, 0xF4, 0xF8);
    private static final String[] MONTHS = {"", "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
            "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"};
    private static final String[] MONTHS_SHORT = {"", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
            "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};

    private final Font fName = new Font(Font.TIMES_ROMAN, 20, Font.BOLD, RED);
    private final Font fAddr = new Font(Font.HELVETICA, 9, Font.NORMAL, TEXT_NAVY);
    private final Font fAddrBold = new Font(Font.HELVETICA, 9, Font.BOLD, TEXT_NAVY);
    private final Font fHeader = new Font(Font.HELVETICA, 11, Font.BOLD, Color.WHITE);
    private final Font fLabel = new Font(Font.HELVETICA, 9, Font.BOLD, new Color(0x44, 0x44, 0x44));
    private final Font fValue = new Font(Font.HELVETICA, 9, Font.NORMAL, new Color(0x11, 0x11, 0x11));
    private final Font fTh = new Font(Font.HELVETICA, 9, Font.BOLD, Color.WHITE);
    private final Font fCell = new Font(Font.HELVETICA, 9, Font.NORMAL, new Color(0x22, 0x22, 0x22));
    private final Font fBold = new Font(Font.HELVETICA, 9, Font.BOLD, new Color(0x22, 0x22, 0x22));
    private final Font fNet = new Font(Font.HELVETICA, 11, Font.BOLD, Color.WHITE);
    private final Font fWords = new Font(Font.HELVETICA, 9, Font.ITALIC, new Color(0x33, 0x33, 0x33));
    private final Font fWordsBold = new Font(Font.HELVETICA, 9, Font.BOLDITALIC, new Color(0x22, 0x22, 0x22));
    private final Font fCompany = new Font(Font.HELVETICA, 10, Font.BOLD, NAVY);
    private final Font fSmall = new Font(Font.HELVETICA, 8, Font.ITALIC, new Color(0x77, 0x77, 0x77));

    public byte[] build(PaySlipDto p) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Document doc = new Document(PageSize.A4, 40, 40, 36, 36);
            PdfWriter.getInstance(doc, out);
            doc.addTitle("Pay Slip " + monthLabel(p.getPayMonth()) + " - " + p.getEmployeeName());
            doc.open();

            letterhead(doc);

            PdfPTable box = new PdfPTable(1);
            box.setWidthPercentage(100);
            PdfPCell head = new PdfPCell(new Phrase("PAY SLIP FOR THE MONTH OF " + monthLabel(p.getPayMonth()), fHeader));
            head.setBackgroundColor(NAVY);
            head.setHorizontalAlignment(Element.ALIGN_CENTER);
            head.setPadding(8);
            head.setBorderColor(NAVY);
            box.addCell(head);
            doc.add(box);

            // Employee details: label, value, label, value
            PdfPTable info = new PdfPTable(new float[]{1.25f, 1.75f, 1.25f, 1.75f});
            info.setWidthPercentage(100);
            BigDecimal leaves = orZero(p.getNoOfLeaves());
            int working = p.getWorkingDays() != null ? p.getWorkingDays() : 0;
            BigDecimal paidDays = BigDecimal.valueOf(working).subtract(leaves);
            infoRow(info, "Name of Employee:", p.getEmployeeName(), "Employee ID:", p.getEmployeeId());
            infoRow(info, "Designation:", p.getDesignation(), "Date of Joining:", date(p.getDateOfJoining()));
            infoRow(info, "Department:", p.getDepartment(), "PAN No:", p.getPanNo());
            infoRow(info, "Working Days:", String.valueOf(working), "No. of Leaves:", days(leaves));
            infoRow(info, "Paid Days:", days(paidDays), "Paid Date:", date(p.getPaidDate()));
            doc.add(info);

            // Earnings and deductions side by side
            PdfPTable t = new PdfPTable(new float[]{2.2f, 1.3f, 2.2f, 1.3f});
            t.setWidthPercentage(100);
            th(t, "EARNINGS", 2, Element.ALIGN_LEFT);
            th(t, "DEDUCTIONS", 2, Element.ALIGN_LEFT);
            th(t, "Description", 1, Element.ALIGN_LEFT);
            th(t, "Amount", 1, Element.ALIGN_RIGHT);
            th(t, "Description", 1, Element.ALIGN_LEFT);
            th(t, "Amount", 1, Element.ALIGN_RIGHT);
            String[][] rows = {
                    {"BASIC", money(p.getBasic()), "PROVIDENT FUND", money(p.getProvidentFund())},
                    {"HRA", money(p.getHra()), "ESI", money(p.getEsi())},
                    {"SPECIAL ALLOWANCES", money(p.getSpecialAllowances()), "PROFESSIONAL TAX", money(p.getProfessionalTax())},
                    {"", "", "TDS ON SALARY", money(p.getTds())},
                    {"", "", "ADVANCES", money(p.getAdvances())},
                    {"", "", "LOSS OF PAY (LOP)", money(p.getLossOfPay())},
            };
            for (String[] r : rows) {
                td(t, r[0], fCell, Element.ALIGN_LEFT, null);
                td(t, r[1], fCell, Element.ALIGN_RIGHT, null);
                td(t, r[2], fCell, Element.ALIGN_LEFT, null);
                td(t, r[3], fCell, Element.ALIGN_RIGHT, null);
            }
            td(t, "GROSS SALARY", fBold, Element.ALIGN_LEFT, TOTAL_BG);
            td(t, money(p.getGrossSalary()), fBold, Element.ALIGN_RIGHT, TOTAL_BG);
            td(t, "TOTAL DEDUCTIONS", fBold, Element.ALIGN_LEFT, TOTAL_BG);
            td(t, money(p.getTotalDeductions()), fBold, Element.ALIGN_RIGHT, TOTAL_BG);

            PdfPCell netL = new PdfPCell(new Phrase("NET SALARY", fNet));
            netL.setColspan(2);
            PdfPCell netR = new PdfPCell(new Phrase(money(p.getNetSalary()), fNet));
            netR.setColspan(2);
            netR.setHorizontalAlignment(Element.ALIGN_RIGHT);
            for (PdfPCell c : new PdfPCell[]{netL, netR}) {
                c.setBackgroundColor(NAVY);
                c.setBorderColor(NAVY);
                c.setPadding(8);
                t.addCell(c);
            }
            doc.add(t);

            PdfPTable words = new PdfPTable(1);
            words.setWidthPercentage(100);
            Phrase w = new Phrase();
            w.add(new Chunk("Rupees In Words: ", fWords));
            w.add(new Chunk(p.getNetSalaryInWords() != null ? p.getNetSalaryInWords() : "", fWordsBold));
            PdfPCell wc = new PdfPCell(w);
            wc.setPadding(8);
            wc.setBorderColor(GRID);
            words.addCell(wc);
            doc.add(words);

            Paragraph company = new Paragraph("For PRANEETH ARCADIA PROPERTIES", fCompany);
            company.setAlignment(Element.ALIGN_RIGHT);
            company.setSpacingBefore(28);
            doc.add(company);
            Paragraph sign = new Paragraph("Authorised Signatory", fBold);
            sign.setAlignment(Element.ALIGN_RIGHT);
            sign.setSpacingBefore(30);
            doc.add(sign);
            Paragraph note = new Paragraph("This is a computer generated pay slip.", fSmall);
            note.setAlignment(Element.ALIGN_CENTER);
            note.setSpacingBefore(24);
            doc.add(note);

            doc.close();
            return out.toByteArray();
        } catch (Exception e) {
            throw new RuntimeException("Could not create the pay slip PDF: " + e.getMessage(), e);
        }
    }

    /** File name like PaySlip_D_Raja_Reddy_Dec_2026.pdf */
    public String fileName(PaySlipDto p) {
        String name = p.getEmployeeName() == null ? "Employee" : p.getEmployeeName().trim().replaceAll("[^A-Za-z0-9]+", "_");
        String m = p.getPayMonth() == null ? "" : p.getPayMonth();
        try {
            String[] parts = m.split("-");
            m = MONTHS_SHORT[Integer.parseInt(parts[1])] + "_" + parts[0];
        } catch (Exception ignored) { /* keep as given */ }
        return "PaySlip_" + name + "_" + m + ".pdf";
    }

    public static String monthLabel(String payMonth) {
        try {
            String[] parts = payMonth.split("-");
            return MONTHS[Integer.parseInt(parts[1])] + " " + parts[0];
        } catch (Exception e) {
            return payMonth == null ? "" : payMonth;
        }
    }

    private void letterhead(Document doc) throws Exception {
        try (InputStream in = new ClassPathResource("static/arcadia-logo.png").getInputStream()) {
            Image logo = Image.getInstance(in.readAllBytes());
            logo.scaleToFit(160, 52);
            logo.setAlignment(Element.ALIGN_CENTER);
            doc.add(logo);
        } catch (Exception e) {
            log.warn("Pay slip PDF: logo not found, continuing without it ({})", e.getMessage());
        }
        Paragraph name = new Paragraph("PRANEETH ARCADIA PROPERTIES", fName);
        name.setAlignment(Element.ALIGN_CENTER);
        name.setSpacingBefore(4);
        doc.add(name);
        Paragraph addr = new Paragraph();
        addr.add(new Chunk("ADDRESS", fAddrBold));
        addr.add(new Chunk(": Sy No: 455P, 456, D.Pochampalli Village, Near ORR Service Road,\n"
                + "Dhundigal, Medchal - Malkajgiri Dist, Telangana - 500043", fAddr));
        addr.setAlignment(Element.ALIGN_CENTER);
        addr.setLeading(12);
        addr.setSpacingBefore(3);
        doc.add(addr);
        Paragraph gst = new Paragraph("GSTIN: 36ABGFP4764M1ZM", fAddrBold);
        gst.setAlignment(Element.ALIGN_CENTER);
        doc.add(gst);
        LineSeparator rule = new LineSeparator(1.2f, 100, TEXT_NAVY, Element.ALIGN_CENTER, -4);
        Paragraph line = new Paragraph(new Chunk(rule));
        line.setSpacingAfter(12);
        doc.add(line);
    }

    private void infoRow(PdfPTable t, String l1, String v1, String l2, String v2) {
        for (String[] lv : new String[][]{{l1, v1}, {l2, v2}}) {
            PdfPCell l = new PdfPCell(new Phrase(lv[0], fLabel));
            PdfPCell v = new PdfPCell(new Phrase(lv[1] == null ? "" : lv[1], fValue));
            for (PdfPCell c : new PdfPCell[]{l, v}) {
                c.setBorder(Rectangle.BOTTOM);
                c.setBorderColor(GRID);
                c.setPadding(6);
                t.addCell(c);
            }
        }
    }

    private void th(PdfPTable t, String text, int colspan, int align) {
        PdfPCell c = new PdfPCell(new Phrase(text, fTh));
        c.setColspan(colspan);
        c.setHorizontalAlignment(align);
        c.setBackgroundColor(NAVY);
        c.setBorderColor(NAVY);
        c.setPadding(6);
        t.addCell(c);
    }

    private void td(PdfPTable t, String text, Font f, int align, Color bg) {
        PdfPCell c = new PdfPCell(new Phrase(text, f));
        c.setHorizontalAlignment(align);
        c.setBorder(Rectangle.BOTTOM);
        c.setBorderColor(GRID);
        c.setPadding(6);
        if (bg != null) c.setBackgroundColor(bg);
        t.addCell(c);
    }

    private static BigDecimal orZero(BigDecimal v) { return v != null ? v : BigDecimal.ZERO; }

    private static String date(LocalDate d) {
        return d == null ? "" : d.format(DateTimeFormatter.ofPattern("dd-MM-yyyy"));
    }

    private static String days(BigDecimal d) {
        BigDecimal s = d.stripTrailingZeros();
        return s.scale() <= 0 ? s.toBigInteger().toString() : s.toPlainString();
    }

    /** Indian grouping with two decimals, e.g. 1,25,800.00 */
    public static String money(BigDecimal v) {
        BigDecimal x = orZero(v).setScale(2, RoundingMode.HALF_UP);
        boolean neg = x.signum() < 0;
        String plain = x.abs().toPlainString();
        String whole = plain.substring(0, plain.indexOf('.'));
        String frac = plain.substring(plain.indexOf('.'));
        StringBuilder sb = new StringBuilder();
        if (whole.length() > 3) {
            String head = whole.substring(0, whole.length() - 3);
            String tail = whole.substring(whole.length() - 3);
            StringBuilder h = new StringBuilder();
            for (int i = head.length(); i > 0; i -= 2) {
                h.insert(0, head.substring(Math.max(0, i - 2), i));
                if (i - 2 > 0) h.insert(0, ',');
            }
            sb.append(h).append(',').append(tail);
        } else {
            sb.append(whole);
        }
        return (neg ? "-" : "") + sb + frac;
    }
}

package com.arcadia.premium.service;

import com.arcadia.premium.model.ProjectUpdate;
import com.arcadia.premium.model.ProjectUpdatePhoto;
import com.arcadia.premium.model.ProjectUpdateSection;
import com.arcadia.premium.model.VillaConstructionStatus;
import com.arcadia.premium.repository.VillaConstructionStatusRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.lowagie.text.*;
import com.lowagie.text.pdf.*;
import com.lowagie.text.Image;
import com.lowagie.text.Rectangle;
import com.lowagie.text.Font;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.List;

/**
 * Builds the monthly customer progress update as an A4 PDF: cover with letter, progress at a glance
 * (stage-wise and cluster-wise, counted from Work Execution Updates), one part per section with site
 * photos, and a closing note.
 */
@Service
public class ProjectUpdatePdfService {

    private static final Logger log = LoggerFactory.getLogger(ProjectUpdatePdfService.class);

    private static final Color GOLD = new Color(0xB8, 0x89, 0x3B);
    private static final Color INK = new Color(0x22, 0x22, 0x22);
    private static final Color MUTED = new Color(0x6B, 0x72, 0x80);
    private static final Color TRACK = new Color(0xE5, 0xE7, 0xEB);
    private static final Color CARD = new Color(0xF8, 0xF7, 0xF4);
    private static final Color LINE = new Color(0xE2, 0xDD, 0xD3);
    private static final Color[] CLUSTER = {
            new Color(0x25, 0x63, 0xEB), new Color(0x16, 0xA3, 0x4A), new Color(0xD9, 0x77, 0x06),
            new Color(0x93, 0x33, 0xEA), new Color(0xDB, 0x27, 0x77), new Color(0x08, 0x91, 0xB2)};

    private final VillaConstructionStatusRepository statuses;
    private final ObjectMapper json = new ObjectMapper();

    public ProjectUpdatePdfService(VillaConstructionStatusRepository statuses) {
        this.statuses = statuses;
    }

    /** Brand colour of the project */
    static Color accent(String project) {
        String p = project == null ? "" : project.toLowerCase(Locale.ROOT);
        if (p.contains("arcadia")) return new Color(0x16, 0x3B, 0x2A);
        if (p.contains("redfern")) return new Color(0x5A, 0x17, 0x17);
        if (p.contains("aalaya") || p.contains("arvindham") || p.contains("aravindham")) return new Color(0x17, 0x25, 0x2F);
        return new Color(0x1E, 0x3A, 0x5F);
    }

    // ------------------------------------------------------------------ progress

    record Stage(String label, int done, int total) {
        int pct() { return total == 0 ? 0 : Math.round(done * 100f / total); }
    }

    record Cluster(String name, Color color, int villas, int done, int total, List<Stage> stages) {
        int pct() { return total == 0 ? 0 : Math.round(done * 100f / total); }
    }

    record Progress(int villas, List<Stage> stages, List<Cluster> clusters) {
        int done() { return stages.stream().mapToInt(Stage::done).sum(); }
        int total() { return stages.stream().mapToInt(Stage::total).sum(); }
        int pct() { return total() == 0 ? 0 : Math.round(done() * 100f / total()); }
    }

    /**
     * Counts completed stages per villa from Work Execution Updates, using the stages, villas and
     * clusters saved with the update (summaryJson): {"phases":[{key,label}],"villas":[..],"clusters":[{name,color,villas}]}
     */
    Progress progress(ProjectUpdate u) {
        JsonNode def;
        try {
            def = u.getSummaryJson() == null ? null : json.readTree(u.getSummaryJson());
        } catch (IOException e) {
            return null;
        }
        if (def == null || !def.has("phases") || !def.has("villas")) return null;
        Set<Integer> villas = new LinkedHashSet<>();
        def.get("villas").forEach(v -> villas.add(v.asInt()));
        if (villas.isEmpty()) return null;
        Map<String, Set<Integer>> donePerPhase = new HashMap<>();
        for (VillaConstructionStatus s : statuses.findByProjectName(u.getProjectName())) {
            if (s.isActivity1Done() && s.getVillaNumber() != null && villas.contains(s.getVillaNumber()))
                donePerPhase.computeIfAbsent(s.getPhase(), k -> new HashSet<>()).add(s.getVillaNumber());
        }
        List<String[]> phases = new ArrayList<>();
        def.get("phases").forEach(p -> phases.add(new String[]{p.path("key").asText(), p.path("label").asText()}));

        List<Stage> stages = new ArrayList<>();
        for (String[] p : phases)
            stages.add(new Stage(p[1], donePerPhase.getOrDefault(p[0], Set.of()).size(), villas.size()));

        List<Cluster> clusters = new ArrayList<>();
        int ci = 0;
        for (JsonNode c : def.path("clusters")) {
            Set<Integer> cv = new HashSet<>();
            c.path("villas").forEach(v -> { if (villas.contains(v.asInt())) cv.add(v.asInt()); });
            List<Stage> cs = new ArrayList<>();
            int done = 0;
            for (String[] p : phases) {
                Set<Integer> d = donePerPhase.getOrDefault(p[0], Set.of());
                int n = (int) cv.stream().filter(d::contains).count();
                done += n;
                cs.add(new Stage(p[1], n, cv.size()));
            }
            Color col = CLUSTER[ci % CLUSTER.length];
            try { if (c.hasNonNull("color")) col = Color.decode(c.get("color").asText()); } catch (NumberFormatException ignored) { }
            clusters.add(new Cluster(c.path("name").asText("Cluster " + (ci + 1)), col, cv.size(), done, cv.size() * phases.size(), cs));
            ci++;
        }
        return new Progress(villas.size(), stages, clusters);
    }

    // ------------------------------------------------------------------ document

    public byte[] build(ProjectUpdate u, List<ProjectUpdateSection> sections, List<ProjectUpdatePhoto> photos,
                        Map<Long, Path> files, Path logo) {
        Color accent = accent(u.getProjectName());
        String month = ProjectUpdateService.monthLabel(u.getUpdateMonth());
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Document doc = new Document(PageSize.A4, 40, 40, 40, 50);
            PdfWriter writer = PdfWriter.getInstance(doc, out);
            writer.setPageEvent(new Footer(u.getProjectName() + "  ·  Progress Update  ·  " + month, accent));
            doc.addTitle(u.getProjectName() + " - Progress Update - " + month);
            doc.addAuthor(u.getProjectName());
            doc.open();

            Map<Long, List<ProjectUpdatePhoto>> bySection = new LinkedHashMap<>();
            for (ProjectUpdatePhoto p : photos) bySection.computeIfAbsent(p.getSectionId(), k -> new ArrayList<>()).add(p);
            ProjectUpdatePhoto cover = photos.stream().filter(p -> p.getId().equals(u.getCoverPhotoId())).findFirst()
                    .orElse(photos.isEmpty() ? null : photos.get(0));

            Progress progress = progress(u);
            cover(doc, writer, u, month, accent, logo, cover == null ? null : files.get(cover.getId()), progress);

            if (progress != null) {
                doc.newPage();
                glance(doc, progress, accent, month);
            }

            Map<String, Cluster> clusterByName = new HashMap<>();
            if (progress != null) for (Cluster c : progress.clusters()) clusterByName.put(c.name().toLowerCase(Locale.ROOT), c);

            for (ProjectUpdateSection s : sections) {
                List<ProjectUpdatePhoto> ps = bySection.getOrDefault(s.getId(), List.of());
                boolean hasText = s.getDescription() != null && !s.getDescription().isBlank();
                if (ps.isEmpty() && !hasText) continue;
                doc.newPage();
                section(doc, s, ps, files, accent, clusterByName.get(s.getTitle().trim().toLowerCase(Locale.ROOT)));
            }

            closing(doc, writer, u, accent);
            doc.close();
            return out.toByteArray();
        } catch (Exception e) {
            log.error("Project update PDF failed for {}: {}", u.getId(), e.getMessage(), e);
            throw new IllegalStateException("Could not build the PDF: " + e.getMessage());
        }
    }

    private void cover(Document doc, PdfWriter writer, ProjectUpdate u, String month, Color accent, Path logo,
                       Path coverPhoto, Progress progress) throws Exception {
        // Header: logo on the left, newsletter details on the right
        PdfPTable head = new PdfPTable(new float[]{1.3f, 1f});
        head.setWidthPercentage(100);
        PdfPCell l = noBorder(new PdfPCell());
        if (logo != null) {
            Image img = Image.getInstance(logo.toString());
            img.scaleToFit(190, 62);
            l.addElement(img);
        } else {
            l.addElement(new Paragraph(u.getProjectName(), font(Font.TIMES_ROMAN, 20, Font.BOLD, accent)));
        }
        l.setVerticalAlignment(Element.ALIGN_MIDDLE);
        head.addCell(l);
        PdfPCell r = noBorder(new PdfPCell());
        r.setVerticalAlignment(Element.ALIGN_MIDDLE);
        Paragraph nl = new Paragraph();
        nl.setAlignment(Element.ALIGN_RIGHT);
        if (u.getNewsletterNo() != null)
            nl.add(new Chunk("Newsletter No. " + String.format("%02d", u.getNewsletterNo()) + "\n", font(Font.HELVETICA, 10, Font.BOLD, INK)));
        LocalDate date = u.getSentAt() != null ? u.getSentAt().toLocalDate()
                : u.getSendOn() != null ? u.getSendOn() : LocalDate.now(ZoneId.of("Asia/Kolkata"));
        nl.add(new Chunk("Date: " + date.format(DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.ENGLISH)), font(Font.HELVETICA, 10, Font.NORMAL, MUTED)));
        r.addElement(nl);
        head.addCell(r);
        doc.add(head);

        rule(doc, accent, 2f, 8, 14);

        Paragraph kicker = new Paragraph("CONSTRUCTION PROGRESS UPDATE", font(Font.HELVETICA, 10, Font.BOLD, GOLD));
        doc.add(kicker);
        Paragraph title = new Paragraph(month, font(Font.TIMES_ROMAN, 30, Font.BOLD, accent));
        title.setSpacingAfter(2);
        doc.add(title);
        Paragraph proj = new Paragraph(u.getProjectName(), font(Font.HELVETICA, 12, Font.NORMAL, MUTED));
        proj.setSpacingAfter(12);
        doc.add(proj);

        if (coverPhoto != null) {
            try {
                Image img = Image.getInstance(coverPhoto.toString());
                float w = doc.right() - doc.left();
                img.scaleToFit(w, 260);
                PdfPTable t = new PdfPTable(1);
                t.setWidthPercentage(100);
                PdfPCell c = noBorder(new PdfPCell(img, false));
                c.setHorizontalAlignment(Element.ALIGN_CENTER);
                c.setBackgroundColor(CARD);
                t.addCell(c);
                t.setSpacingAfter(14);
                doc.add(t);
            } catch (Exception e) {
                log.warn("Cover photo skipped: {}", e.getMessage());
            }
        }

        // Letter
        for (String para : (u.getIntroText() == null ? "" : u.getIntroText()).split("\\r?\\n\\s*\\r?\\n")) {
            if (para.isBlank()) continue;
            Paragraph p = new Paragraph(para.trim(), font(Font.HELVETICA, 10.5f, Font.NORMAL, INK));
            p.setLeading(15);
            p.setAlignment(Element.ALIGN_JUSTIFIED);
            p.setSpacingAfter(7);
            doc.add(p);
        }

        // Key figures strip
        if (progress != null) {
            PdfPTable k = new PdfPTable(3);
            k.setWidthPercentage(100);
            k.setSpacingBefore(10);
            Stage lastStarted = null;
            for (Stage s : progress.stages()) if (s.done() > 0) lastStarted = s;
            Stage first = progress.stages().isEmpty() ? null : progress.stages().get(0);
            kpi(k, progress.pct() + "%", "Overall structure progress", accent);
            kpi(k, String.valueOf(progress.villas()), "Villas under construction", accent);
            kpi(k, lastStarted == null ? (first == null ? "-" : first.label()) : lastStarted.label(),
                    "Most advanced stage", accent);
            doc.add(k);
        }
    }

    private void kpi(PdfPTable t, String big, String small, Color accent) {
        PdfPCell c = new PdfPCell();
        c.setBorderColor(LINE);
        c.setBackgroundColor(CARD);
        c.setPadding(10);
        Paragraph a = new Paragraph(big, font(Font.TIMES_ROMAN, big.length() > 10 ? 13 : 20, Font.BOLD, accent));
        a.setAlignment(Element.ALIGN_CENTER);
        c.addElement(a);
        Paragraph b = new Paragraph(small, font(Font.HELVETICA, 8.5f, Font.NORMAL, MUTED));
        b.setAlignment(Element.ALIGN_CENTER);
        c.addElement(b);
        t.addCell(c);
    }

    private void glance(Document doc, Progress pr, Color accent, String month) throws Exception {
        heading(doc, "Progress at a Glance", "Status as of " + month + ", from our site records", accent);

        // Overall bar
        PdfPTable ov = new PdfPTable(new float[]{4f, 1f});
        ov.setWidthPercentage(100);
        PdfPCell lab = noBorder(new PdfPCell(new Phrase("Overall structure progress  ·  " + pr.done() + " of " + pr.total()
                + " stage completions across " + pr.villas() + " villas", font(Font.HELVETICA, 9.5f, Font.NORMAL, MUTED))));
        lab.setPaddingBottom(4);
        ov.addCell(lab);
        PdfPCell pc = noBorder(new PdfPCell(new Phrase(pr.pct() + "%", font(Font.HELVETICA, 16, Font.BOLD, accent))));
        pc.setHorizontalAlignment(Element.ALIGN_RIGHT);
        ov.addCell(pc);
        PdfPCell bar = noBorder(new PdfPCell(bar(pr.pct(), accent, 9)));
        bar.setColspan(2);
        ov.addCell(bar);
        ov.setSpacingAfter(14);
        doc.add(ov);

        // Stage-wise table
        PdfPTable t = new PdfPTable(new float[]{0.65f, 3f, 1.4f, 3.1f, 0.8f});
        t.setWidthPercentage(100);
        t.setHeaderRows(1);
        for (String h : new String[]{"S.No", "Stage of work", "Villas done", "Progress", "%"}) {
            PdfPCell c = new PdfPCell(new Phrase(h, font(Font.HELVETICA, 9, Font.BOLD, Color.WHITE)));
            c.setBackgroundColor(accent);
            c.setBorderColor(accent);
            c.setPadding(6);
            c.setHorizontalAlignment(h.equals("Stage of work") || h.equals("Progress") ? Element.ALIGN_LEFT : Element.ALIGN_CENTER);
            t.addCell(c);
        }
        int i = 1;
        for (Stage s : pr.stages()) {
            Color bg = i % 2 == 0 ? CARD : Color.WHITE;
            t.addCell(cell(String.valueOf(i++), Element.ALIGN_CENTER, bg, Font.NORMAL));
            t.addCell(cell(s.label(), Element.ALIGN_LEFT, bg, Font.NORMAL));
            t.addCell(cell(s.done() + " / " + s.total(), Element.ALIGN_CENTER, bg, Font.NORMAL));
            PdfPCell b = new PdfPCell(bar(s.pct(), GOLD, 6));
            b.setBorderColor(LINE);
            b.setBackgroundColor(bg);
            b.setPadding(6);
            b.setVerticalAlignment(Element.ALIGN_MIDDLE);
            t.addCell(b);
            t.addCell(cell(s.pct() + "%", Element.ALIGN_CENTER, bg, Font.BOLD));
        }
        t.setSpacingAfter(16);
        doc.add(t);

        if (pr.clusters().isEmpty()) return;

        doc.newPage();
        heading(doc, "Cluster-wise Summary", "Progress of each cluster as of " + month, accent);
        int cols = pr.clusters().size() >= 4 && pr.clusters().size() % 3 != 0 ? 2 : Math.min(3, pr.clusters().size());
        PdfPTable grid = new PdfPTable(cols);
        grid.setWidthPercentage(100);
        grid.getDefaultCell().setBorder(Rectangle.NO_BORDER);
        for (Cluster c : pr.clusters()) {
            PdfPCell card = new PdfPCell();
            card.setBorderColor(LINE);
            card.setPadding(12);
            card.setPaddingBottom(14);
            PdfPTable top = new PdfPTable(new float[]{2f, 1f});
            top.setWidthPercentage(100);
            top.addCell(noBorder(new PdfPCell(new Phrase(c.name(), font(Font.HELVETICA, 13, Font.BOLD, c.color())))));
            PdfPCell p = noBorder(new PdfPCell(new Phrase(c.pct() + "%", font(Font.HELVETICA, 18, Font.BOLD, c.color()))));
            p.setHorizontalAlignment(Element.ALIGN_RIGHT);
            top.addCell(p);
            card.addElement(top);
            card.addElement(bar(c.pct(), c.color(), 8));
            Paragraph sub = new Paragraph(c.villas() + " villas  ·  " + c.done() + "/" + c.total() + " activities",
                    font(Font.HELVETICA, 9, Font.NORMAL, MUTED));
            sub.setSpacingBefore(5);
            sub.setSpacingAfter(8);
            card.addElement(sub);
            PdfPTable rows = new PdfPTable(new float[]{2.4f, 2f, 0.7f});
            rows.setWidthPercentage(100);
            for (Stage s : c.stages()) {
                PdfPCell n = noBorder(new PdfPCell(new Phrase(s.label(), font(Font.HELVETICA, 9, Font.NORMAL, INK))));
                n.setPaddingBottom(6);
                rows.addCell(n);
                PdfPCell b = noBorder(new PdfPCell(bar(s.pct(), c.color(), 5)));
                b.setVerticalAlignment(Element.ALIGN_MIDDLE);
                b.setPaddingTop(3);
                rows.addCell(b);
                PdfPCell v = noBorder(new PdfPCell(new Phrase(s.pct() + "%", font(Font.HELVETICA, 9, Font.NORMAL, MUTED))));
                v.setHorizontalAlignment(Element.ALIGN_RIGHT);
                rows.addCell(v);
            }
            card.addElement(rows);
            grid.addCell(card);
        }
        grid.completeRow();
        doc.add(grid);
    }

    private void section(Document doc, ProjectUpdateSection s, List<ProjectUpdatePhoto> ps, Map<Long, Path> files,
                         Color accent, Cluster cluster) throws Exception {
        // Title band
        PdfPTable band = new PdfPTable(1);
        band.setWidthPercentage(100);
        Phrase ph = new Phrase(s.getTitle(), font(Font.TIMES_ROMAN, 17, Font.BOLD, Color.WHITE));
        if (cluster != null) ph.add(new Chunk("      " + cluster.pct() + "% complete", font(Font.HELVETICA, 10, Font.BOLD, GOLD)));
        PdfPCell t = new PdfPCell(ph);
        t.setBackgroundColor(accent);
        t.setBorder(Rectangle.NO_BORDER);
        t.setPadding(10);
        t.setPaddingLeft(14);
        band.addCell(t);
        band.setSpacingAfter(10);
        doc.add(band);

        if (cluster != null) {
            Paragraph cp = new Paragraph(cluster.villas() + " villas  ·  " + cluster.done() + " of " + cluster.total()
                    + " stage completions", font(Font.HELVETICA, 9, Font.NORMAL, MUTED));
            cp.setSpacingAfter(4);
            doc.add(cp);
            PdfPTable b = new PdfPTable(1);
            b.setWidthPercentage(100);
            b.addCell(noBorder(new PdfPCell(bar(cluster.pct(), cluster.color(), 6))));
            b.setSpacingAfter(10);
            doc.add(b);
        }

        if (s.getDescription() != null && !s.getDescription().isBlank()) {
            for (String para : s.getDescription().split("\\r?\\n")) {
                if (para.isBlank()) continue;
                String line = para.trim();
                boolean bullet = line.startsWith("-") || line.startsWith("•") || line.startsWith("*");
                Paragraph p = new Paragraph((bullet ? "•  " + line.substring(1).trim() : line),
                        font(Font.HELVETICA, 10.5f, Font.NORMAL, INK));
                p.setLeading(15);
                p.setAlignment(Element.ALIGN_JUSTIFIED);
                if (bullet) p.setIndentationLeft(10);
                p.setSpacingAfter(5);
                doc.add(p);
            }
        }

        if (ps.isEmpty()) return;
        float pageW = doc.right() - doc.left();
        int cols = ps.size() == 1 ? 1 : 2;
        PdfPTable grid = new PdfPTable(cols);
        grid.setWidthPercentage(100);
        grid.getDefaultCell().setBorder(Rectangle.NO_BORDER);
        grid.setSpacingBefore(8);
        float cellW = pageW / cols - 8;
        float cellH = cols == 1 ? 380 : 175;
        for (ProjectUpdatePhoto p : ps) {
            PdfPCell c = noBorder(new PdfPCell());
            c.setPadding(4);
            c.setPaddingBottom(10);
            try {
                Image img = Image.getInstance(files.get(p.getId()).toString());
                img.scaleToFit(cellW, cellH);
                img.setAlignment(Element.ALIGN_CENTER);
                PdfPTable frame = new PdfPTable(1);
                frame.setWidthPercentage(100);
                PdfPCell f = new PdfPCell(img, false);
                f.setBorder(Rectangle.NO_BORDER);
                f.setBackgroundColor(CARD);
                f.setFixedHeight(cellH + 2);
                f.setHorizontalAlignment(Element.ALIGN_CENTER);
                f.setVerticalAlignment(Element.ALIGN_MIDDLE);
                frame.addCell(f);
                c.addElement(frame);
            } catch (Exception e) {
                log.warn("Photo {} skipped: {}", p.getId(), e.getMessage());
                continue;
            }
            if (p.getCaption() != null && !p.getCaption().isBlank()) {
                Paragraph cap = new Paragraph(p.getCaption(), font(Font.HELVETICA, 8.5f, Font.ITALIC, MUTED));
                cap.setSpacingBefore(3);
                cap.setAlignment(Element.ALIGN_CENTER);
                c.addElement(cap);
            }
            grid.addCell(c);
        }
        grid.completeRow();
        doc.add(grid);
    }

    private void closing(Document doc, PdfWriter writer, ProjectUpdate u, Color accent) throws Exception {
        if (writer.getVerticalPosition(true) < 220) doc.newPage();
        rule(doc, LINE, 0.8f, 18, 12);
        if (u.getClosingText() != null && !u.getClosingText().isBlank()) {
            for (String para : u.getClosingText().split("\\r?\\n\\s*\\r?\\n")) {
                if (para.isBlank()) continue;
                Paragraph p = new Paragraph(para.trim(), font(Font.HELVETICA, 10.5f, Font.NORMAL, INK));
                p.setLeading(15);
                p.setAlignment(Element.ALIGN_JUSTIFIED);
                p.setSpacingAfter(7);
                doc.add(p);
            }
        }
        Paragraph sign = new Paragraph();
        sign.setSpacingBefore(10);
        sign.add(new Chunk("Warm regards,\n", font(Font.HELVETICA, 10.5f, Font.NORMAL, INK)));
        sign.add(new Chunk(u.getProjectName() + " Team\n", font(Font.TIMES_ROMAN, 13, Font.BOLD, accent)));
        sign.add(new Chunk("Praneeth Arcadia Properties", font(Font.HELVETICA, 9.5f, Font.NORMAL, MUTED)));
        doc.add(sign);
        Paragraph note = new Paragraph("Progress figures are taken from our site records at the time of this update. "
                + "Photographs are of actual work on site.", font(Font.HELVETICA, 7.5f, Font.ITALIC, MUTED));
        note.setSpacingBefore(18);
        doc.add(note);
    }

    // ------------------------------------------------------------------ helpers

    private void heading(Document doc, String title, String sub, Color accent) throws DocumentException {
        Paragraph k = new Paragraph(sub.toUpperCase(Locale.ROOT), font(Font.HELVETICA, 8.5f, Font.BOLD, GOLD));
        doc.add(k);
        Paragraph h = new Paragraph(title, font(Font.TIMES_ROMAN, 22, Font.BOLD, accent));
        h.setSpacingAfter(4);
        doc.add(h);
        rule(doc, accent, 1.5f, 2, 12);
    }

    private void rule(Document doc, Color c, float w, float before, float after) throws DocumentException {
        PdfPTable t = new PdfPTable(1);
        t.setWidthPercentage(100);
        PdfPCell cell = new PdfPCell();
        cell.setBorder(Rectangle.BOTTOM);
        cell.setBorderColorBottom(c);
        cell.setBorderWidthBottom(w);
        cell.setFixedHeight(1);
        t.addCell(cell);
        t.setSpacingBefore(before);
        t.setSpacingAfter(after);
        doc.add(t);
    }

    /** A progress bar as a two-cell table */
    private PdfPTable bar(int pct, Color color, float h) {
        pct = Math.max(0, Math.min(100, pct));
        PdfPTable t;
        if (pct == 0 || pct == 100) {
            t = new PdfPTable(1);
            t.addCell(barCell(pct == 100 ? color : TRACK, h));
        } else {
            t = new PdfPTable(new float[]{pct, 100 - pct});
            t.addCell(barCell(color, h));
            t.addCell(barCell(TRACK, h));
        }
        t.setWidthPercentage(100);
        return t;
    }

    private PdfPCell barCell(Color c, float h) {
        PdfPCell cell = new PdfPCell();
        cell.setBorder(Rectangle.NO_BORDER);
        cell.setBackgroundColor(c);
        cell.setFixedHeight(h);
        return cell;
    }

    private PdfPCell cell(String text, int align, Color bg, int style) {
        PdfPCell c = new PdfPCell(new Phrase(text, font(Font.HELVETICA, 9, style, INK)));
        c.setHorizontalAlignment(align);
        c.setVerticalAlignment(Element.ALIGN_MIDDLE);
        c.setBorderColor(LINE);
        c.setBackgroundColor(bg);
        c.setPadding(6);
        return c;
    }

    private static PdfPCell noBorder(PdfPCell c) {
        c.setBorder(Rectangle.NO_BORDER);
        c.setPadding(0);
        return c;
    }

    private static Font font(int family, float size, int style, Color color) {
        return new Font(family, size, style, color);
    }

    /** Footer with the update name and page number on every page */
    private static class Footer extends PdfPageEventHelper {
        private final String text;
        private final Color accent;

        Footer(String text, Color accent) {
            this.text = text;
            this.accent = accent;
        }

        @Override
        public void onEndPage(PdfWriter writer, Document document) {
            PdfContentByte cb = writer.getDirectContent();
            float y = document.bottom() - 22;
            cb.setColorStroke(accent);
            cb.setLineWidth(0.6f);
            cb.moveTo(document.left(), y + 12);
            cb.lineTo(document.right(), y + 12);
            cb.stroke();
            Font f = new Font(Font.HELVETICA, 7.5f, Font.NORMAL, MUTED);
            ColumnText.showTextAligned(cb, Element.ALIGN_LEFT, new Phrase(text, f), document.left(), y, 0);
            ColumnText.showTextAligned(cb, Element.ALIGN_RIGHT, new Phrase("Page " + writer.getPageNumber(), f), document.right(), y, 0);
        }
    }
}

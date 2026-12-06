package com.arcadia.premium.service;

import com.arcadia.premium.model.*;
import com.arcadia.premium.repository.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Monthly project updates for customers: sections with site photos, a PDF built from them,
 * and emailing the PDF to the project's customer list (scheduled for the 1st of the month or sent now).
 */
@Service
public class ProjectUpdateService {

    private static final Logger log = LoggerFactory.getLogger(ProjectUpdateService.class);
    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final Pattern MONTH = Pattern.compile("\\d{4}-(0[1-9]|1[0-2])");
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final long MAX_PHOTO_BYTES = 8L * 1024 * 1024;
    private static final long MAX_THUMB_BYTES = 1024L * 1024;
    /** Gmail refuses mails over 25 MB; attachments grow by a third when encoded */
    public static final long MAX_PDF_BYTES = 17L * 1024 * 1024;

    private final ProjectUpdateRepository updates;
    private final ProjectUpdateSectionRepository sections;
    private final ProjectUpdatePhotoRepository photos;
    private final ProjectUpdateRecipientRepository recipients;
    private final VillaBlockingRepository blockings;
    private final ProjectUpdatePdfService pdfService;
    private final EmailService emailService;
    private final ObjectMapper json = new ObjectMapper();
    private final ExecutorService sender = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "project-update-mailer");
        t.setDaemon(true);
        return t;
    });

    @Value("${app.project-updates.storage-dir:./data/project-updates}")
    private String storageDir;

    public ProjectUpdateService(ProjectUpdateRepository updates, ProjectUpdateSectionRepository sections,
                                ProjectUpdatePhotoRepository photos, ProjectUpdateRecipientRepository recipients,
                                VillaBlockingRepository blockings, ProjectUpdatePdfService pdfService,
                                EmailService emailService) {
        this.updates = updates;
        this.sections = sections;
        this.photos = photos;
        this.recipients = recipients;
        this.blockings = blockings;
        this.pdfService = pdfService;
        this.emailService = emailService;
    }

    // ---------------------------------------------------------------- updates

    public List<Map<String, Object>> list(String projectName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ProjectUpdate u : updates.findByProjectNameOrderByUpdateMonthDesc(projectName)) {
            Map<String, Object> m = summaryOf(u);
            m.put("photoCount", photos.countByUpdateId(u.getId()));
            out.add(m);
        }
        return out;
    }

    public ProjectUpdate get(Long id) {
        return updates.findById(id).orElseThrow(() -> new IllegalArgumentException("Update not found"));
    }

    public Map<String, Object> details(Long id) {
        ProjectUpdate u = get(id);
        Map<String, Object> m = summaryOf(u);
        m.put("introText", u.getIntroText());
        m.put("closingText", u.getClosingText());
        m.put("coverPhotoId", u.getCoverPhotoId());
        m.put("summaryJson", u.getSummaryJson());
        m.put("summaryAt", u.getSummaryAt());
        m.put("failedEmails", u.getFailedEmails());
        List<ProjectUpdatePhoto> all = photos.findByUpdateIdOrderBySortOrderAscIdAsc(id);
        List<Map<String, Object>> secs = new ArrayList<>();
        for (ProjectUpdateSection s : sections.findByUpdateIdOrderBySortOrderAscIdAsc(id)) {
            Map<String, Object> sm = new LinkedHashMap<>();
            sm.put("id", s.getId());
            sm.put("title", s.getTitle());
            sm.put("description", s.getDescription());
            sm.put("sortOrder", s.getSortOrder());
            List<Map<String, Object>> ps = new ArrayList<>();
            for (ProjectUpdatePhoto p : all) {
                if (!p.getSectionId().equals(s.getId())) continue;
                Map<String, Object> pm = new LinkedHashMap<>();
                pm.put("id", p.getId());
                pm.put("caption", p.getCaption());
                pm.put("width", p.getWidth());
                pm.put("height", p.getHeight());
                pm.put("uploadedBy", p.getUploadedBy());
                pm.put("uploadedAt", p.getUploadedAt());
                ps.add(pm);
            }
            sm.put("photos", ps);
            secs.add(sm);
        }
        m.put("sections", secs);
        return m;
    }

    private Map<String, Object> summaryOf(ProjectUpdate u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.getId());
        m.put("projectName", u.getProjectName());
        m.put("updateMonth", u.getUpdateMonth());
        m.put("newsletterNo", u.getNewsletterNo());
        m.put("status", u.getStatus());
        m.put("sendOn", u.getSendOn());
        m.put("sentAt", u.getSentAt());
        m.put("sentCount", u.getSentCount());
        m.put("failedCount", u.getFailedCount());
        m.put("scheduledBy", u.getScheduledBy());
        m.put("createdBy", u.getCreatedBy());
        m.put("updatedAt", u.getUpdatedAt());
        return m;
    }

    @Transactional
    public ProjectUpdate create(String projectName, String month, List<String> defaultSections, String user) {
        if (projectName == null || projectName.isBlank()) throw new IllegalArgumentException("Choose a project");
        if (month == null || !MONTH.matcher(month).matches()) throw new IllegalArgumentException("Choose the month");
        if (updates.findByProjectNameAndUpdateMonth(projectName, month).isPresent())
            throw new IllegalArgumentException("An update for " + monthLabel(month) + " already exists for " + projectName);

        Optional<ProjectUpdate> prev = updates.findFirstByProjectNameOrderByUpdateMonthDesc(projectName);
        ProjectUpdate u = new ProjectUpdate();
        u.setProjectName(projectName);
        u.setUpdateMonth(month);
        u.setNewsletterNo(prev.map(p -> (p.getNewsletterNo() == null ? 0 : p.getNewsletterNo()) + 1).orElse(1));
        u.setIntroText(prev.map(ProjectUpdate::getIntroText).filter(s -> s != null && !s.isBlank())
                .orElse(defaultIntro(projectName)));
        u.setClosingText(prev.map(ProjectUpdate::getClosingText).filter(s -> s != null && !s.isBlank())
                .orElse(defaultClosing()));
        u.setSummaryJson(prev.map(ProjectUpdate::getSummaryJson).orElse(null));
        u.setSendOn(YearMonth.parse(month).plusMonths(1).atDay(1));
        u.setStatus("DRAFT");
        u.setCreatedBy(user);
        u = updates.save(u);

        // Same sections as last month (descriptions start empty), otherwise the suggested list
        List<String> titles = new ArrayList<>();
        if (prev.isPresent()) {
            for (ProjectUpdateSection s : sections.findByUpdateIdOrderBySortOrderAscIdAsc(prev.get().getId())) titles.add(s.getTitle());
        }
        if (titles.isEmpty() && defaultSections != null) titles.addAll(defaultSections);
        int i = 0;
        for (String t : titles) {
            if (t == null || t.isBlank()) continue;
            ProjectUpdateSection s = new ProjectUpdateSection();
            s.setUpdateId(u.getId());
            s.setTitle(t.trim());
            s.setSortOrder(i++);
            sections.save(s);
        }
        return u;
    }

    static String defaultIntro(String projectName) {
        return "Dear Customer,\n\nWe are delighted to share the latest construction progress of " + projectName
                + ". Through this update we keep you informed about the work completed during the month, "
                + "the milestones achieved and the activities planned for the coming weeks.\n\n"
                + "We look forward to continuing this journey together and sharing many more milestones with you.";
    }

    static String defaultClosing() {
        return "Thank you for your continued trust and support. Our team is committed to delivering your home "
                + "with quality and on schedule. You are welcome to visit the site, and for any queries please "
                + "contact our customer relations team.";
    }

    @Transactional
    public ProjectUpdate updateDetails(Long id, Map<String, Object> body) {
        ProjectUpdate u = get(id);
        if (body.containsKey("introText")) u.setIntroText(str(body.get("introText")));
        if (body.containsKey("closingText")) u.setClosingText(str(body.get("closingText")));
        if (body.containsKey("newsletterNo")) {
            Object n = body.get("newsletterNo");
            u.setNewsletterNo(n == null || n.toString().isBlank() ? null : Integer.valueOf(n.toString()));
        }
        if (body.containsKey("coverPhotoId")) {
            Object c = body.get("coverPhotoId");
            u.setCoverPhotoId(c == null || c.toString().isBlank() ? null : Long.valueOf(c.toString()));
        }
        if (body.containsKey("summaryJson")) {
            String s = str(body.get("summaryJson"));
            if (s != null) {
                try { json.readTree(s); } catch (IOException e) { throw new IllegalArgumentException("Progress summary is not valid"); }
            }
            u.setSummaryJson(s);
            u.setSummaryAt(LocalDateTime.now(IST));
        }
        if (body.containsKey("sendOn") && !"SENT".equals(u.getStatus())) {
            String d = str(body.get("sendOn"));
            u.setSendOn(d == null ? null : LocalDate.parse(d));
        }
        return updates.save(u);
    }

    @Transactional
    public void delete(Long id) throws IOException {
        ProjectUpdate u = get(id);
        if ("SENDING".equals(u.getStatus())) throw new IllegalArgumentException("This update is being sent right now");
        for (ProjectUpdatePhoto p : photos.findByUpdateIdOrderBySortOrderAscIdAsc(id)) deleteFiles(p);
        photos.deleteAll(photos.findByUpdateIdOrderBySortOrderAscIdAsc(id));
        sections.deleteAll(sections.findByUpdateIdOrderBySortOrderAscIdAsc(id));
        updates.delete(u);
        Path dir = folder(id);
        Files.deleteIfExists(dir.resolve("logo.png"));
        try (var s = Files.list(dir)) { if (s.findAny().isEmpty()) Files.deleteIfExists(dir); } catch (NoSuchFileException ignored) { }
    }

    // ---------------------------------------------------------------- sections

    @Transactional
    public ProjectUpdateSection addSection(Long updateId, String title) {
        get(updateId);
        if (title == null || title.isBlank()) throw new IllegalArgumentException("Enter a section name");
        int next = sections.findByUpdateIdOrderBySortOrderAscIdAsc(updateId).size();
        ProjectUpdateSection s = new ProjectUpdateSection();
        s.setUpdateId(updateId);
        s.setTitle(title.trim());
        s.setSortOrder(next);
        return sections.save(s);
    }

    @Transactional
    public ProjectUpdateSection updateSection(Long sectionId, Map<String, Object> body) {
        ProjectUpdateSection s = sections.findById(sectionId).orElseThrow(() -> new IllegalArgumentException("Section not found"));
        if (body.containsKey("title")) {
            String t = str(body.get("title"));
            if (t == null) throw new IllegalArgumentException("Enter a section name");
            s.setTitle(t);
        }
        if (body.containsKey("description")) s.setDescription(str(body.get("description")));
        return sections.save(s);
    }

    /** Moves a section up (-1) or down (+1) */
    @Transactional
    public void moveSection(Long sectionId, int dir) {
        ProjectUpdateSection s = sections.findById(sectionId).orElseThrow(() -> new IllegalArgumentException("Section not found"));
        List<ProjectUpdateSection> list = new ArrayList<>(sections.findByUpdateIdOrderBySortOrderAscIdAsc(s.getUpdateId()));
        int i = list.indexOf(s);
        for (int k = 0; k < list.size(); k++) if (list.get(k).getId().equals(sectionId)) i = k;
        int j = i + (dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= list.size()) return;
        Collections.swap(list, i, j);
        for (int k = 0; k < list.size(); k++) list.get(k).setSortOrder(k);
        sections.saveAll(list);
    }

    @Transactional
    public void deleteSection(Long sectionId) throws IOException {
        ProjectUpdateSection s = sections.findById(sectionId).orElseThrow(() -> new IllegalArgumentException("Section not found"));
        ProjectUpdate u = get(s.getUpdateId());
        for (ProjectUpdatePhoto p : photos.findBySectionIdOrderBySortOrderAscIdAsc(sectionId)) {
            if (p.getId().equals(u.getCoverPhotoId())) { u.setCoverPhotoId(null); updates.save(u); }
            deleteFiles(p);
            photos.delete(p);
        }
        sections.delete(s);
    }

    // ---------------------------------------------------------------- photos

    private Path root() throws IOException {
        Path p = Paths.get(storageDir).toAbsolutePath().normalize();
        Files.createDirectories(p);
        return p;
    }

    private Path folder(Long updateId) throws IOException {
        return root().resolve("update-" + updateId);
    }

    public Path photoPath(ProjectUpdatePhoto p, boolean thumb) throws IOException {
        Path f = folder(p.getUpdateId()).resolve(thumb ? p.getThumbName() : p.getFileName()).normalize();
        if (!f.startsWith(root())) throw new IOException("Bad file path");
        return f;
    }

    public ProjectUpdatePhoto getPhoto(Long id) {
        return photos.findById(id).orElseThrow(() -> new IllegalArgumentException("Photo not found"));
    }

    @Transactional
    public ProjectUpdatePhoto addPhoto(Long sectionId, MultipartFile file, MultipartFile thumb, String caption,
                                       Integer width, Integer height, String user) throws IOException {
        ProjectUpdateSection s = sections.findById(sectionId).orElseThrow(() -> new IllegalArgumentException("Section not found"));
        checkJpeg(file, MAX_PHOTO_BYTES, "Photo");
        checkJpeg(thumb, MAX_THUMB_BYTES, "Thumbnail");
        String key = UUID.randomUUID().toString().replace("-", "");
        ProjectUpdatePhoto p = new ProjectUpdatePhoto();
        p.setUpdateId(s.getUpdateId());
        p.setSectionId(sectionId);
        p.setFileName(key + ".jpg");
        p.setThumbName(key + "_t.jpg");
        p.setCaption(caption == null || caption.isBlank() ? null : caption.trim());
        p.setWidth(width);
        p.setHeight(height);
        p.setSortOrder(photos.findBySectionIdOrderBySortOrderAscIdAsc(sectionId).size());
        p.setUploadedBy(user);
        p.setUploadedAt(LocalDateTime.now(IST));
        Path full = photoPath(p, false);
        Path small = photoPath(p, true);
        Files.createDirectories(full.getParent());
        try (InputStream in = file.getInputStream()) { Files.copy(in, full, StandardCopyOption.REPLACE_EXISTING); }
        try (InputStream in = thumb.getInputStream()) { Files.copy(in, small, StandardCopyOption.REPLACE_EXISTING); }
        try {
            p = photos.save(p);
        } catch (RuntimeException e) {
            Files.deleteIfExists(full);
            Files.deleteIfExists(small);
            throw e;
        }
        ProjectUpdate u = get(s.getUpdateId());
        if (u.getCoverPhotoId() == null) { u.setCoverPhotoId(p.getId()); updates.save(u); }
        return p;
    }

    private void checkJpeg(MultipartFile f, long max, String what) throws IOException {
        if (f == null || f.isEmpty()) throw new IllegalArgumentException(what + " is missing");
        if (f.getSize() > max) throw new IllegalArgumentException(what + " is too large");
        byte[] head = new byte[3];
        try (InputStream in = f.getInputStream()) {
            if (in.read(head) < 3 || (head[0] & 0xFF) != 0xFF || (head[1] & 0xFF) != 0xD8 || (head[2] & 0xFF) != 0xFF)
                throw new IllegalArgumentException(what + " must be a JPEG image");
        }
    }

    @Transactional
    public ProjectUpdatePhoto updatePhoto(Long id, Map<String, Object> body) {
        ProjectUpdatePhoto p = getPhoto(id);
        if (body.containsKey("caption")) p.setCaption(str(body.get("caption")));
        if (body.containsKey("sectionId") && body.get("sectionId") != null) {
            Long sid = Long.valueOf(body.get("sectionId").toString());
            ProjectUpdateSection s = sections.findById(sid).orElseThrow(() -> new IllegalArgumentException("Section not found"));
            if (!s.getUpdateId().equals(p.getUpdateId())) throw new IllegalArgumentException("Section belongs to another update");
            p.setSectionId(sid);
        }
        return photos.save(p);
    }

    @Transactional
    public void deletePhoto(Long id) throws IOException {
        ProjectUpdatePhoto p = getPhoto(id);
        ProjectUpdate u = get(p.getUpdateId());
        if (p.getId().equals(u.getCoverPhotoId())) { u.setCoverPhotoId(null); updates.save(u); }
        deleteFiles(p);
        photos.delete(p);
    }

    private void deleteFiles(ProjectUpdatePhoto p) throws IOException {
        Files.deleteIfExists(photoPath(p, false));
        Files.deleteIfExists(photoPath(p, true));
    }

    // ---------------------------------------------------------------- PDF

    public byte[] pdf(Long id) throws IOException {
        ProjectUpdate u = get(id);
        List<ProjectUpdateSection> secs = sections.findByUpdateIdOrderBySortOrderAscIdAsc(id);
        List<ProjectUpdatePhoto> all = photos.findByUpdateIdOrderBySortOrderAscIdAsc(id);
        Map<Long, Path> files = new HashMap<>();
        for (ProjectUpdatePhoto p : all) files.put(p.getId(), photoPath(p, false));
        Path logo = folder(id).resolve("logo.png");
        return pdfService.build(u, secs, all, files, Files.exists(logo) ? logo : null);
    }

    public void saveLogo(Long id, MultipartFile file) throws IOException {
        get(id);
        if (file == null || file.isEmpty() || file.getSize() > 2L * 1024 * 1024) throw new IllegalArgumentException("Logo missing or too large");
        byte[] head = new byte[4];
        try (InputStream in = file.getInputStream()) {
            if (in.read(head) < 4 || (head[0] & 0xFF) != 0x89 || head[1] != 'P' || head[2] != 'N' || head[3] != 'G')
                throw new IllegalArgumentException("Logo must be a PNG image");
        }
        Path f = folder(id).resolve("logo.png");
        Files.createDirectories(f.getParent());
        try (InputStream in = file.getInputStream()) { Files.copy(in, f, StandardCopyOption.REPLACE_EXISTING); }
    }

    public String fileName(ProjectUpdate u) {
        String p = u.getProjectName().replaceAll("[^A-Za-z0-9]+", "_").replaceAll("^_|_$", "");
        return p + "_Progress_Update_" + monthLabel(u.getUpdateMonth()).replace(' ', '_') + ".pdf";
    }

    public static String monthLabel(String ym) {
        try {
            YearMonth m = YearMonth.parse(ym);
            return m.getMonth().getDisplayName(java.time.format.TextStyle.FULL, Locale.ENGLISH) + " " + m.getYear();
        } catch (Exception e) {
            return ym;
        }
    }

    // ---------------------------------------------------------------- sending

    public void sendTest(Long id, String email) throws IOException {
        if (email == null || !EMAIL.matcher(email.trim()).matches()) throw new IllegalArgumentException("Enter a valid email address");
        ProjectUpdate u = get(id);
        byte[] pdf = checkedPdf(id);
        emailService.sendEmailWithAttachment(email.trim(), "[TEST] " + subject(u), body(u, null), pdf, fileName(u));
    }

    private byte[] checkedPdf(Long id) throws IOException {
        byte[] pdf = pdf(id);
        if (pdf.length > MAX_PDF_BYTES)
            throw new IllegalArgumentException(String.format(
                    "The PDF is %.1f MB, too large to email (limit 17 MB). Remove some photos and try again.", pdf.length / 1048576.0));
        return pdf;
    }

    @Transactional
    public ProjectUpdate schedule(Long id, String sendOn, String user) {
        ProjectUpdate u = get(id);
        if ("SENT".equals(u.getStatus()) || "SENDING".equals(u.getStatus()))
            throw new IllegalArgumentException("This update has already been sent");
        if (sendOn != null && !sendOn.isBlank()) u.setSendOn(LocalDate.parse(sendOn));
        if (u.getSendOn() == null) u.setSendOn(YearMonth.parse(u.getUpdateMonth()).plusMonths(1).atDay(1));
        if (recipients.findByProjectNameAndActiveTrueOrderByIdAsc(u.getProjectName()).isEmpty())
            throw new IllegalArgumentException("Add customer emails in the Customer Mailing List first");
        u.setStatus("SCHEDULED");
        u.setScheduledBy(user);
        return updates.save(u);
    }

    @Transactional
    public ProjectUpdate unschedule(Long id) {
        ProjectUpdate u = get(id);
        if (!"SCHEDULED".equals(u.getStatus())) throw new IllegalArgumentException("This update is not scheduled");
        u.setStatus("DRAFT");
        u.setScheduledBy(null);
        return updates.save(u);
    }

    /** Starts sending now in the background; returns the number of customers it goes to */
    public synchronized int sendNow(Long id, String user) throws IOException {
        ProjectUpdate u = get(id);
        if ("SENDING".equals(u.getStatus())) throw new IllegalArgumentException("This update is already being sent");
        List<ProjectUpdateRecipient> list = recipients.findByProjectNameAndActiveTrueOrderByIdAsc(u.getProjectName());
        if (list.isEmpty()) throw new IllegalArgumentException("Add customer emails in the Customer Mailing List first");
        byte[] pdf = checkedPdf(id);
        u.setStatus("SENDING");
        if (u.getScheduledBy() == null) u.setScheduledBy(user);
        updates.save(u);
        sender.submit(() -> deliver(u.getId(), pdf, list));
        return list.size();
    }

    private void deliver(Long id, byte[] pdf, List<ProjectUpdateRecipient> list) {
        ProjectUpdate u = get(id);
        int ok = 0;
        List<String> failed = new ArrayList<>();
        String subject = subject(u);
        String file = fileName(u);
        for (ProjectUpdateRecipient r : list) {
            try {
                emailService.sendEmailWithAttachment(r.getEmail(), subject, body(u, r.getCustomerName()), pdf, file);
                ok++;
                Thread.sleep(1500); // stay well under Gmail's sending rate
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception e) {
                failed.add(r.getEmail());
                log.warn("Project update {} not sent to {}: {}", id, r.getEmail(), e.getMessage());
            }
        }
        u = get(id);
        u.setStatus(ok == 0 && !failed.isEmpty() ? "FAILED" : "SENT");
        u.setSentAt(LocalDateTime.now(IST));
        u.setSentCount(ok);
        u.setFailedCount(failed.size());
        u.setFailedEmails(failed.isEmpty() ? null : String.join(", ", failed));
        updates.save(u);
        log.info("Project update {} ({} {}) sent to {} customers, {} failed", id, u.getProjectName(), u.getUpdateMonth(), ok, failed.size());
    }

    private String subject(ProjectUpdate u) {
        return u.getProjectName() + " - Construction Progress Update - " + monthLabel(u.getUpdateMonth());
    }

    private String body(ProjectUpdate u, String customerName) {
        String name = customerName == null || customerName.isBlank() ? "Customer" : customerName.trim();
        return "Dear " + name + ",\n\n"
                + "Greetings from " + u.getProjectName() + "!\n\n"
                + "Please find attached the construction progress update for " + monthLabel(u.getUpdateMonth())
                + ", with the work completed this month, cluster-wise progress and site photographs.\n\n"
                + "Thank you for your continued trust and support.\n\n"
                + "Warm regards,\n" + u.getProjectName() + " Team\n"
                + "Praneeth Arcadia Properties";
    }

    /** Every day at 9 AM: sends the updates scheduled for today or earlier (normally the 1st of the month) */
    @Scheduled(cron = "0 0 9 * * *", zone = "Asia/Kolkata")
    public void sendScheduled() {
        for (ProjectUpdate u : updates.findByStatusAndSendOnLessThanEqual("SCHEDULED", LocalDate.now(IST))) {
            try {
                int n = sendNow(u.getId(), u.getScheduledBy());
                log.info("Scheduled project update {} started for {} customers", u.getId(), n);
            } catch (Exception e) {
                log.error("Scheduled project update {} could not be sent: {}", u.getId(), e.getMessage());
                ProjectUpdate f = get(u.getId());
                f.setStatus("FAILED");
                f.setFailedEmails(e.getMessage());
                updates.save(f);
            }
        }
    }

    // ---------------------------------------------------------------- recipients

    public List<ProjectUpdateRecipient> recipients(String projectName) {
        return recipients.findByProjectNameOrderByIdAsc(projectName);
    }

    @Transactional
    public ProjectUpdateRecipient saveRecipient(Long id, Map<String, Object> body) {
        ProjectUpdateRecipient r = id == null ? new ProjectUpdateRecipient()
                : recipients.findById(id).orElseThrow(() -> new IllegalArgumentException("Customer not found"));
        if (id == null) {
            String project = str(body.get("projectName"));
            if (project == null) throw new IllegalArgumentException("Choose a project");
            r.setProjectName(project);
        }
        if (body.containsKey("email")) {
            String e = str(body.get("email"));
            if (e == null || !EMAIL.matcher(e).matches()) throw new IllegalArgumentException("Enter a valid email address");
            Optional<ProjectUpdateRecipient> dup = recipients.findByProjectNameAndEmailIgnoreCase(r.getProjectName(), e);
            if (dup.isPresent() && !dup.get().getId().equals(r.getId()))
                throw new IllegalArgumentException(e + " is already in the list");
            r.setEmail(e.toLowerCase(Locale.ROOT));
        }
        if (r.getEmail() == null) throw new IllegalArgumentException("Enter a valid email address");
        if (body.containsKey("customerName")) r.setCustomerName(str(body.get("customerName")));
        if (body.containsKey("villaNumber")) r.setVillaNumber(str(body.get("villaNumber")));
        if (body.containsKey("active")) r.setActive(!Boolean.FALSE.equals(body.get("active")));
        return recipients.save(r);
    }

    @Transactional
    public void deleteRecipient(Long id) {
        recipients.deleteById(id);
    }

    /**
     * Adds customers from pasted lines "Name, Villa, Email" (any order; the email is found by its @),
     * and returns how many were added and skipped.
     */
    @Transactional
    public Map<String, Object> importLines(String projectName, String text) {
        int added = 0, skipped = 0;
        List<String> bad = new ArrayList<>();
        for (String line : (text == null ? "" : text).split("\\r?\\n")) {
            if (line.isBlank()) continue;
            String[] parts = line.split("[,\\t;]");
            String email = null, villa = null;
            List<String> rest = new ArrayList<>();
            for (String p : parts) {
                String t = p.trim();
                if (t.isEmpty()) continue;
                if (email == null && t.contains("@")) email = t;
                else if (villa == null && t.matches("(?i)(villa\\s*)?(no\\.?\\s*)?[A-Z]?-?\\d{1,4}[A-Z]?")) villa = t.replaceAll("(?i)villa\\s*|no\\.?\\s*", "");
                else rest.add(t);
            }
            if (email == null || !EMAIL.matcher(email).matches()) { bad.add(line.trim()); continue; }
            if (recipients.findByProjectNameAndEmailIgnoreCase(projectName, email).isPresent()) { skipped++; continue; }
            ProjectUpdateRecipient r = new ProjectUpdateRecipient();
            r.setProjectName(projectName);
            r.setEmail(email.toLowerCase(Locale.ROOT));
            r.setVillaNumber(villa);
            r.setCustomerName(rest.isEmpty() ? null : String.join(" ", rest));
            r.setActive(true);
            recipients.save(r);
            added++;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("added", added);
        m.put("skipped", skipped);
        m.put("invalid", bad);
        return m;
    }

    /** Adds the customers with an email from the project's villa bookings */
    @Transactional
    public Map<String, Object> importBookings(String projectName) {
        int added = 0, skipped = 0;
        for (VillaBlocking b : blockings.findByProjectName(projectName)) {
            String e = b.getCustomerEmail();
            if (e == null || !EMAIL.matcher(e.trim()).matches()) continue;
            if (recipients.findByProjectNameAndEmailIgnoreCase(projectName, e.trim()).isPresent()) { skipped++; continue; }
            ProjectUpdateRecipient r = new ProjectUpdateRecipient();
            r.setProjectName(projectName);
            r.setEmail(e.trim().toLowerCase(Locale.ROOT));
            r.setCustomerName(b.getCustomerName());
            r.setVillaNumber(b.getVillaNumber() == null ? null : String.valueOf(b.getVillaNumber()));
            r.setActive(true);
            recipients.save(r);
            added++;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("added", added);
        m.put("skipped", skipped);
        return m;
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    JsonNode parse(String s) {
        try { return s == null ? null : json.readTree(s); } catch (IOException e) { return null; }
    }
}

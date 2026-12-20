package com.arcadia.premium.service;

import com.arcadia.premium.model.PlotProject;
import com.arcadia.premium.model.PlotProjectFile;
import com.arcadia.premium.repository.PlotProjectFileRepository;
import com.arcadia.premium.repository.PlotProjectRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/**
 * Plotting projects visited by the sales team: details, files on disk and the links that open those files.
 * Photos and documents are kept exactly as uploaded; videos are converted by {@link PlotVideoConverter}.
 */
@Service
public class PlotProjectService {

    public static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final Set<String> CATEGORIES = Set.of("PHOTO", "VIDEO", "BROCHURE", "LAYOUT", "PRICE_LIST", "APPROVAL", "OTHER");
    private static final Set<String> REVIEW = Set.of("TO_REVIEW", "SHORTLISTED", "ON_HOLD", "REJECTED");
    private static final long MB = 1024L * 1024;
    private static final long MAX_VIDEO = 1024 * MB, MAX_FILE = 100 * MB, MAX_THUMB = 2 * MB;

    /** The type sent to browsers comes from this list, never from the upload, so a file can't pose as a web page */
    private static final Map<String, String> TYPES = Map.ofEntries(
            Map.entry("jpg", "image/jpeg"), Map.entry("jpeg", "image/jpeg"), Map.entry("png", "image/png"),
            Map.entry("webp", "image/webp"), Map.entry("gif", "image/gif"),
            Map.entry("mp4", "video/mp4"), Map.entry("m4v", "video/mp4"), Map.entry("mov", "video/quicktime"),
            Map.entry("3gp", "video/3gpp"), Map.entry("webm", "video/webm"), Map.entry("mkv", "video/x-matroska"), Map.entry("avi", "video/x-msvideo"),
            Map.entry("pdf", "application/pdf"),
            Map.entry("doc", "application/msword"),
            Map.entry("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            Map.entry("xls", "application/vnd.ms-excel"),
            Map.entry("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            Map.entry("ppt", "application/vnd.ms-powerpoint"),
            Map.entry("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"));

    private final PlotProjectRepository projects;
    private final PlotProjectFileRepository files;
    /** New on every start: links to files stop working after a restart and the page simply loads new ones */
    private final byte[] linkKey = new byte[32];

    @Value("${app.plot-projects.storage-dir:./data/plot-projects}")
    private String storageDir;
    @Value("${app.plot-projects.min-free-disk-mb:1500}")
    private long minFreeMb;

    public PlotProjectService(PlotProjectRepository projects, PlotProjectFileRepository files) {
        this.projects = projects;
        this.files = files;
        new SecureRandom().nextBytes(linkKey);
    }

    // ---------- details ----------

    public PlotProject get(Long id) {
        return projects.findById(id).orElseThrow(() -> new NoSuchElementException("Project not found"));
    }

    /** Saves the visit details. The review and who created it are never taken from the request. */
    public PlotProject save(Long id, PlotProject in, String user) {
        PlotProject p = id == null ? new PlotProject() : get(id);
        p.name = text(in.name, 150, "Project name");
        if (p.name == null) throw new IllegalArgumentException("Enter the project name");
        p.developer = text(in.developer, 150, "Developer");
        p.stage = text(in.stage, 30, "Stage");
        p.visitDate = in.visitDate;
        p.location = text(in.location, 250, "Location");
        p.distanceKm = positive(in.distanceKm, "Distance");
        if ((in.latitude == null) != (in.longitude == null)
                || (in.latitude != null && (Math.abs(in.latitude) > 90 || Math.abs(in.longitude) > 180))) {
            throw new IllegalArgumentException("The GPS location is not valid");
        }
        p.latitude = in.latitude;
        p.longitude = in.longitude;
        p.mapLink = text(in.mapLink, 1000, "Map link");
        if (p.mapLink != null && !p.mapLink.matches("(?i)https?://\\S+")) {
            throw new IllegalArgumentException("The map link must start with https://");
        }
        p.connectivity = text(in.connectivity, 2000, "Connectivity");
        p.totalAcres = positive(in.totalAcres, "Total acres");
        p.totalPlots = positive(in.totalPlots, "Total plots");
        p.plotsAvailable = positive(in.plotsAvailable, "Plots available");
        if (p.totalPlots != null && p.plotsAvailable != null && p.plotsAvailable > p.totalPlots) {
            throw new IllegalArgumentException("Plots available can't be more than total plots");
        }
        p.minPlotSize = positive(in.minPlotSize, "Smallest plot");
        p.maxPlotSize = positive(in.maxPlotSize, "Largest plot");
        if (p.minPlotSize != null && p.maxPlotSize != null && p.minPlotSize.compareTo(p.maxPlotSize) > 0) {
            throw new IllegalArgumentException("The smallest plot can't be bigger than the largest plot");
        }
        p.pricePerSqYd = positive(in.pricePerSqYd, "Price per sq yd");
        p.otherCharges = text(in.otherCharges, 1000, "Other charges");
        p.offers = text(in.offers, 1000, "Offers");
        p.approval = text(in.approval, 40, "Approval");
        p.approvalNo = text(in.approvalNo, 100, "Approval number");
        p.reraNo = text(in.reraNo, 100, "RERA number");
        p.amenities = text(in.amenities, 1000, "Amenities");
        p.roadWidth = text(in.roadWidth, 100, "Road width");
        p.developmentStatus = text(in.developmentStatus, 2000, "Development on site");
        p.contactName = text(in.contactName, 100, "Contact name");
        p.contactPhone = text(in.contactPhone, 30, "Contact phone");
        if (in.rating != null && (in.rating < 1 || in.rating > 5)) throw new IllegalArgumentException("Rating must be 1 to 5");
        p.rating = in.rating;
        p.strengths = text(in.strengths, 2000, "Strengths");
        p.weaknesses = text(in.weaknesses, 2000, "Weaknesses");
        p.remarks = text(in.remarks, 4000, "Remarks");
        LocalDateTime now = LocalDateTime.now(IST);
        if (id == null) { p.createdBy = user; p.createdAt = now; }
        p.updatedBy = user;
        p.updatedAt = now;
        return projects.save(p);
    }

    public PlotProject review(Long id, String status, String note, String user) {
        if (status == null || !REVIEW.contains(status)) throw new IllegalArgumentException("Choose a review status");
        PlotProject p = get(id);
        p.reviewStatus = status;
        p.reviewNote = text(note, 2000, "Review note");
        p.reviewedBy = user;
        p.reviewedAt = LocalDateTime.now(IST);
        return projects.save(p);
    }

    /** Marks our own project; the one marked before becomes an ordinary project again */
    @Transactional
    public PlotProject setOurs(Long id) {
        PlotProject p = get(id);
        for (PlotProject other : projects.findByOurProjectTrue()) {
            if (!other.id.equals(id)) other.ourProject = false;
        }
        p.ourProject = true;
        return projects.save(p);
    }

    /** Saves a click on the first start: our project is already in the list under its own name */
    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void markOursOnce() {
        if (!projects.findByOurProjectTrue().isEmpty()) return;
        projects.findByNameIgnoreCase("Aalaya Aravindam").stream().min(Comparator.comparing((PlotProject p) -> p.id))
                .ifPresent(p -> p.ourProject = true);
    }

    public void delete(Long id) throws IOException {
        PlotProject p = get(id);
        for (PlotProjectFile f : files.findByProjectIdOrderByIdAsc(id)) deleteFile(f);
        projects.delete(p);
    }

    private static String text(String s, int max, String what) {
        if (s == null || s.isBlank()) return null;
        String t = s.trim();
        if (t.length() > max) throw new IllegalArgumentException(what + " is too long (up to " + max + " letters)");
        return t;
    }

    private static <N extends Number> N positive(N n, String what) {
        if (n != null && (n.doubleValue() < 0 || n.doubleValue() > 999_999_999)) throw new IllegalArgumentException(what + " is not valid");
        if (n instanceof BigDecimal b && b.scale() > 2) throw new IllegalArgumentException(what + " can have 2 decimals at most");
        return n;
    }

    // ---------- files ----------

    public PlotProjectFile getFile(Long id) {
        return files.findById(id).orElseThrow(() -> new NoSuchElementException("File not found"));
    }

    public static String extension(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    public Path path(PlotProjectFile f, String name) throws IOException {
        Path root = Paths.get(storageDir).toAbsolutePath().normalize();
        Files.createDirectories(root);
        Path p = root.resolve("project-" + f.projectId).resolve(name).normalize();
        if (!p.startsWith(root)) throw new IllegalStateException("Invalid storage path");
        return p;
    }

    /** Stores an upload. Returns the existing file when the same one was already added in that group. */
    public PlotProjectFile addFile(Long projectId, String category, String caption, MultipartFile file, MultipartFile thumb,
                                   String user, String email) throws IOException {
        get(projectId);
        if (category == null || !CATEGORIES.contains(category)) throw new IllegalArgumentException("Unknown file group");
        if (file == null || file.isEmpty()) throw new IllegalArgumentException("The file is empty");
        String name = file.getOriginalFilename() == null ? "file" : file.getOriginalFilename().replaceAll("[\\\\/\\p{Cntrl}]", "_");
        String ext = extension(name);
        String type = TYPES.get(ext);
        if (ext.equals("heic") || ext.equals("heif")) {
            throw new IllegalArgumentException("This is an iPhone HEIC photo. Upload it from the iPhone itself, or save it as JPG first.");
        }
        if (type == null) throw new IllegalArgumentException("This file type can't be added. Use photos, videos, PDF, Word, Excel or PowerPoint.");
        if (name.length() > 255) name = name.substring(name.length() - 255);
        boolean video = type.startsWith("video/");
        if (category.equals("VIDEO") != video) {
            throw new IllegalArgumentException(video ? "Add videos under Site videos" : "Only videos can be added under Site videos");
        }
        if (category.equals("PHOTO") && !type.startsWith("image/")) throw new IllegalArgumentException("Only photos can be added under Site photos");
        long max = video ? MAX_VIDEO : MAX_FILE;
        if (file.getSize() > max) throw new IllegalArgumentException("The file is too large (over " + (max / MB) + " MB)");

        var existing = files.findFirstByProjectIdAndCategoryAndOriginalNameAndUploadedBytes(projectId, category, name, file.getSize());
        if (existing.isPresent()) return existing.get();

        PlotProjectFile f = new PlotProjectFile();
        f.projectId = projectId;
        f.category = category;
        f.kind = video ? "VIDEO" : type.startsWith("image/") ? "IMAGE" : "DOCUMENT";
        f.originalName = name;
        f.contentType = type;
        f.caption = text(caption, 300, "Caption");
        f.uploadedBytes = f.sizeBytes = file.getSize();
        f.status = video ? "PROCESSING" : "READY";
        f.uploadedBy = user;
        f.uploadedByEmail = email;
        f.uploadedAt = LocalDateTime.now(IST);
        String base = UUID.randomUUID().toString();
        f.fileName = base + (video ? "-src." : ".") + ext;
        Path main = path(f, f.fileName);
        long freeMb = Files.getFileStore(main.getParent().getParent()).getUsableSpace() / MB;
        if (freeMb - file.getSize() * (video ? 2 : 1) / MB < minFreeMb) {
            throw new IllegalStateException("The server is low on disk space, so files can't be added right now.");
        }
        Files.createDirectories(main.getParent());
        Path small = null;
        try {
            try (InputStream in = file.getInputStream()) { Files.copy(in, main); }
            if (f.kind.equals("IMAGE") && isJpeg(thumb)) {
                f.thumbName = base + "-t.jpg";
                small = path(f, f.thumbName);
                try (InputStream in = thumb.getInputStream()) { Files.copy(in, small); }
            }
            return files.save(f);
        } catch (IOException | RuntimeException e) {
            Files.deleteIfExists(main);
            if (small != null) Files.deleteIfExists(small);
            throw e;
        }
    }

    private static boolean isJpeg(MultipartFile t) throws IOException {
        if (t == null || t.isEmpty() || t.getSize() > MAX_THUMB) return false;
        try (InputStream in = t.getInputStream()) {
            byte[] h = in.readNBytes(3);
            return h.length == 3 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8 && (h[2] & 0xFF) == 0xFF;
        }
    }

    public PlotProjectFile setCaption(Long fileId, String caption) {
        PlotProjectFile f = getFile(fileId);
        f.caption = text(caption, 300, "Caption");
        return files.save(f);
    }

    public void deleteFile(PlotProjectFile f) throws IOException {
        files.delete(f);
        Files.deleteIfExists(path(f, f.fileName));
        if (f.thumbName != null) Files.deleteIfExists(path(f, f.thumbName));
    }

    // ---------- links ----------

    /**
     * Link to a file that works for 6 to 12 hours without the login header, because photo and video tags can't send
     * one. Only signed-in users with access to the page are given these links.
     */
    public String link(PlotProjectFile f, String size) {
        long block = 6 * 3600L;
        long until = (System.currentTimeMillis() / 1000 / block + 2) * block; // same link for hours, so browsers can cache
        return "/api/plot-projects/media/" + f.id + "/" + size + "?e=" + until + "&s=" + sign(f.id, size, until);
    }

    public boolean validLink(Long id, String size, long until, String signature) {
        return until > System.currentTimeMillis() / 1000
                && MessageDigest.isEqual(sign(id, size, until).getBytes(StandardCharsets.UTF_8), signature.getBytes(StandardCharsets.UTF_8));
    }

    private String sign(Long id, String size, long until) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(linkKey, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((id + "|" + size + "|" + until).getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}

package com.arcadia.premium.controller;

import com.arcadia.premium.model.PlotProject;
import com.arcadia.premium.model.PlotProjectFile;
import com.arcadia.premium.repository.PlotProjectFileRepository;
import com.arcadia.premium.repository.PlotProjectRepository;
import com.arcadia.premium.repository.UserRepository;
import com.arcadia.premium.service.PlotProjectService;
import com.arcadia.premium.service.PlotVideoConverter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;

/** Plotting projects near Zaheerabad visited by the sales team: details, photos, videos, brochures and the review. */
@RestController
@RequestMapping("/api/plot-projects")
public class PlotProjectController {

    private static final Logger log = LoggerFactory.getLogger(PlotProjectController.class);
    private static final String VIEW = "hasRole('ADMIN') or @pageAccess.hasAnyAccess(authentication, 'PLOT_PROJECTS')";
    private static final String EDIT = "hasRole('ADMIN') or @pageAccess.hasAccess(authentication, 'PLOT_PROJECTS')";
    private static final String ADMIN = "hasRole('ADMIN')";

    private final PlotProjectRepository projects;
    private final PlotProjectFileRepository files;
    private final UserRepository users;
    private final PlotProjectService service;
    private final PlotVideoConverter videos;

    public PlotProjectController(PlotProjectRepository projects, PlotProjectFileRepository files, UserRepository users,
                                 PlotProjectService service, PlotVideoConverter videos) {
        this.projects = projects;
        this.files = files;
        this.users = users;
        this.service = service;
        this.videos = videos;
    }

    @GetMapping
    @PreAuthorize(VIEW)
    public List<Map<String, Object>> list() {
        Map<Long, List<PlotProjectFile>> byProject = files.findAll().stream().collect(Collectors.groupingBy(f -> f.projectId));
        return projects.findAll().stream()
                .sorted(Comparator.comparing((PlotProject p) -> p.id).reversed())
                .map(p -> {
                    List<PlotProjectFile> fs = byProject.getOrDefault(p.id, List.of());
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("project", p);
                    m.put("fileCounts", fs.stream().collect(Collectors.groupingBy(f -> f.category, Collectors.counting())));
                    m.put("cover", fs.stream().filter(f -> f.thumbName != null)
                            .min(Comparator.comparing((PlotProjectFile f) -> !f.category.equals("PHOTO")).thenComparing(f -> f.id))
                            .map(f -> service.link(f, "thumb")).orElse(null));
                    return m;
                }).toList();
    }

    @GetMapping("/{id}")
    @PreAuthorize(VIEW)
    public Map<String, Object> one(@PathVariable Long id) {
        return Map.of("project", service.get(id),
                "files", files.findByProjectIdOrderByIdAsc(id).stream().map(this::view).toList());
    }

    @PostMapping
    @PreAuthorize(EDIT)
    public PlotProject create(@RequestBody PlotProject body, Authentication auth) {
        return service.save(null, body, nameOf(auth));
    }

    @PutMapping("/{id}")
    @PreAuthorize(EDIT)
    public PlotProject update(@PathVariable Long id, @RequestBody PlotProject body, Authentication auth) {
        return service.save(id, body, nameOf(auth));
    }

    @PutMapping("/{id}/review")
    @PreAuthorize(ADMIN)
    public PlotProject review(@PathVariable Long id, @RequestBody Map<String, String> body, Authentication auth) {
        return service.review(id, body.get("status"), body.get("note"), nameOf(auth));
    }

    @PutMapping("/{id}/ours")
    @PreAuthorize(ADMIN)
    public PlotProject setOurs(@PathVariable Long id) {
        return service.setOurs(id);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize(ADMIN)
    public ResponseEntity<?> delete(@PathVariable Long id) throws IOException {
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping(value = "/{id}/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(EDIT)
    public Map<String, Object> upload(@PathVariable Long id, @RequestParam String category,
                                      @RequestParam(required = false) String caption,
                                      @RequestParam MultipartFile file, @RequestParam(required = false) MultipartFile thumb,
                                      Authentication auth) throws IOException {
        PlotProjectFile f = service.addFile(id, category, caption, file, thumb, nameOf(auth), auth.getName());
        if ("PROCESSING".equals(f.status)) videos.submit(f.id);
        return view(f);
    }

    @PutMapping("/files/{fileId}")
    @PreAuthorize(EDIT)
    public Map<String, Object> caption(@PathVariable Long fileId, @RequestBody Map<String, String> body) {
        return view(service.setCaption(fileId, body.get("caption")));
    }

    /** The person who uploaded a file, or an Admin, can delete it */
    @DeleteMapping("/files/{fileId}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> deleteFile(@PathVariable Long fileId, Authentication auth) throws IOException {
        PlotProjectFile f = service.getFile(fileId);
        boolean admin = auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        if (!admin && !auth.getName().equalsIgnoreCase(f.uploadedByEmail)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only the person who uploaded this file, or an Admin, can delete it"));
        }
        service.deleteFile(f);
        return ResponseEntity.noContent().build();
    }

    /** Opens a file from a signed link (thumb, full or download). Range requests, needed for video, are handled by Spring. */
    @GetMapping("/media/{fileId}/{size}")
    public ResponseEntity<?> media(@PathVariable Long fileId, @PathVariable String size,
                                   @RequestParam("e") long until, @RequestParam("s") String signature) throws IOException {
        if (!service.validLink(fileId, size, until, signature)) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        PlotProjectFile f = files.findById(fileId).orElse(null);
        if (f == null) return ResponseEntity.notFound().build();
        boolean thumb = size.equals("thumb") && f.thumbName != null;
        Path p = service.path(f, thumb ? f.thumbName : f.fileName);
        if (!Files.exists(p)) return ResponseEntity.notFound().build();
        String type = thumb ? "image/jpeg" : f.contentType;
        boolean inline = !size.equals("download")
                && (type.startsWith("image/") || type.startsWith("video/") || type.equals("application/pdf"));
        String name = f.originalName;
        if (type.equals("video/mp4")) name = name.replaceAll("\\.[^.]*$", "") + ".mp4";
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(type))
                .cacheControl(CacheControl.maxAge(Duration.ofHours(6)).cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, (inline ? ContentDisposition.inline() : ContentDisposition.attachment())
                        .filename(name, StandardCharsets.UTF_8).build().toString())
                .body(new FileSystemResource(p));
    }

    private Map<String, Object> view(PlotProjectFile f) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", f.id);
        m.put("category", f.category);
        m.put("kind", f.kind);
        m.put("name", f.originalName);
        m.put("contentType", f.contentType);
        m.put("sizeBytes", f.sizeBytes);
        m.put("caption", f.caption);
        m.put("status", f.status);
        m.put("statusNote", f.statusNote);
        m.put("uploadedBy", f.uploadedBy);
        m.put("uploadedByEmail", f.uploadedByEmail);
        m.put("uploadedAt", f.uploadedAt);
        m.put("thumb", f.thumbName != null || f.kind.equals("IMAGE") ? service.link(f, "thumb") : null);
        m.put("url", service.link(f, "full"));
        m.put("downloadUrl", service.link(f, "download"));
        return m;
    }

    private String nameOf(Authentication auth) {
        return users.findByEmail(auth.getName())
                .map(u -> ((u.getFirstName() == null ? "" : u.getFirstName()) + " " + (u.getLastName() == null ? "" : u.getLastName())).trim())
                .filter(n -> !n.isEmpty()).orElse(auth.getName());
    }

    @ExceptionHandler({IllegalArgumentException.class, IllegalStateException.class})
    public ResponseEntity<?> bad(RuntimeException e) {
        return ResponseEntity.badRequest().body(Map.of("error", String.valueOf(e.getMessage())));
    }

    @ExceptionHandler(NoSuchElementException.class)
    public ResponseEntity<?> missing(NoSuchElementException e) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", String.valueOf(e.getMessage())));
    }

    @ExceptionHandler(IOException.class)
    public ResponseEntity<?> disk(IOException e) {
        log.warn("Plot project file problem: {}", e.getMessage());
        return ResponseEntity.internalServerError().body(Map.of("error", "The file could not be saved or opened. Please try again."));
    }
}

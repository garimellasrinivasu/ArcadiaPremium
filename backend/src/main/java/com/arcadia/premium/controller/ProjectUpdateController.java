package com.arcadia.premium.controller;

import com.arcadia.premium.model.ProjectUpdate;
import com.arcadia.premium.model.ProjectUpdatePhoto;
import com.arcadia.premium.service.ProjectUpdateService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.time.Duration;
import java.util.*;

/** Monthly construction progress updates for customers (Activities → Project Updates to Customers) */
@RestController
@RequestMapping("/api/project-updates")
public class ProjectUpdateController {

    private static final String VIEW = "hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAnyAccess(authentication, 'PROJECT_UPDATES')";
    private static final String EDIT = "hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PROJECT_UPDATES')";
    /** Sending to customers and their email list are for admins and partners only */
    private static final String SEND = "hasAnyRole('ADMIN','PARTNER')";

    private final ProjectUpdateService service;

    public ProjectUpdateController(ProjectUpdateService service) {
        this.service = service;
    }

    private static String user(Principal p) {
        return p == null ? null : p.getName();
    }

    private static ResponseEntity<Map<String, String>> bad(String msg) {
        return ResponseEntity.badRequest().body(Map.of("message", msg == null ? "Request failed" : msg));
    }

    @GetMapping
    @PreAuthorize(VIEW)
    public List<Map<String, Object>> list(@RequestParam String project) {
        return service.list(project);
    }

    @GetMapping("/{id}")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> get(@PathVariable Long id) {
        try { return ResponseEntity.ok(service.details(id)); } catch (IllegalArgumentException e) { return bad(e.getMessage()); }
    }

    @PostMapping
    @PreAuthorize(EDIT)
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Principal principal) {
        try {
            List<String> secs = body.get("sections") instanceof List<?> l ? (List<String>) l : List.of();
            ProjectUpdate u = service.create((String) body.get("projectName"), (String) body.get("updateMonth"), secs, user(principal));
            return ResponseEntity.ok(service.details(u.getId()));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        }
    }

    @PutMapping("/{id}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> update(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        try {
            service.updateDetails(id, body);
            return ResponseEntity.ok(service.details(id));
        } catch (IllegalArgumentException | java.time.DateTimeException e) {
            return bad(e.getMessage());
        }
    }

    @PutMapping(value = "/{id}/logo", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(EDIT)
    public ResponseEntity<?> logo(@PathVariable Long id, @RequestParam("file") MultipartFile file) {
        try {
            service.saveLogo(id, file);
            return ResponseEntity.ok(Map.of("message", "Saved"));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not save the logo"));
        }
    }

    @DeleteMapping("/{id}")
    @PreAuthorize(SEND)
    public ResponseEntity<?> delete(@PathVariable Long id) {
        try {
            service.delete(id);
            return ResponseEntity.ok(Map.of("message", "Deleted"));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not delete: " + e.getMessage()));
        }
    }

    // ---------------- sections

    @PostMapping("/{id}/sections")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> addSection(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        try {
            service.addSection(id, (String) body.get("title"));
            return ResponseEntity.ok(service.details(id));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        }
    }

    @PutMapping("/sections/{sid}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> updateSection(@PathVariable Long sid, @RequestBody Map<String, Object> body) {
        try {
            if (body.get("move") != null) {
                service.moveSection(sid, Integer.parseInt(body.get("move").toString()));
                return ResponseEntity.ok(Map.of("message", "Moved"));
            }
            return ResponseEntity.ok(service.updateSection(sid, body));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        }
    }

    @DeleteMapping("/sections/{sid}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> deleteSection(@PathVariable Long sid) {
        try {
            service.deleteSection(sid);
            return ResponseEntity.ok(Map.of("message", "Deleted"));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not delete: " + e.getMessage()));
        }
    }

    // ---------------- photos

    @PostMapping(value = "/sections/{sid}/photos", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(EDIT)
    public ResponseEntity<?> addPhoto(@PathVariable Long sid,
                                      @RequestParam("file") MultipartFile file,
                                      @RequestParam("thumb") MultipartFile thumb,
                                      @RequestParam(value = "caption", required = false) String caption,
                                      @RequestParam(value = "width", required = false) Integer width,
                                      @RequestParam(value = "height", required = false) Integer height,
                                      Principal principal) {
        try {
            ProjectUpdatePhoto p = service.addPhoto(sid, file, thumb, caption, width, height, user(principal));
            return ResponseEntity.ok(Map.of("id", p.getId()));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not save the photo: " + e.getMessage()));
        }
    }

    @PutMapping("/photos/{pid}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> updatePhoto(@PathVariable Long pid, @RequestBody Map<String, Object> body) {
        try {
            service.updatePhoto(pid, body);
            return ResponseEntity.ok(Map.of("message", "Saved"));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        }
    }

    @DeleteMapping("/photos/{pid}")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> deletePhoto(@PathVariable Long pid) {
        try {
            service.deletePhoto(pid);
            return ResponseEntity.ok(Map.of("message", "Deleted"));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not delete: " + e.getMessage()));
        }
    }

    @GetMapping("/photos/{pid}/{size}")
    @PreAuthorize(VIEW)
    public ResponseEntity<FileSystemResource> photo(@PathVariable Long pid, @PathVariable String size) throws Exception {
        ProjectUpdatePhoto p = service.getPhoto(pid);
        Path f = service.photoPath(p, !"full".equals(size));
        if (!Files.exists(f)) return ResponseEntity.notFound().build();
        return ResponseEntity.ok()
                .contentType(MediaType.IMAGE_JPEG)
                .cacheControl(CacheControl.maxAge(Duration.ofDays(30)).cachePrivate())
                .body(new FileSystemResource(f));
    }

    // ---------------- PDF and sending

    @GetMapping("/{id}/pdf")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> pdf(@PathVariable Long id) {
        try {
            ProjectUpdate u = service.get(id);
            byte[] pdf = service.pdf(id);
            return ResponseEntity.ok()
                    .contentType(MediaType.APPLICATION_PDF)
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(service.fileName(u)).build().toString())
                    .body(pdf);
        } catch (IllegalArgumentException | IllegalStateException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not build the PDF: " + e.getMessage()));
        }
    }

    @PostMapping("/{id}/send-test")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> sendTest(@PathVariable Long id, @RequestBody Map<String, String> body) {
        try {
            service.sendTest(id, body.get("email"));
            return ResponseEntity.ok(Map.of("message", "Test email sent to " + body.get("email").trim()));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Email could not be sent: " + e.getMessage()));
        }
    }

    @PostMapping("/{id}/schedule")
    @PreAuthorize(SEND)
    public ResponseEntity<?> schedule(@PathVariable Long id, @RequestBody(required = false) Map<String, String> body, Principal principal) {
        try {
            service.schedule(id, body == null ? null : body.get("sendOn"), user(principal));
            return ResponseEntity.ok(service.details(id));
        } catch (IllegalArgumentException | java.time.DateTimeException e) {
            return bad(e.getMessage());
        }
    }

    @PostMapping("/{id}/unschedule")
    @PreAuthorize(SEND)
    public ResponseEntity<?> unschedule(@PathVariable Long id) {
        try {
            service.unschedule(id);
            return ResponseEntity.ok(service.details(id));
        } catch (IllegalArgumentException e) {
            return bad(e.getMessage());
        }
    }

    @PostMapping("/{id}/send-now")
    @PreAuthorize(SEND)
    public ResponseEntity<?> sendNow(@PathVariable Long id, Principal principal) {
        try {
            int n = service.sendNow(id, user(principal));
            return ResponseEntity.ok(Map.of("message", "Sending to " + n + " customers. This takes about " + Math.max(1, n * 2 / 60) + " minute(s).", "count", n));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return bad(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("message", "Could not send: " + e.getMessage()));
        }
    }

    // ---------------- customer mailing list

    @GetMapping("/recipients")
    @PreAuthorize(SEND)
    public Object recipients(@RequestParam String project) {
        return service.recipients(project);
    }

    @PostMapping("/recipients")
    @PreAuthorize(SEND)
    public ResponseEntity<?> addRecipient(@RequestBody Map<String, Object> body) {
        try { return ResponseEntity.ok(service.saveRecipient(null, body)); } catch (IllegalArgumentException e) { return bad(e.getMessage()); }
    }

    @PutMapping("/recipients/{rid}")
    @PreAuthorize(SEND)
    public ResponseEntity<?> updateRecipient(@PathVariable Long rid, @RequestBody Map<String, Object> body) {
        try { return ResponseEntity.ok(service.saveRecipient(rid, body)); } catch (IllegalArgumentException e) { return bad(e.getMessage()); }
    }

    @DeleteMapping("/recipients/{rid}")
    @PreAuthorize(SEND)
    public ResponseEntity<?> deleteRecipient(@PathVariable Long rid) {
        service.deleteRecipient(rid);
        return ResponseEntity.ok(Map.of("message", "Removed"));
    }

    @PostMapping("/recipients/import")
    @PreAuthorize(SEND)
    public ResponseEntity<?> importLines(@RequestBody Map<String, String> body) {
        if (body.get("projectName") == null) return bad("Choose a project");
        return ResponseEntity.ok(service.importLines(body.get("projectName"), body.get("text")));
    }

    @PostMapping("/recipients/import-bookings")
    @PreAuthorize(SEND)
    public ResponseEntity<?> importBookings(@RequestBody Map<String, String> body) {
        if (body.get("projectName") == null) return bad("Choose a project");
        return ResponseEntity.ok(service.importBookings(body.get("projectName")));
    }
}

package com.arcadia.premium.controller;

import com.arcadia.premium.service.FinanceApprovalService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.function.Supplier;

/** Finance Payments Vs Approvals page (see {@link FinanceApprovalService}). */
@RestController
@RequestMapping("/api/finance-approvals")
public class FinanceApprovalController {

    private static final String VIEW = "hasRole('ADMIN') or @pageAccess.hasAnyAccess(authentication, 'FINANCE_APPROVALS') or @financeApprovalService.isMember(authentication)";
    private static final String EDIT = "hasRole('ADMIN') or @pageAccess.hasAccess(authentication, 'FINANCE_APPROVALS') or @financeApprovalService.isMember(authentication)";

    private final FinanceApprovalService service;

    public FinanceApprovalController(FinanceApprovalService service) {
        this.service = service;
    }

    private static ResponseEntity<?> run(Supplier<Object> s) {
        try {
            return ResponseEntity.ok(s.get());
        } catch (NoSuchElementException e) {
            return ResponseEntity.status(404).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/me")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> me(Authentication auth) { return run(() -> service.me(auth)); }

    @GetMapping
    @PreAuthorize(VIEW)
    public ResponseEntity<?> list(Authentication auth) { return run(() -> service.list(auth)); }

    @GetMapping("/{id}")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> get(@PathVariable Long id, Authentication auth) { return run(() -> service.get(id, auth)); }

    @PostMapping
    @PreAuthorize(EDIT)
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> {
            Map<String, Object> created = service.create(body, auth);
            // Sent after create() has committed, so a WhatsApp problem can never undo the request.
            List<Map<String, String>> wa;
            try {
                wa = service.whatsAppNewRequest((Long) created.get("id"));
            } catch (RuntimeException e) {
                wa = List.of(Map.of("name", "All partners", "status", "FAILED", "error", String.valueOf(e.getMessage())));
            }
            Map<String, Object> res = new LinkedHashMap<>(created);
            res.put("whatsApp", wa);
            return res;
        });
    }

    @PostMapping("/{id}/withdraw")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> withdraw(@PathVariable Long id, Authentication auth) { return run(() -> service.withdraw(id, auth)); }

    /** Partner's decision: {"decision": "APPROVED" | "REJECTED" | "QUERY", "remarks": "..."} */
    @PostMapping("/{id}/decision")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> decide(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> service.decide(id, String.valueOf(body.get("decision")).toUpperCase(),
                body.get("remarks") == null ? null : String.valueOf(body.get("remarks")), auth));
    }

    @PostMapping("/approve-many")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> approveMany(@RequestBody Map<String, Object> body, Authentication auth) {
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) for (Object o : l) if (o instanceof Number n) ids.add(n.longValue());
        if (ids.isEmpty()) return ResponseEntity.badRequest().body(Map.of("error", "Select requests to approve"));
        return run(() -> service.approveMany(ids, auth));
    }

    @PostMapping("/{id}/comment")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> comment(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> service.comment(id, body.get("text") == null ? null : String.valueOf(body.get("text")), auth));
    }

    /** Accounts: {"paidOn": "2026-11-29", "amount": 100000, "mode": "...", "reference": "...", "bankAccount": "..."} */
    @PostMapping("/{id}/payments")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> pay(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> service.pay(id, body, auth));
    }

    @DeleteMapping("/{id}/payments/{paymentId}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<?> deletePayment(@PathVariable Long id, @PathVariable Long paymentId, Authentication auth) {
        return run(() -> service.deletePayment(id, paymentId, auth));
    }

    @PostMapping(value = "/{id}/attachment", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(EDIT)
    public ResponseEntity<?> attach(@PathVariable Long id, @RequestParam("file") MultipartFile file, Authentication auth) {
        return run(() -> {
            try { return service.attach(id, file, auth); }
            catch (java.io.IOException e) { throw new IllegalStateException("Could not save the file"); }
        });
    }

    @GetMapping("/{id}/attachment")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> attachment(@PathVariable Long id, Authentication auth) {
        try {
            FinanceApprovalService.Attachment a = service.attachment(id, auth);
            MediaType type;
            try { type = MediaType.parseMediaType(a.type()); } catch (Exception e) { type = MediaType.APPLICATION_OCTET_STREAM; }
            return ResponseEntity.ok()
                    .contentType(type)
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(a.name(), StandardCharsets.UTF_8).build().toString())
                    .header("X-Content-Type-Options", "nosniff")
                    .body(new FileSystemResource(a.path()));
        } catch (NoSuchElementException e) {
            return ResponseEntity.status(404).body(Map.of("error", e.getMessage()));
        } catch (java.io.IOException e) {
            return ResponseEntity.status(500).body(Map.of("error", "Could not read the file"));
        }
    }

    /** Admin: delete a request for good (approvals, payments, history and attachment go with it) */
    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<?> delete(@PathVariable Long id, Authentication auth) {
        return run(() -> service.deleteRequests(List.of(id), auth));
    }

    @PostMapping("/delete-many")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<?> deleteMany(@RequestBody Map<String, Object> body, Authentication auth) {
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) for (Object o : l) if (o instanceof Number n) ids.add(n.longValue());
        if (ids.isEmpty()) return ResponseEntity.badRequest().body(Map.of("error", "Select requests to delete"));
        return run(() -> service.deleteRequests(ids, auth));
    }

    /** Admin: who are the partners (approvers) and the accounts team */
    // ---- Type list (🏷 Types tab and "+ Add new type" while raising)

    private static final String TYPES = "hasRole('ADMIN') or @pageAccess.hasAccess(authentication, 'FINANCE_APPROVAL_TYPES')";

    @GetMapping("/types")
    @PreAuthorize(TYPES)
    public ResponseEntity<?> types() { return run(service::typeList); }

    @PostMapping("/types")
    @PreAuthorize(TYPES)
    public ResponseEntity<?> addType(@RequestBody Map<String, Object> body, Authentication auth) { return run(() -> service.addType(body, auth)); }

    @PutMapping("/types/order")
    @PreAuthorize(TYPES)
    public ResponseEntity<?> reorderTypes(@RequestBody Map<String, List<Object>> body) {
        return run(() -> service.reorderTypes(body.getOrDefault("ids", List.of())));
    }

    @PutMapping("/types/{id}")
    @PreAuthorize(TYPES)
    public ResponseEntity<?> updateType(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> service.updateType(id, body, auth));
    }

    @DeleteMapping("/types/{id}")
    @PreAuthorize(TYPES)
    public ResponseEntity<?> deleteType(@PathVariable Long id, Authentication auth) { return run(() -> service.deleteType(id, auth)); }

    @PutMapping("/members")
    @PreAuthorize("hasRole('ADMIN')")
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> saveMembers(@RequestBody Map<String, Object> body) {
        if (!(body.get("members") instanceof List<?> l)) return ResponseEntity.badRequest().body(Map.of("error", "No members given"));
        List<Map<String, Object>> list = new ArrayList<>();
        for (Object o : l) if (o instanceof Map<?, ?> m) list.add((Map<String, Object>) m);
        return run(() -> service.saveMembers(list));
    }
}

package com.arcadia.premium.controller;

import com.arcadia.premium.service.FinanceApprovalService;
import com.arcadia.premium.service.FinanceFlowService;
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
import java.util.Map;
import java.util.NoSuchElementException;

/** Arcadia Financials: money received (Finance InFlow) and vendor invoices (see {@link FinanceFlowService}). */
@RestController
@RequestMapping("/api/finance-approvals")
public class FinanceFlowController {

    /** Partners, accounts and admins: the ones who see every request */
    private static final String ALL = "@financeApprovalService.seesAll(authentication)";
    private static final String VIEW = "hasRole('ADMIN') or @pageAccess.hasAnyAccess(authentication, 'FINANCE_APPROVALS') or @financeApprovalService.isMember(authentication)";
    private static final String EDIT = "hasRole('ADMIN') or @pageAccess.hasAccess(authentication, 'FINANCE_APPROVALS') or @financeApprovalService.isMember(authentication)";

    private final FinanceFlowService flow;
    private final FinanceApprovalService approvals;

    public FinanceFlowController(FinanceFlowService flow, FinanceApprovalService approvals) {
        this.flow = flow;
        this.approvals = approvals;
    }

    interface Call { Object get() throws Exception; }

    private static ResponseEntity<?> run(Call s) {
        try {
            return ResponseEntity.ok(s.get());
        } catch (NoSuchElementException e) {
            return ResponseEntity.status(404).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (java.io.IOException e) {
            return ResponseEntity.status(500).body(Map.of("error", "Could not save or read the file"));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static String reason(Map<String, Object> body) {
        return body == null || body.get("reason") == null ? null : String.valueOf(body.get("reason"));
    }

    private static ResponseEntity<?> file(Call c) {
        try {
            FinanceApprovalService.Attachment a = (FinanceApprovalService.Attachment) c.get();
            MediaType type;
            try { type = MediaType.parseMediaType(a.type()); } catch (Exception e) { type = MediaType.APPLICATION_OCTET_STREAM; }
            return ResponseEntity.ok().contentType(type)
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(a.name(), StandardCharsets.UTF_8).build().toString())
                    .header("X-Content-Type-Options", "nosniff")
                    .body(new FileSystemResource(a.path()));
        } catch (NoSuchElementException e) {
            return ResponseEntity.status(404).body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(500).body(Map.of("error", "Could not read the file"));
        }
    }

    // ---------------------------------------------------------------- receipts

    @GetMapping("/receipts")
    @PreAuthorize(ALL)
    public ResponseEntity<?> receipts() { return run(flow::receiptList); }

    @PostMapping("/receipts")
    @PreAuthorize(ALL)
    public ResponseEntity<?> addReceipt(@RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveReceipt(null, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    @PutMapping("/receipts/{id}")
    @PreAuthorize(ALL)
    public ResponseEntity<?> editReceipt(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveReceipt(id, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    /** Admin: take out a receipt entered by mistake, with the reason (kept on record) */
    @PostMapping("/receipts/{id}/remove")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<?> removeReceipt(@PathVariable Long id, @RequestBody(required = false) Map<String, Object> body, Authentication auth) {
        return run(() -> flow.removeReceipt(id, reason(body), approvals.displayNameOf(auth)));
    }

    @PostMapping(value = "/receipts/{id}/attachment", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(ALL)
    public ResponseEntity<?> attachReceipt(@PathVariable Long id, @RequestParam("file") MultipartFile file) {
        return run(() -> flow.attachReceipt(id, file));
    }

    @GetMapping("/receipts/{id}/attachment")
    @PreAuthorize(ALL)
    public ResponseEntity<?> receiptAttachment(@PathVariable Long id) { return file(() -> flow.receiptAttachment(id)); }

    // ---------------------------------------------------------------- vendor invoices

    @GetMapping("/invoices")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> invoices() { return run(flow::invoiceList); }

    @PostMapping("/invoices")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> addInvoice(@RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveInvoice(null, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    @PutMapping("/invoices/{id}")
    @PreAuthorize(ALL)
    public ResponseEntity<?> editInvoice(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveInvoice(id, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    @PostMapping("/invoices/{id}/cancel")
    @PreAuthorize(ALL)
    public ResponseEntity<?> cancelInvoice(@PathVariable Long id, @RequestBody(required = false) Map<String, Object> body, Authentication auth) {
        return run(() -> flow.cancelInvoice(id, reason(body), approvals.displayNameOf(auth)));
    }

    @PostMapping(value = "/invoices/{id}/attachment", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(EDIT)
    public ResponseEntity<?> attachInvoice(@PathVariable Long id, @RequestParam("file") MultipartFile file) {
        return run(() -> flow.attachInvoice(id, file));
    }

    @GetMapping("/invoices/{id}/attachment")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> invoiceAttachment(@PathVariable Long id) { return file(() -> flow.invoiceAttachment(id)); }

    @GetMapping("/vendors")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> vendors(Authentication auth) { return run(() -> flow.vendorList(approvals.seesAll(auth))); }

    @PostMapping("/vendors")
    @PreAuthorize(EDIT)
    public ResponseEntity<?> addVendor(@RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveVendor(null, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    @PutMapping("/vendors/{id}")
    @PreAuthorize(ALL)
    public ResponseEntity<?> editVendor(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication auth) {
        return run(() -> flow.saveVendor(id, body, auth.getName(), approvals.displayNameOf(auth)));
    }

    @GetMapping("/vendors/statement")
    @PreAuthorize(VIEW)
    public ResponseEntity<?> vendorStatement(@RequestParam String name) { return run(() -> flow.vendorStatement(name)); }
}

package com.arcadia.premium.controller;

import com.arcadia.premium.service.FinanceDataTransferService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDate;
import java.util.Map;

/** Arcadia Financials data to/from Excel (Admin only); import only on a test copy */
@RestController
@RequestMapping("/api/finance-approvals/data")
@PreAuthorize("hasRole('ADMIN')")
public class FinanceDataTransferController {

    private final FinanceDataTransferService service;

    public FinanceDataTransferController(FinanceDataTransferService service) { this.service = service; }

    @GetMapping("/info")
    public Map<String, Object> info() { return Map.of("importEnabled", service.importEnabled()); }

    @GetMapping("/export")
    public ResponseEntity<?> export(Authentication auth) {
        try {
            byte[] b = service.exportXlsx(auth == null ? null : auth.getName());
            String name = "Arcadia Financials Data " + LocalDate.now() + ".xlsx";
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(name).build().toString())
                    .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                    .body(b);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Export failed: " + e.getMessage()));
        }
    }

    @PostMapping(value = "/import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> importXlsx(@RequestParam("file") MultipartFile file) {
        try {
            return ResponseEntity.ok(service.importXlsx(file));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Import failed, nothing was changed: " + e.getMessage()));
        }
    }
}

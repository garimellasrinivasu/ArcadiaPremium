package com.arcadia.premium.controller;

import com.arcadia.premium.dto.CreatePaySlipRequest;
import com.arcadia.premium.dto.PaySlipDto;
import com.arcadia.premium.service.EmailService;
import com.arcadia.premium.model.Employee;
import com.arcadia.premium.repository.EmployeeRepository;
import com.arcadia.premium.service.PaySlipPdfService;
import com.arcadia.premium.service.PaySlipService;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/payslips")
public class PaySlipController {

    private final PaySlipService service;
    private final EmailService emailService;
    private final PaySlipPdfService pdfService;
    private final EmployeeRepository employeeRepository;

    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    public PaySlipController(PaySlipService service, EmailService emailService,
                             PaySlipPdfService pdfService, EmployeeRepository employeeRepository) {
        this.service = service;
        this.emailService = emailService;
        this.pdfService = pdfService;
        this.employeeRepository = employeeRepository;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> create(@Valid @RequestBody CreatePaySlipRequest req, Principal principal) {
        try {
            PaySlipDto dto = service.create(req, principal.getName());
            return ResponseEntity.ok(dto);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<List<PaySlipDto>> getAll() {
        return ResponseEntity.ok(service.getAll());
    }

    @GetMapping("/by-month")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<List<PaySlipDto>> getByMonth(@RequestParam String payMonth) {
        return ResponseEntity.ok(service.getByMonth(payMonth));
    }

    @GetMapping("/by-employee")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<List<PaySlipDto>> getByEmployee(@RequestParam String employeeId) {
        return ResponseEntity.ok(service.getByEmployee(employeeId));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> getById(@PathVariable Long id) {
        try {
            return ResponseEntity.ok(service.getById(id));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> update(@PathVariable Long id, @Valid @RequestBody CreatePaySlipRequest req) {
        try {
            PaySlipDto dto = service.update(id, req);
            return ResponseEntity.ok(dto);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> delete(@PathVariable Long id) {
        try {
            service.delete(id);
            return ResponseEntity.ok(Map.of("message", "Pay slip deleted successfully"));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /** The pay slip as a PDF file (same file that is emailed). */
    @GetMapping("/{id}/pdf")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> pdf(@PathVariable Long id) {
        try {
            PaySlipDto slip = service.getById(id);
            byte[] bytes = pdfService.build(slip);
            return ResponseEntity.ok()
                    .contentType(MediaType.APPLICATION_PDF)
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + pdfService.fileName(slip) + "\"")
                    .body(bytes);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * Emails the pay slip PDF. With no email given it goes to the email set for the employee
     * in Employee Master.
     */
    @PostMapping("/{id}/send-email")
    @PreAuthorize("hasAnyRole('ADMIN','PARTNER') or @pageAccess.hasAccess(authentication, 'PAY_SLIPS')")
    public ResponseEntity<?> sendEmail(@PathVariable Long id, @RequestParam(required = false) String email) {
        try {
            PaySlipDto slip = service.getById(id);
            String to = email != null ? email.trim() : "";
            if (to.isEmpty()) {
                to = employeeRepository.findByEmployeeId(slip.getEmployeeId())
                        .map(Employee::getEmail).map(String::trim).orElse("");
            }
            if (to.isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of("error",
                        "No email is set for " + slip.getEmployeeName() + ". Add it in Employee Master → Edit."));
            }
            if (!EMAIL.matcher(to).matches()) {
                return ResponseEntity.badRequest().body(Map.of("error", "\"" + to + "\" is not a valid email address."));
            }

            byte[] pdf = pdfService.build(slip);
            String month = PaySlipPdfService.monthLabel(slip.getPayMonth());
            String body = "Dear " + slip.getEmployeeName() + ",\n\n"
                    + "Please find attached your pay slip for " + month + ".\n\n"
                    + "Gross Salary: " + PaySlipPdfService.money(slip.getGrossSalary()) + "\n"
                    + "Total Deductions: " + PaySlipPdfService.money(slip.getTotalDeductions()) + "\n"
                    + "Net Salary: " + PaySlipPdfService.money(slip.getNetSalary()) + "\n\n"
                    + "This is a system generated email. For any queries, please contact HR.\n\n"
                    + "Regards,\nPRANEETH ARCADIA PROPERTIES";
            emailService.sendEmailWithAttachment(to,
                    "PRANEETH ARCADIA PROPERTIES – Pay Slip for " + month, body, pdf, pdfService.fileName(slip));

            PaySlipDto sent = service.markAsSent(id, to);
            return ResponseEntity.ok(Map.of("message", "Pay slip PDF emailed to " + to, "sentTo", to,
                    "status", sent.getStatus()));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }
}

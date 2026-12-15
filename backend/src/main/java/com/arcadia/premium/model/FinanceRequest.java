package com.arcadia.premium.model;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A payment request that all partners approve in parallel (Finance Payments Vs Approvals page). */
@Entity
@Table(name = "finance_requests")
public class FinanceRequest {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(unique = true, length = 20)
    private String requestNo;
    /** The project the money comes from */
    @Column(length = 120)
    private String projectName;
    /** The project the money is spent on */
    @Column(length = 120)
    private String toProjectName;
    /** Why the request was cancelled (requests are never deleted) */
    @Column(columnDefinition = "TEXT")
    private String cancelReason;
    private String cancelledByName;
    @Column(nullable = false, length = 40)
    private String type;
    /** Reason, when the type is "Other" */
    @Column(columnDefinition = "TEXT")
    private String typeNotes;
    @Column(nullable = false, length = 200)
    private String paidTo;
    /** What the vendor supplies: Iron / Steel, Cement, Labour, Sub Contractor … (older requests have none) */
    @Column(length = 60)
    private String vendorType;
    /** Required when no bill / quotation was attached: why, and what backs the payment */
    @Column(columnDefinition = "TEXT")
    private String billRemarks;
    @Column(nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;
    /** Advance to a vendor, not against any invoice */
    private Boolean advance;
    @Column(length = 30)
    private String paymentMode;
    private LocalDate neededBy;
    @Column(columnDefinition = "TEXT")
    private String purpose;
    private Boolean urgent;
    @Column(nullable = false)
    private String raisedByEmail;
    private String raisedByName;
    @Column(nullable = false)
    private LocalDateTime raisedAt;
    @Column(nullable = false, length = 20)
    private String status;
    private LocalDateTime fullyApprovedAt;
    private LocalDateTime closedAt;
    private String attachmentName;
    private String attachmentFile;
    @Column(length = 100)
    private String attachmentType;

    public Long getId() { return id; }
    public String getRequestNo() { return requestNo; }
    public void setRequestNo(String requestNo) { this.requestNo = requestNo; }
    public String getProjectName() { return projectName; }
    public void setProjectName(String projectName) { this.projectName = projectName; }
    public String getToProjectName() { return toProjectName; }
    public void setToProjectName(String toProjectName) { this.toProjectName = toProjectName; }
    public String getCancelReason() { return cancelReason; }
    public void setCancelReason(String cancelReason) { this.cancelReason = cancelReason; }
    public String getCancelledByName() { return cancelledByName; }
    public void setCancelledByName(String cancelledByName) { this.cancelledByName = cancelledByName; }
    public String getVendorType() { return vendorType; }
    public void setVendorType(String vendorType) { this.vendorType = vendorType; }
    public String getBillRemarks() { return billRemarks; }
    public void setBillRemarks(String billRemarks) { this.billRemarks = billRemarks; }
    public String getTypeNotes() { return typeNotes; }
    public void setTypeNotes(String typeNotes) { this.typeNotes = typeNotes; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getPaidTo() { return paidTo; }
    public void setPaidTo(String paidTo) { this.paidTo = paidTo; }
    public Boolean getAdvance() { return advance; }
    public void setAdvance(Boolean advance) { this.advance = advance; }
    public BigDecimal getAmount() { return amount; }
    public void setAmount(BigDecimal amount) { this.amount = amount; }
    public String getPaymentMode() { return paymentMode; }
    public void setPaymentMode(String paymentMode) { this.paymentMode = paymentMode; }
    public LocalDate getNeededBy() { return neededBy; }
    public void setNeededBy(LocalDate neededBy) { this.neededBy = neededBy; }
    public String getPurpose() { return purpose; }
    public void setPurpose(String purpose) { this.purpose = purpose; }
    public Boolean getUrgent() { return urgent; }
    public void setUrgent(Boolean urgent) { this.urgent = urgent; }
    public String getRaisedByEmail() { return raisedByEmail; }
    public void setRaisedByEmail(String raisedByEmail) { this.raisedByEmail = raisedByEmail; }
    public String getRaisedByName() { return raisedByName; }
    public void setRaisedByName(String raisedByName) { this.raisedByName = raisedByName; }
    public LocalDateTime getRaisedAt() { return raisedAt; }
    public void setRaisedAt(LocalDateTime raisedAt) { this.raisedAt = raisedAt; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public LocalDateTime getFullyApprovedAt() { return fullyApprovedAt; }
    public void setFullyApprovedAt(LocalDateTime fullyApprovedAt) { this.fullyApprovedAt = fullyApprovedAt; }
    public LocalDateTime getClosedAt() { return closedAt; }
    public void setClosedAt(LocalDateTime closedAt) { this.closedAt = closedAt; }
    public String getAttachmentName() { return attachmentName; }
    public void setAttachmentName(String attachmentName) { this.attachmentName = attachmentName; }
    public String getAttachmentFile() { return attachmentFile; }
    public void setAttachmentFile(String attachmentFile) { this.attachmentFile = attachmentFile; }
    public String getAttachmentType() { return attachmentType; }
    public void setAttachmentType(String attachmentType) { this.attachmentType = attachmentType; }
}

package com.arcadia.premium.model;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** Money received into the Arcadia current account (Arcadia Financials → Finance InFlow). */
@Entity
@Table(name = "finance_receipts")
public class FinanceReceipt {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false)
    private LocalDate receivedOn;
    @Column(nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;
    @Column(nullable = false, length = 200)
    private String receivedFrom;
    @Column(nullable = false, length = 60)
    private String category;
    @Column(length = 60)
    private String unitRef;
    @Column(length = 30)
    private String mode;
    @Column(length = 100)
    private String reference;
    @Column(columnDefinition = "TEXT")
    private String remarks;
    private String attachmentName;
    private String attachmentFile;
    @Column(length = 100)
    private String attachmentType;
    private String createdByEmail;
    private String createdByName;
    private LocalDateTime createdAt;
    private String updatedByName;
    private LocalDateTime updatedAt;
    private Boolean removed;
    @Column(columnDefinition = "TEXT")
    private String removedReason;
    private String removedByName;

    public Long getId() { return id; }
    public LocalDate getReceivedOn() { return receivedOn; }
    public void setReceivedOn(LocalDate receivedOn) { this.receivedOn = receivedOn; }
    public BigDecimal getAmount() { return amount; }
    public void setAmount(BigDecimal amount) { this.amount = amount; }
    public String getReceivedFrom() { return receivedFrom; }
    public void setReceivedFrom(String receivedFrom) { this.receivedFrom = receivedFrom; }
    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }
    public String getUnitRef() { return unitRef; }
    public void setUnitRef(String unitRef) { this.unitRef = unitRef; }
    public String getMode() { return mode; }
    public void setMode(String mode) { this.mode = mode; }
    public String getReference() { return reference; }
    public void setReference(String reference) { this.reference = reference; }
    public String getRemarks() { return remarks; }
    public void setRemarks(String remarks) { this.remarks = remarks; }
    public String getAttachmentName() { return attachmentName; }
    public void setAttachmentName(String attachmentName) { this.attachmentName = attachmentName; }
    public String getAttachmentFile() { return attachmentFile; }
    public void setAttachmentFile(String attachmentFile) { this.attachmentFile = attachmentFile; }
    public String getAttachmentType() { return attachmentType; }
    public void setAttachmentType(String attachmentType) { this.attachmentType = attachmentType; }
    public String getCreatedByEmail() { return createdByEmail; }
    public void setCreatedByEmail(String createdByEmail) { this.createdByEmail = createdByEmail; }
    public String getCreatedByName() { return createdByName; }
    public void setCreatedByName(String createdByName) { this.createdByName = createdByName; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
    public String getUpdatedByName() { return updatedByName; }
    public void setUpdatedByName(String updatedByName) { this.updatedByName = updatedByName; }
    public LocalDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(LocalDateTime updatedAt) { this.updatedAt = updatedAt; }
    public Boolean getRemoved() { return removed; }
    public void setRemoved(Boolean removed) { this.removed = removed; }
    public String getRemovedReason() { return removedReason; }
    public void setRemovedReason(String removedReason) { this.removedReason = removedReason; }
    public String getRemovedByName() { return removedByName; }
    public void setRemovedByName(String removedByName) { this.removedByName = removedByName; }
}

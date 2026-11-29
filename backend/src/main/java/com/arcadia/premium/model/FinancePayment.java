package com.arcadia.premium.model;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** Money paid against a finance request (part payments allowed), with the approvals in place on the day it was paid. */
@Entity
@Table(name = "finance_payments")
public class FinancePayment {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long requestId;
    @Column(nullable = false)
    private LocalDate paidOn;
    @Column(nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;
    @Column(length = 30)
    private String mode;
    @Column(length = 100)
    private String reference;
    @Column(length = 100)
    private String bankAccount;
    private Integer approvalsAtPayment;
    private Integer partnersAtPayment;
    private String recordedByEmail;
    private String recordedByName;
    private LocalDateTime recordedAt;

    public Long getId() { return id; }
    public Long getRequestId() { return requestId; }
    public void setRequestId(Long requestId) { this.requestId = requestId; }
    public LocalDate getPaidOn() { return paidOn; }
    public void setPaidOn(LocalDate paidOn) { this.paidOn = paidOn; }
    public BigDecimal getAmount() { return amount; }
    public void setAmount(BigDecimal amount) { this.amount = amount; }
    public String getMode() { return mode; }
    public void setMode(String mode) { this.mode = mode; }
    public String getReference() { return reference; }
    public void setReference(String reference) { this.reference = reference; }
    public String getBankAccount() { return bankAccount; }
    public void setBankAccount(String bankAccount) { this.bankAccount = bankAccount; }
    public Integer getApprovalsAtPayment() { return approvalsAtPayment; }
    public void setApprovalsAtPayment(Integer approvalsAtPayment) { this.approvalsAtPayment = approvalsAtPayment; }
    public Integer getPartnersAtPayment() { return partnersAtPayment; }
    public void setPartnersAtPayment(Integer partnersAtPayment) { this.partnersAtPayment = partnersAtPayment; }
    public String getRecordedByEmail() { return recordedByEmail; }
    public void setRecordedByEmail(String recordedByEmail) { this.recordedByEmail = recordedByEmail; }
    public String getRecordedByName() { return recordedByName; }
    public void setRecordedByName(String recordedByName) { this.recordedByName = recordedByName; }
    public LocalDateTime getRecordedAt() { return recordedAt; }
    public void setRecordedAt(LocalDateTime recordedAt) { this.recordedAt = recordedAt; }
}

package com.arcadia.premium.model;

import jakarta.persistence.*;
import java.time.LocalDateTime;

/** One partner's decision on a finance request; created as PENDING for every partner when the request is raised. */
@Entity
@Table(name = "finance_approvals")
public class FinanceApproval {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long requestId;
    @Column(nullable = false)
    private Long partnerUserId;
    private String partnerName;
    @Column(nullable = false, length = 20)
    private String decision;
    @Column(columnDefinition = "TEXT")
    private String remarks;
    private LocalDateTime actedAt;

    public Long getId() { return id; }
    public Long getRequestId() { return requestId; }
    public void setRequestId(Long requestId) { this.requestId = requestId; }
    public Long getPartnerUserId() { return partnerUserId; }
    public void setPartnerUserId(Long partnerUserId) { this.partnerUserId = partnerUserId; }
    public String getPartnerName() { return partnerName; }
    public void setPartnerName(String partnerName) { this.partnerName = partnerName; }
    public String getDecision() { return decision; }
    public void setDecision(String decision) { this.decision = decision; }
    public String getRemarks() { return remarks; }
    public void setRemarks(String remarks) { this.remarks = remarks; }
    public LocalDateTime getActedAt() { return actedAt; }
    public void setActedAt(LocalDateTime actedAt) { this.actedAt = actedAt; }
}

package com.arcadia.premium.model;

import jakarta.persistence.*;

/** Who approves (PARTNER) and who records payments (ACCOUNTS) on the Finance Payments Vs Approvals page. */
@Entity
@Table(name = "finance_approval_members")
public class FinanceApprovalMember {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long userId;
    @Column(nullable = false, length = 80)
    private String displayName;
    @Column(nullable = false, length = 20)
    private String role;
    private Integer sortOrder;

    public Long getId() { return id; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getDisplayName() { return displayName; }
    public void setDisplayName(String displayName) { this.displayName = displayName; }
    public String getRole() { return role; }
    public void setRole(String role) { this.role = role; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
}

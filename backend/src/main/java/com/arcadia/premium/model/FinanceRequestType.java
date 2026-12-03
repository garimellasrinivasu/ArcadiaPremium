package com.arcadia.premium.model;

import jakarta.persistence.*;

/** One entry of the "Type" list on Finance Payments Vs Approvals. Hidden types stay on old requests but can't be picked. */
@Entity
@Table(name = "finance_request_types")
public class FinanceRequestType {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, unique = true, length = 80)
    private String name;
    @Column(nullable = false)
    private boolean active = true;
    private Integer sortOrder;

    public Long getId() { return id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
}

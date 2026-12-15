package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/**
 * Entries added with "+ Add new …" while raising a finance request:
 * kind VENDOR_TYPE (Iron / Steel, Cement …) or VENDOR (vendor / company name, with its vendor type).
 */
@Entity
@Table(name = "finance_vendor_options")
public class FinanceVendorOption {
    public static final String VENDOR_TYPE = "VENDOR_TYPE", VENDOR = "VENDOR";

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false, length = 20)
    private String kind;
    @Column(nullable = false, length = 200)
    private String name;
    /** For a VENDOR: what it supplies */
    @Column(length = 60)
    private String vendorType;
    private String createdBy;
    private LocalDateTime createdAt;

    public Long getId() { return id; }
    public String getKind() { return kind; }
    public void setKind(String kind) { this.kind = kind; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getVendorType() { return vendorType; }
    public void setVendorType(String vendorType) { this.vendorType = vendorType; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
}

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
    /** Vendor details (VENDOR rows only), from 🏢 Vendors → + Add Vendor */
    @Column(length = 120)
    private String contactPerson;
    @Column(length = 30)
    private String phone;
    @Column(length = 150)
    private String email;
    @Column(length = 20)
    private String gstin;
    @Column(length = 15)
    private String pan;
    @Column(columnDefinition = "TEXT")
    private String address;
    @Column(length = 120)
    private String bankName;
    @Column(length = 40)
    private String bankAccount;
    @Column(length = 15)
    private String ifsc;
    @Column(columnDefinition = "TEXT")
    private String notes;
    private String updatedBy;
    private java.time.LocalDateTime updatedAt;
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
    public String getContactPerson() { return contactPerson; }
    public void setContactPerson(String contactPerson) { this.contactPerson = contactPerson; }
    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }
    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }
    public String getGstin() { return gstin; }
    public void setGstin(String gstin) { this.gstin = gstin; }
    public String getPan() { return pan; }
    public void setPan(String pan) { this.pan = pan; }
    public String getAddress() { return address; }
    public void setAddress(String address) { this.address = address; }
    public String getBankName() { return bankName; }
    public void setBankName(String bankName) { this.bankName = bankName; }
    public String getBankAccount() { return bankAccount; }
    public void setBankAccount(String bankAccount) { this.bankAccount = bankAccount; }
    public String getIfsc() { return ifsc; }
    public void setIfsc(String ifsc) { this.ifsc = ifsc; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public String getUpdatedBy() { return updatedBy; }
    public void setUpdatedBy(String updatedBy) { this.updatedBy = updatedBy; }
    public java.time.LocalDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(java.time.LocalDateTime updatedAt) { this.updatedAt = updatedAt; }
}

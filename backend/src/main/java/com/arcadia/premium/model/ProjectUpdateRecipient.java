package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** A customer who receives the monthly project update by email. */
@Entity
@Table(name = "project_update_recipients",
        uniqueConstraints = @UniqueConstraint(columnNames = {"project_name", "email"}))
public class ProjectUpdateRecipient {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "project_name", nullable = false)
    private String projectName;

    @Column(length = 150)
    private String customerName;

    @Column(length = 40)
    private String villaNumber;

    @Column(nullable = false, length = 200)
    private String email;

    private Boolean active = true;

    private LocalDateTime createdAt;

    @PrePersist
    void onCreate() { createdAt = LocalDateTime.now(); }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getProjectName() { return projectName; }
    public void setProjectName(String projectName) { this.projectName = projectName; }
    public String getCustomerName() { return customerName; }
    public void setCustomerName(String customerName) { this.customerName = customerName; }
    public String getVillaNumber() { return villaNumber; }
    public void setVillaNumber(String villaNumber) { this.villaNumber = villaNumber; }
    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }
    public Boolean getActive() { return active; }
    public void setActive(Boolean active) { this.active = active; }
    public LocalDateTime getCreatedAt() { return createdAt; }
}

package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * One monthly progress update (newsletter) for a project, sent to customers as a PDF.
 * Sections (Cluster 1, Club House, Roads, ...) and their photos are in their own tables.
 */
@Entity
@Table(name = "project_updates", uniqueConstraints = @UniqueConstraint(columnNames = {"project_name", "update_month"}))
public class ProjectUpdate {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "project_name", nullable = false)
    private String projectName;

    /** Month the update covers, as YYYY-MM */
    @Column(name = "update_month", nullable = false, length = 7)
    private String updateMonth;

    private Integer newsletterNo;

    @Column(columnDefinition = "TEXT")
    private String introText;

    @Column(columnDefinition = "TEXT")
    private String closingText;

    /** Progress summary (stages and clusters) captured from Work Execution Updates, as JSON */
    @Column(columnDefinition = "TEXT")
    private String summaryJson;

    private LocalDateTime summaryAt;

    /** Photo shown large on the cover page */
    private Long coverPhotoId;

    /** DRAFT, SCHEDULED, SENDING or SENT */
    @Column(nullable = false, length = 12)
    private String status = "DRAFT";

    /** Day the scheduled update goes out (normally the 1st of the next month) */
    private LocalDate sendOn;

    private LocalDateTime sentAt;
    private Integer sentCount;
    private Integer failedCount;

    @Column(columnDefinition = "TEXT")
    private String failedEmails;

    @Column(length = 120)
    private String scheduledBy;

    @Column(length = 120)
    private String createdBy;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;

    @PrePersist
    void onCreate() { createdAt = updatedAt = LocalDateTime.now(); }

    @PreUpdate
    void onUpdate() { updatedAt = LocalDateTime.now(); }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getProjectName() { return projectName; }
    public void setProjectName(String projectName) { this.projectName = projectName; }
    public String getUpdateMonth() { return updateMonth; }
    public void setUpdateMonth(String updateMonth) { this.updateMonth = updateMonth; }
    public Integer getNewsletterNo() { return newsletterNo; }
    public void setNewsletterNo(Integer newsletterNo) { this.newsletterNo = newsletterNo; }
    public String getIntroText() { return introText; }
    public void setIntroText(String introText) { this.introText = introText; }
    public String getClosingText() { return closingText; }
    public void setClosingText(String closingText) { this.closingText = closingText; }
    public String getSummaryJson() { return summaryJson; }
    public void setSummaryJson(String summaryJson) { this.summaryJson = summaryJson; }
    public LocalDateTime getSummaryAt() { return summaryAt; }
    public void setSummaryAt(LocalDateTime summaryAt) { this.summaryAt = summaryAt; }
    public Long getCoverPhotoId() { return coverPhotoId; }
    public void setCoverPhotoId(Long coverPhotoId) { this.coverPhotoId = coverPhotoId; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public LocalDate getSendOn() { return sendOn; }
    public void setSendOn(LocalDate sendOn) { this.sendOn = sendOn; }
    public LocalDateTime getSentAt() { return sentAt; }
    public void setSentAt(LocalDateTime sentAt) { this.sentAt = sentAt; }
    public Integer getSentCount() { return sentCount; }
    public void setSentCount(Integer sentCount) { this.sentCount = sentCount; }
    public Integer getFailedCount() { return failedCount; }
    public void setFailedCount(Integer failedCount) { this.failedCount = failedCount; }
    public String getFailedEmails() { return failedEmails; }
    public void setFailedEmails(String failedEmails) { this.failedEmails = failedEmails; }
    public String getScheduledBy() { return scheduledBy; }
    public void setScheduledBy(String scheduledBy) { this.scheduledBy = scheduledBy; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public LocalDateTime getUpdatedAt() { return updatedAt; }
}

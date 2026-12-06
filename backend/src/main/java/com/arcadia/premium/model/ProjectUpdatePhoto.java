package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** A site photo in a section of a monthly update. The image and its thumbnail are files on disk. */
@Entity
@Table(name = "project_update_photos", indexes = {
        @Index(name = "idx_pu_photo_update", columnList = "updateId"),
        @Index(name = "idx_pu_photo_section", columnList = "sectionId")
})
public class ProjectUpdatePhoto {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long updateId;

    @Column(nullable = false)
    private Long sectionId;

    @Column(nullable = false, length = 80)
    private String fileName;

    @Column(nullable = false, length = 80)
    private String thumbName;

    @Column(length = 300)
    private String caption;

    private Integer width;
    private Integer height;
    private Integer sortOrder;

    @Column(length = 120)
    private String uploadedBy;

    private LocalDateTime uploadedAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getUpdateId() { return updateId; }
    public void setUpdateId(Long updateId) { this.updateId = updateId; }
    public Long getSectionId() { return sectionId; }
    public void setSectionId(Long sectionId) { this.sectionId = sectionId; }
    public String getFileName() { return fileName; }
    public void setFileName(String fileName) { this.fileName = fileName; }
    public String getThumbName() { return thumbName; }
    public void setThumbName(String thumbName) { this.thumbName = thumbName; }
    public String getCaption() { return caption; }
    public void setCaption(String caption) { this.caption = caption; }
    public Integer getWidth() { return width; }
    public void setWidth(Integer width) { this.width = width; }
    public Integer getHeight() { return height; }
    public void setHeight(Integer height) { this.height = height; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
    public String getUploadedBy() { return uploadedBy; }
    public void setUploadedBy(String uploadedBy) { this.uploadedBy = uploadedBy; }
    public LocalDateTime getUploadedAt() { return uploadedAt; }
    public void setUploadedAt(LocalDateTime uploadedAt) { this.uploadedAt = uploadedAt; }
}

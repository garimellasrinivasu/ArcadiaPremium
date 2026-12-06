package com.arcadia.premium.model;

import jakarta.persistence.*;

/** One part of a monthly update, such as "Cluster 1", "Club House" or "Roads". */
@Entity
@Table(name = "project_update_sections", indexes = @Index(name = "idx_pu_section_update", columnList = "updateId"))
public class ProjectUpdateSection {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long updateId;

    @Column(nullable = false, length = 120)
    private String title;

    /** What was done this month, written by the engineer */
    @Column(columnDefinition = "TEXT")
    private String description;

    private Integer sortOrder;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getUpdateId() { return updateId; }
    public void setUpdateId(Long updateId) { this.updateId = updateId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
}

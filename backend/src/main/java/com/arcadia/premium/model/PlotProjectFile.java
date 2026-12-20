package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** A photo, video, brochure or other file of a {@link PlotProject}. The file itself is on disk. */
@Entity
@Table(name = "plot_project_files", indexes = @Index(name = "idx_plot_project_file_project", columnList = "projectId"))
public class PlotProjectFile {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    @Column(nullable = false)
    public Long projectId;

    /** PHOTO, VIDEO, BROCHURE, LAYOUT, PRICE_LIST, APPROVAL or OTHER */
    @Column(nullable = false, length = 20)
    public String category;

    /** IMAGE, VIDEO or DOCUMENT */
    @Column(nullable = false, length = 10)
    public String kind;

    @Column(nullable = false, length = 255)
    public String originalName;
    @Column(nullable = false, length = 80)
    public String fileName;
    @Column(length = 80)
    public String thumbName;
    @Column(nullable = false, length = 100)
    public String contentType;

    /** Size as uploaded: with the original name it tells whether the same file was already added */
    public Long uploadedBytes;
    public Long sizeBytes;

    @Column(length = 300)
    public String caption;

    /** READY, PROCESSING (video being converted) or FAILED (conversion failed, the original is kept) */
    @Column(nullable = false, length = 12)
    public String status;
    @Column(length = 200)
    public String statusNote;

    @Column(length = 150)
    public String uploadedBy;
    @Column(length = 150)
    public String uploadedByEmail;
    public LocalDateTime uploadedAt;
}

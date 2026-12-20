package com.arcadia.premium.model;

import jakarta.persistence.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A plotting project of another developer that our sales team visited, recorded for comparison and review. */
@Entity
@Table(name = "plot_projects")
public class PlotProject {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    // Project
    @Column(nullable = false, length = 150)
    public String name;
    @Column(length = 150)
    public String developer;
    /** Pre-launch, Selling now, Almost sold, Sold out */
    @Column(length = 30)
    public String stage;
    public LocalDate visitDate;

    // Location
    @Column(length = 250)
    public String location;
    public BigDecimal distanceKm;
    public Double latitude;
    public Double longitude;
    @Column(length = 1000)
    public String mapLink;
    @Column(length = 2000)
    public String connectivity;

    // Size and price
    public BigDecimal totalAcres;
    public Integer totalPlots;
    public Integer plotsAvailable;
    /** Square yards */
    public BigDecimal minPlotSize;
    public BigDecimal maxPlotSize;
    /** Rupees per square yard, as quoted */
    public BigDecimal pricePerSqYd;
    @Column(length = 1000)
    public String otherCharges;
    @Column(length = 1000)
    public String offers;

    // Approvals
    @Column(length = 40)
    public String approval;
    @Column(length = 100)
    public String approvalNo;
    @Column(length = 100)
    public String reraNo;

    // On site
    /** Comma separated, from the list on the page */
    @Column(length = 1000)
    public String amenities;
    @Column(length = 100)
    public String roadWidth;
    @Column(length = 2000)
    public String developmentStatus;

    @Column(length = 100)
    public String contactName;
    @Column(length = 30)
    public String contactPhone;

    // What our sales team thinks
    /** 1 to 5 */
    public Integer rating;
    @Column(length = 2000)
    public String strengths;
    @Column(length = 2000)
    public String weaknesses;
    @Column(length = 4000)
    public String remarks;

    /** True for our own project, which the others are compared with. At most one; set by an Admin only. */
    public Boolean ourProject;

    /** TO_REVIEW, SHORTLISTED, ON_HOLD or REJECTED. Set by an Admin only. */
    @Column(nullable = false, length = 20)
    public String reviewStatus = "TO_REVIEW";
    @Column(length = 2000)
    public String reviewNote;
    @Column(length = 150)
    public String reviewedBy;
    public LocalDateTime reviewedAt;

    @Column(length = 150)
    public String createdBy;
    public LocalDateTime createdAt;
    @Column(length = 150)
    public String updatedBy;
    public LocalDateTime updatedAt;
}

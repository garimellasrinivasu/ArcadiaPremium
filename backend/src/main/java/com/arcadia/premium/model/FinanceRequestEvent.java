package com.arcadia.premium.model;

import jakarta.persistence.*;
import java.time.LocalDateTime;

/** History line of a finance request (raised, approvals, queries, payments, comments). Never edited. */
@Entity
@Table(name = "finance_request_events")
public class FinanceRequestEvent {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long requestId;
    @Column(nullable = false)
    private LocalDateTime eventAt;
    private String byName;
    @Column(length = 30)
    private String kind;
    @Column(columnDefinition = "TEXT")
    private String text;

    public Long getId() { return id; }
    public Long getRequestId() { return requestId; }
    public void setRequestId(Long requestId) { this.requestId = requestId; }
    public LocalDateTime getEventAt() { return eventAt; }
    public void setEventAt(LocalDateTime eventAt) { this.eventAt = eventAt; }
    public String getByName() { return byName; }
    public void setByName(String byName) { this.byName = byName; }
    public String getKind() { return kind; }
    public void setKind(String kind) { this.kind = kind; }
    public String getText() { return text; }
    public void setText(String text) { this.text = text; }
}

package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceRequest;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface FinanceRequestRepository extends JpaRepository<FinanceRequest, Long> {
    List<FinanceRequest> findAllByOrderByRaisedAtDesc();
    List<FinanceRequest> findByRaisedByEmailOrderByRaisedAtDesc(String email);
    List<FinanceRequest> findByStatusIn(List<String> statuses);
}

package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceApproval;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface FinanceApprovalRepository extends JpaRepository<FinanceApproval, Long> {
    List<FinanceApproval> findByRequestIdOrderByIdAsc(Long requestId);
    List<FinanceApproval> findByRequestIdIn(Collection<Long> requestIds);
}

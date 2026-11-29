package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceRequestEvent;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface FinanceRequestEventRepository extends JpaRepository<FinanceRequestEvent, Long> {
    List<FinanceRequestEvent> findByRequestIdOrderByEventAtAscIdAsc(Long requestId);
}

package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinancePayment;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface FinancePaymentRepository extends JpaRepository<FinancePayment, Long> {
    List<FinancePayment> findByRequestIdOrderByPaidOnAscIdAsc(Long requestId);
    List<FinancePayment> findByRequestIdIn(Collection<Long> requestIds);
}

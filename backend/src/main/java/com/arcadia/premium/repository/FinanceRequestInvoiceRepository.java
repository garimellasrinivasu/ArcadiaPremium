package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceRequestInvoice;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface FinanceRequestInvoiceRepository extends JpaRepository<FinanceRequestInvoice, Long> {
    List<FinanceRequestInvoice> findAllByOrderByIdAsc();
    List<FinanceRequestInvoice> findByRequestIdInOrderByIdAsc(Collection<Long> requestIds);
    List<FinanceRequestInvoice> findByRequestIdOrderByIdAsc(Long requestId);
}

package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceInvoice;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface FinanceInvoiceRepository extends JpaRepository<FinanceInvoice, Long> {
    List<FinanceInvoice> findAllByOrderByInvoiceDateAscIdAsc();
}

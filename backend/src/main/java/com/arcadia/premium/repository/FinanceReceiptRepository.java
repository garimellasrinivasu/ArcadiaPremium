package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceReceipt;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface FinanceReceiptRepository extends JpaRepository<FinanceReceipt, Long> {
    List<FinanceReceipt> findAllByOrderByReceivedOnAscIdAsc();
}

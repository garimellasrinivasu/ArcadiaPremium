package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceVendorOption;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface FinanceVendorOptionRepository extends JpaRepository<FinanceVendorOption, Long> {
    List<FinanceVendorOption> findByKindOrderByNameAsc(String kind);
}

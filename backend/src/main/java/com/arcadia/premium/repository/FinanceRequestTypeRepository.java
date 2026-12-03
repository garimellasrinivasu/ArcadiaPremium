package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceRequestType;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface FinanceRequestTypeRepository extends JpaRepository<FinanceRequestType, Long> {
    List<FinanceRequestType> findAllByOrderBySortOrderAscIdAsc();
    Optional<FinanceRequestType> findByNameIgnoreCase(String name);
}

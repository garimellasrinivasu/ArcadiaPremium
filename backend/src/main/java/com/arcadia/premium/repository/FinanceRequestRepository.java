package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceRequest;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface FinanceRequestRepository extends JpaRepository<FinanceRequest, Long> {
    List<FinanceRequest> findAllByOrderByRaisedAtDesc();
    List<FinanceRequest> findByRaisedByEmailOrderByRaisedAtDesc(String email);
    List<FinanceRequest> findByStatusIn(List<String> statuses);
    long countByType(String type);

    @Query("select distinct r.vendorType from FinanceRequest r where r.vendorType is not null")
    List<String> usedVendorTypes();

    @Query("select distinct r.paidTo, r.vendorType from FinanceRequest r")
    List<Object[]> usedVendors();

    @Modifying
    @Query("update FinanceRequest r set r.type = :to where r.type = :from")
    int renameType(@Param("from") String from, @Param("to") String to);
}

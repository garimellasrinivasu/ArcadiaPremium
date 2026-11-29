package com.arcadia.premium.repository;

import com.arcadia.premium.model.FinanceApprovalMember;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface FinanceApprovalMemberRepository extends JpaRepository<FinanceApprovalMember, Long> {
    List<FinanceApprovalMember> findAllByOrderByRoleAscSortOrderAscIdAsc();
    List<FinanceApprovalMember> findByRoleOrderBySortOrderAscIdAsc(String role);
}

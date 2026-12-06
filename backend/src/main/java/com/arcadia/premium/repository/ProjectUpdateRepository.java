package com.arcadia.premium.repository;

import com.arcadia.premium.model.ProjectUpdate;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface ProjectUpdateRepository extends JpaRepository<ProjectUpdate, Long> {
    List<ProjectUpdate> findByProjectNameOrderByUpdateMonthDesc(String projectName);
    Optional<ProjectUpdate> findByProjectNameAndUpdateMonth(String projectName, String updateMonth);
    Optional<ProjectUpdate> findFirstByProjectNameOrderByUpdateMonthDesc(String projectName);
    List<ProjectUpdate> findByStatusAndSendOnLessThanEqual(String status, LocalDate day);
    List<ProjectUpdate> findByStatus(String status);
}

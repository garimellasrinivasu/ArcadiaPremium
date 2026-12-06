package com.arcadia.premium.repository;

import com.arcadia.premium.model.ProjectUpdateSection;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ProjectUpdateSectionRepository extends JpaRepository<ProjectUpdateSection, Long> {
    List<ProjectUpdateSection> findByUpdateIdOrderBySortOrderAscIdAsc(Long updateId);
}

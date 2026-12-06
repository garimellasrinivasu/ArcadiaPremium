package com.arcadia.premium.repository;

import com.arcadia.premium.model.ProjectUpdatePhoto;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ProjectUpdatePhotoRepository extends JpaRepository<ProjectUpdatePhoto, Long> {
    List<ProjectUpdatePhoto> findByUpdateIdOrderBySortOrderAscIdAsc(Long updateId);
    List<ProjectUpdatePhoto> findBySectionIdOrderBySortOrderAscIdAsc(Long sectionId);
    long countByUpdateId(Long updateId);
}

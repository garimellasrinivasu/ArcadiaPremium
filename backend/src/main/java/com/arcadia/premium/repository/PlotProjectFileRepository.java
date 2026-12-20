package com.arcadia.premium.repository;

import com.arcadia.premium.model.PlotProjectFile;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PlotProjectFileRepository extends JpaRepository<PlotProjectFile, Long> {
    List<PlotProjectFile> findByProjectIdOrderByIdAsc(Long projectId);

    Optional<PlotProjectFile> findFirstByProjectIdAndCategoryAndOriginalNameAndUploadedBytes(
            Long projectId, String category, String originalName, Long uploadedBytes);

    List<PlotProjectFile> findByStatus(String status);
}

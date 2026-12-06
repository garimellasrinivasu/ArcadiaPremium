package com.arcadia.premium.repository;

import com.arcadia.premium.model.ProjectUpdateRecipient;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface ProjectUpdateRecipientRepository extends JpaRepository<ProjectUpdateRecipient, Long> {
    List<ProjectUpdateRecipient> findByProjectNameOrderByIdAsc(String projectName);
    List<ProjectUpdateRecipient> findByProjectNameAndActiveTrueOrderByIdAsc(String projectName);
    Optional<ProjectUpdateRecipient> findByProjectNameAndEmailIgnoreCase(String projectName, String email);
}

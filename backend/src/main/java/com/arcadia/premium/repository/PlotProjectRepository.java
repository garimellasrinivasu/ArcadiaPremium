package com.arcadia.premium.repository;

import com.arcadia.premium.model.PlotProject;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PlotProjectRepository extends JpaRepository<PlotProject, Long> {
    List<PlotProject> findByOurProjectTrue();
    List<PlotProject> findByNameIgnoreCase(String name);
}

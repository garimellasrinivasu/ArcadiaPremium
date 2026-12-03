package com.arcadia.premium.service;

import com.arcadia.premium.dto.CreateEmployeeRequest;
import com.arcadia.premium.dto.EmployeeDto;
import com.arcadia.premium.model.Employee;
import com.arcadia.premium.repository.EmployeeRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class EmployeeService {

    private final EmployeeRepository repository;

    public EmployeeService(EmployeeRepository repository) {
        this.repository = repository;
    }

    @Transactional
    public EmployeeDto create(CreateEmployeeRequest req) {
        if (repository.findByEmployeeId(req.getEmployeeId()).isPresent()) {
            throw new RuntimeException("Employee with ID " + req.getEmployeeId() + " already exists");
        }
        Employee entity = new Employee();
        applyFields(entity, req);
        return EmployeeDto.fromEntity(repository.save(entity));
    }

    public List<EmployeeDto> getAll() {
        return repository.findByActiveTrueOrderByNameAsc().stream()
                .map(EmployeeDto::fromEntity)
                .collect(Collectors.toList());
    }

    /** Every Employee ID, deactivated ones included, so the import preview can tell new rows from updates */
    public List<Map<String, Object>> allIds() {
        return repository.findAll().stream()
                .map(e -> Map.<String, Object>of("employeeId", e.getEmployeeId(), "active", e.isActive()))
                .collect(Collectors.toList());
    }

    public EmployeeDto getById(Long id) {
        Employee entity = repository.findById(id)
                .orElseThrow(() -> new RuntimeException("Employee not found: " + id));
        return EmployeeDto.fromEntity(entity);
    }

    @Transactional
    public EmployeeDto update(Long id, CreateEmployeeRequest req) {
        Employee entity = repository.findById(id)
                .orElseThrow(() -> new RuntimeException("Employee not found: " + id));
        applyFields(entity, req);
        return EmployeeDto.fromEntity(repository.save(entity));
    }

    @Transactional
    public void deactivate(Long id) {
        Employee entity = repository.findById(id)
                .orElseThrow(() -> new RuntimeException("Employee not found: " + id));
        entity.setActive(false);
        repository.save(entity);
    }

    /**
     * Excel import: rows are matched on Employee ID. New IDs are added; existing ones (inactive included, which come back
     * active) are updated, and a blank cell keeps the value already saved. All rows go in together or none do.
     */
    @Transactional
    public Map<String, Object> importAll(List<CreateEmployeeRequest> rows) {
        if (rows == null || rows.isEmpty()) throw new RuntimeException("The file has no employee rows");
        Set<String> seen = new HashSet<>();
        List<String> errors = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            CreateEmployeeRequest r = rows.get(i);
            String id = blankToNull(r.getEmployeeId());
            if (id == null) errors.add("Row " + (i + 1) + ": Employee ID is missing");
            else if (!seen.add(id.toLowerCase())) errors.add("Row " + (i + 1) + ": Employee ID " + id + " appears more than once");
            else if (blankToNull(r.getName()) == null && repository.findByEmployeeId(id).isEmpty())
                errors.add("Row " + (i + 1) + ": Name is missing for new employee " + id);
        }
        if (!errors.isEmpty()) throw new RuntimeException(String.join("; ", errors.subList(0, Math.min(10, errors.size())))
                + (errors.size() > 10 ? " … and " + (errors.size() - 10) + " more" : ""));
        int created = 0, updated = 0;
        for (CreateEmployeeRequest r : rows) {
            String id = r.getEmployeeId().trim();
            Optional<Employee> existing = repository.findByEmployeeId(id);
            Employee e = existing.orElseGet(Employee::new);
            e.setEmployeeId(id);
            if (blankToNull(r.getName()) != null) e.setName(r.getName().trim());
            if (blankToNull(r.getDesignation()) != null) e.setDesignation(r.getDesignation().trim());
            if (blankToNull(r.getDepartment()) != null) e.setDepartment(r.getDepartment().trim());
            if (r.getDateOfJoining() != null) e.setDateOfJoining(r.getDateOfJoining());
            if (blankToNull(r.getPanNo()) != null) e.setPanNo(r.getPanNo().trim().toUpperCase());
            if (blankToNull(r.getEmail()) != null) e.setEmail(r.getEmail().trim());
            if (blankToNull(r.getPhone()) != null) e.setPhone(r.getPhone().trim());
            if (r.getBasicSalary() != null) e.setBasicSalary(r.getBasicSalary());
            if (r.getHra() != null) e.setHra(r.getHra());
            if (r.getSpecialAllowances() != null) e.setSpecialAllowances(r.getSpecialAllowances());
            if (r.getPfPercentage() != null) e.setPfPercentage(r.getPfPercentage());
            if (r.getEsiPercentage() != null) e.setEsiPercentage(r.getEsiPercentage());
            if (r.getProfessionalTax() != null) e.setProfessionalTax(r.getProfessionalTax());
            if (existing.isEmpty()) {   // same as the Add Employee form: blank salary parts start at 0
                if (e.getBasicSalary() == null) e.setBasicSalary(BigDecimal.ZERO);
                if (e.getHra() == null) e.setHra(BigDecimal.ZERO);
                if (e.getSpecialAllowances() == null) e.setSpecialAllowances(BigDecimal.ZERO);
                if (e.getPfPercentage() == null) e.setPfPercentage(BigDecimal.ZERO);
                if (e.getEsiPercentage() == null) e.setEsiPercentage(BigDecimal.ZERO);
                if (e.getProfessionalTax() == null) e.setProfessionalTax(BigDecimal.ZERO);
            }
            e.setActive(true);
            repository.save(e);
            if (existing.isPresent()) updated++; else created++;
        }
        return Map.of("created", created, "updated", updated);
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    private void applyFields(Employee entity, CreateEmployeeRequest req) {
        entity.setEmployeeId(req.getEmployeeId());
        entity.setName(req.getName());
        entity.setDesignation(req.getDesignation());
        entity.setDepartment(req.getDepartment());
        entity.setDateOfJoining(req.getDateOfJoining());
        entity.setPanNo(req.getPanNo());
        entity.setEmail(req.getEmail());
        entity.setPhone(req.getPhone());
        entity.setBasicSalary(req.getBasicSalary());
        entity.setHra(req.getHra());
        entity.setSpecialAllowances(req.getSpecialAllowances());
        entity.setPfPercentage(req.getPfPercentage());
        entity.setEsiPercentage(req.getEsiPercentage());
        entity.setProfessionalTax(req.getProfessionalTax());
        entity.setActive(req.isActive());
    }
}

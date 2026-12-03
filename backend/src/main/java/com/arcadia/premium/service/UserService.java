package com.arcadia.premium.service;

import com.arcadia.premium.dto.*;
import com.arcadia.premium.model.Role;
import com.arcadia.premium.model.User;
import com.arcadia.premium.repository.RoleRepository;
import com.arcadia.premium.repository.UserRepository;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.Optional;

@Service
public class UserService {

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final PasswordEncoder passwordEncoder;

    public UserService(UserRepository userRepository, RoleRepository roleRepository,
                       PasswordEncoder passwordEncoder) {
        this.userRepository = userRepository;
        this.roleRepository = roleRepository;
        this.passwordEncoder = passwordEncoder;
    }

    public List<UserDto> getAllUsers() {
        return userRepository.findAll().stream()
                .map(UserDto::fromEntity)
                .collect(Collectors.toList());
    }

    /** Returns a lightweight user list (strips sensitive fields like allowedPages, phone). */
    public List<UserDto> getAllUsersBasic() {
        return userRepository.findAll().stream()
                .map(UserDto::basicFromEntity)
                .collect(Collectors.toList());
    }

    public UserDto getUserById(Long id) {
        return userRepository.findById(id)
                .map(UserDto::fromEntity)
                .orElseThrow(() -> new RuntimeException("User not found with id: " + id));
    }

    public UserDto getUserByEmail(String email) {
        return userRepository.findByEmail(email)
                .map(UserDto::fromEntity)
                .orElseThrow(() -> new RuntimeException("User not found: " + email));
    }

    @Transactional
    public UserDto createUser(CreateUserRequest request) {
        if (userRepository.existsByEmail(request.getEmail())) {
            throw new RuntimeException("Email already in use: " + request.getEmail());
        }

        Role role = roleRepository.findById(request.getRoleId())
                .orElseThrow(() -> new RuntimeException("Role not found with id: " + request.getRoleId()));

        // Block assigning ADMIN role during creation
        if ("ADMIN".equalsIgnoreCase(role.getName())) {
            throw new RuntimeException("ADMIN role cannot be assigned during user creation.");
        }

        User user = new User();
        user.setFirstName(request.getFirstName());
        user.setLastName(request.getLastName());
        user.setEmail(request.getEmail());
        user.setPassword(passwordEncoder.encode(request.getPassword()));
        user.setPhone(request.getPhone());
        user.setRole(role);
        user.setActive(true);

        return UserDto.fromEntity(userRepository.save(user));
    }

    @Transactional
    public UserDto updateUser(Long id, UpdateUserRequest request) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found with id: " + id));

        if (request.getFirstName() != null) user.setFirstName(request.getFirstName());
        if (request.getLastName() != null) user.setLastName(request.getLastName());
        if (request.getEmail() != null) user.setEmail(request.getEmail());
        if (request.getPhone() != null) user.setPhone(request.getPhone());
        if (request.getActive() != null) user.setActive(request.getActive());
        if (request.getRoleId() != null) {
            Role role = roleRepository.findById(request.getRoleId())
                    .orElseThrow(() -> new RuntimeException("Role not found with id: " + request.getRoleId()));
            boolean wasAdmin = user.getRole() != null && "ADMIN".equals(user.getRole().getName());
            if (wasAdmin && !"ADMIN".equals(role.getName())) {
                if ("admin@arcadiapremium.com".equalsIgnoreCase(user.getEmail())) {
                    throw new RuntimeException("The built-in admin account must keep the ADMIN role.");
                }
                long admins = userRepository.findAll().stream()
                        .filter(u -> u.getRole() != null && "ADMIN".equals(u.getRole().getName())).count();
                if (admins <= 1) throw new RuntimeException("This is the only ADMIN user, so its role can't be changed.");
            }
            user.setRole(role);
        }
        if (request.getAllowedPages() != null) {
            user.setAllowedPages(request.getAllowedPages());
        }
        if (request.getViewOnlyPages() != null) {
            user.setViewOnlyPages(request.getViewOnlyPages());
        }
        if (request.getDownloadEnabled() != null) {
            user.setDownloadEnabled(request.getDownloadEnabled());
        }

        return UserDto.fromEntity(userRepository.save(user));
    }

    @Transactional
    public UserDto updatePageAccess(Long id, Set<String> allowedPages, Set<String> viewOnlyPages,
                                     Boolean downloadEnabled, Set<String> allowedProjects) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found with id: " + id));
        user.setAllowedPages(allowedPages != null ? allowedPages : new HashSet<>());
        user.setViewOnlyPages(viewOnlyPages != null ? viewOnlyPages : new HashSet<>());
        if (downloadEnabled != null) {
            user.setDownloadEnabled(downloadEnabled);
        }
        if (allowedProjects != null) {
            user.setAllowedProjects(allowedProjects);
        }
        return UserDto.fromEntity(userRepository.save(user));
    }

    @Transactional
    public void deleteUser(Long id) {
        if (!userRepository.existsById(id)) {
            throw new RuntimeException("User not found with id: " + id);
        }
        userRepository.deleteById(id);
    }

    @Transactional
    public void changePassword(String email, String newPassword) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("User not found: " + email));
        user.setPassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);
    }

    @Transactional
    public void changePasswordById(Long userId, String newPassword) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("User not found with id: " + userId));
        user.setPassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);
    }

    /**
     * Generates a random temporary password, saves it hashed, and marks the user
     * as needing to change their password on next login.
     */
    @Transactional
    public String generateTempPassword(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("No account found with this email address."));
        if (!user.isActive()) {
            throw new RuntimeException("This account is deactivated. Please contact your administrator.");
        }

        String tempPassword = generateRandomPassword(8);
        user.setPassword(passwordEncoder.encode(tempPassword));
        user.setMustChangePassword(true);
        userRepository.save(user);
        return tempPassword;
    }

    /**
     * Clears the mustChangePassword flag after user sets a new password.
     */
    @Transactional
    public void clearMustChangePassword(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("User not found: " + email));
        user.setMustChangePassword(false);
        userRepository.save(user);
    }

    /**
     * Returns the raw User entity (for checking mustChangePassword flag in login).
     */
    public User findRawUserByEmail(String email) {
        return userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("User not found: " + email));
    }

    /** Lightweight user list for permission pickers — active users only */
    public List<SimpleUserDto> getSimpleUserList() {
        return userRepository.findAll().stream()
                .filter(User::isActive)
                .map(u -> new SimpleUserDto(u.getId(), u.getEmail(), u.getFirstName(), u.getLastName()))
                .sorted(Comparator.comparing(SimpleUserDto::getFirstName))
                .collect(Collectors.toList());
    }

    private String generateRandomPassword(int length) {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
        SecureRandom random = new SecureRandom();
        StringBuilder sb = new StringBuilder(length);
        for (int i = 0; i < length; i++) {
            sb.append(chars.charAt(random.nextInt(chars.length())));
        }
        return sb.toString();
    }
}

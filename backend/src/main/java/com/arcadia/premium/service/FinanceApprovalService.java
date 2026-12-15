package com.arcadia.premium.service;

import com.arcadia.premium.model.*;
import com.arcadia.premium.repository.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import jakarta.annotation.PreDestroy;
import jakarta.mail.internet.MimeMessage;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import com.arcadia.premium.model.FinanceVendorOption;
import com.arcadia.premium.repository.FinanceVendorOptionRepository;
import org.springframework.beans.factory.annotation.Autowired;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Collectors;

/**
 * Finance Payments Vs Approvals: anyone raises a payment request, every partner approves it in parallel from their
 * own login, and the accounts team records the money paid (in parts if needed). A rejected request can't be paid.
 * Each payment remembers how many partners had approved by the day it was paid, for the "paid without full
 * approval" reports.
 */
@Service
public class FinanceApprovalService {

    private static final Logger log = LoggerFactory.getLogger(FinanceApprovalService.class);
    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter DMY = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final DateTimeFormatter DMY_HM = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm");
    public static final String PARTNER = "PARTNER", ACCOUNTS = "ACCOUNTS";
    public static final String PENDING = "PENDING", APPROVED = "APPROVED", REJECTED = "REJECTED", QUERY = "QUERY", WITHDRAWN = "WITHDRAWN", CANCELLED = "CANCELLED";
    /** Cancelled requests (and the older "withdrawn" ones) stay on record but are left out of every total */
    public static boolean isCancelled(FinanceRequest r) { return CANCELLED.equals(r.getStatus()) || WITHDRAWN.equals(r.getStatus()); }
    /** First-run contents of the Type list; after that it's managed on the page (🏷 Types). "Other" is always last. */
    private static final List<String> DEFAULT_TYPES = List.of("Vendor payment", "Contractor bill", "Advance", "Salary / wages",
            "Petty cash / site expense", "Refund to customer", "Office Expenses", "Partner Expenses / Withdrawal",
            "Labourers Payment", "Loans Given", "Loans Returned");
    public static final String OTHER = "Other";
    /** Suggestions for Vendor type; anything else can be typed and is then suggested next time */
    public static final List<String> VENDOR_TYPES = List.of("Iron / Steel", "Cement", "Sand", "Bricks / Blocks", "Aggregate / Metal",
            "Labour", "Sub Contractor", "Electrical", "Plumbing", "Tiles / Granite", "Paint", "Wood / Carpentry", "Hardware",
            "Machinery / Equipment rent", "Transport", "Services / Consultant");
    private static final int VENDOR_TYPE_MAX = 60;
    public static final String TYPES_PAGE_KEY = "FINANCE_APPROVAL_TYPES";
    private static final int TYPE_MAX = 40;
    public static final List<String> MODES = List.of("Bank transfer (NEFT/RTGS)", "Cheque", "UPI", "Cash");
    private static final long MAX_FILE_BYTES = 15L * 1024 * 1024;
    private static final Set<String> FILE_TYPES = Set.of(".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".xlsx", ".xls", ".doc", ".docx");

    private final FinanceRequestRepository requests;
    @Autowired
    private FinanceVendorOptionRepository vendorOptions;
    @Autowired
    private FinanceFlowService flow;
    private final FinanceApprovalRepository approvals;
    private final FinancePaymentRepository payments;
    private final FinanceRequestEventRepository events;
    private final FinanceApprovalMemberRepository members;
    private final UserRepository users;
    private final FinanceRequestTypeRepository types;
    private final com.arcadia.premium.security.PageAccessChecker pageAccess;
    private final JavaMailSender mailSender;
    private final WhatsAppService whatsApp;
    private final ExecutorService mailer = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "finance-mail");
        t.setDaemon(true);
        return t;
    });

    private static final int WA_WAIT_SECONDS = 15;
    private final ExecutorService whatsAppPool = Executors.newFixedThreadPool(3, r -> {
        Thread t = new Thread(r, "finance-whatsapp");
        t.setDaemon(true);
        return t;
    });

    @Value("${spring.mail.username:noreply@arcadiapremium.com}")
    private String fromAddress;
    @Value("${app.finance-approvals.storage-dir:./data/finance-files}")
    private String storageDir;
    @Value("${app.finance-approvals.site-url:https://arcadiapremium.duckdns.org}")
    private String siteUrl;

    public FinanceApprovalService(FinanceRequestRepository requests, FinanceApprovalRepository approvals,
                                  FinancePaymentRepository payments, FinanceRequestEventRepository events,
                                  FinanceApprovalMemberRepository members, UserRepository users, JavaMailSender mailSender,
                                  WhatsAppService whatsApp, FinanceRequestTypeRepository types,
                                  com.arcadia.premium.security.PageAccessChecker pageAccess) {
        this.requests = requests;
        this.approvals = approvals;
        this.payments = payments;
        this.events = events;
        this.members = members;
        this.users = users;
        this.mailSender = mailSender;
        this.whatsApp = whatsApp;
        this.types = types;
        this.pageAccess = pageAccess;
    }

    @PreDestroy
    void stop() { mailer.shutdown(); whatsAppPool.shutdown(); }

    // ---------------------------------------------------------------- who is who

    public static boolean isAdmin(Authentication auth) {
        return auth != null && auth.getAuthorities().stream().map(GrantedAuthority::getAuthority).anyMatch("ROLE_ADMIN"::equals);
    }

    private Optional<User> userOf(Authentication auth) {
        return auth == null ? Optional.empty() : users.findByEmail(auth.getName());
    }

    /** The member row (partner or accounts) of the signed-in user, if any */
    public Optional<FinanceApprovalMember> memberOf(Authentication auth, String role) {
        Optional<User> u = userOf(auth);
        if (u.isEmpty()) return Optional.empty();
        return members.findByRoleOrderBySortOrderAscIdAsc(role).stream().filter(m -> m.getUserId().equals(u.get().getId())).findFirst();
    }

    /** Used in @PreAuthorize: partners and accounts can always open the page */
    public boolean isMember(Authentication auth) {
        return memberOf(auth, PARTNER).isPresent() || memberOf(auth, ACCOUNTS).isPresent();
    }

    /** Partners, accounts and admins see every request; everyone else only the ones they raised */
    public boolean seesAll(Authentication auth) {
        return isAdmin(auth) || isMember(auth);
    }

    /** Admins, and anyone given "Finance Approval Types" in User Access Config, can change the Type list */
    public boolean canManageTypes(Authentication auth) {
        return isAdmin(auth) || pageAccess.hasAccess(auth, TYPES_PAGE_KEY);
    }

    public boolean canPay(Authentication auth) {
        return isAdmin(auth) || memberOf(auth, ACCOUNTS).isPresent();
    }

    private String nameOf(Authentication auth) {
        return userOf(auth).map(u -> (u.getFirstName() + " " + Optional.ofNullable(u.getLastName()).orElse("")).trim()).orElse(auth.getName());
    }

    public String displayNameOf(Authentication auth) {
        return memberOf(auth, PARTNER).or(() -> memberOf(auth, ACCOUNTS)).map(FinanceApprovalMember::getDisplayName).orElseGet(() -> nameOf(auth));
    }

    // ---------------------------------------------------------------- reading

    public Map<String, Object> me(Authentication auth) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("admin", isAdmin(auth));
        m.put("partnerUserId", memberOf(auth, PARTNER).map(FinanceApprovalMember::getUserId).orElse(null));
        m.put("accounts", memberOf(auth, ACCOUNTS).isPresent());
        m.put("seesAll", seesAll(auth));
        m.put("canPay", canPay(auth));
        m.put("email", auth.getName());
        m.put("canManageTypes", canManageTypes(auth));
        m.put("types", activeTypes());
        m.put("modes", MODES);
        m.put("vendorTypes", vendorTypes());
        m.put("vendors", vendors());
        m.put("members", memberList());
        return m;
    }

    public List<Map<String, Object>> memberList() {
        Map<Long, User> byId = users.findAllById(members.findAll().stream().map(FinanceApprovalMember::getUserId).toList())
                .stream().collect(Collectors.toMap(User::getId, u -> u));
        return members.findAllByOrderByRoleAscSortOrderAscIdAsc().stream().map(m -> {
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("id", m.getId());
            x.put("userId", m.getUserId());
            x.put("displayName", m.getDisplayName());
            x.put("role", m.getRole());
            User u = byId.get(m.getUserId());
            x.put("email", u == null ? null : u.getEmail());
            return x;
        }).toList();
    }

    public List<Map<String, Object>> list(Authentication auth) {
        List<FinanceRequest> rs = seesAll(auth) ? requests.findAllByOrderByRaisedAtDesc()
                : requests.findByRaisedByEmailOrderByRaisedAtDesc(auth.getName());
        List<Long> ids = rs.stream().map(FinanceRequest::getId).toList();
        Map<Long, List<FinanceApproval>> ap = ids.isEmpty() ? Map.of() : approvals.findByRequestIdIn(ids).stream()
                .sorted(Comparator.comparing(FinanceApproval::getId)).collect(Collectors.groupingBy(FinanceApproval::getRequestId));
        Map<Long, List<FinancePayment>> pay = ids.isEmpty() ? Map.of() : payments.findByRequestIdIn(ids).stream()
                .sorted(Comparator.comparing(FinancePayment::getPaidOn).thenComparing(FinancePayment::getId))
                .collect(Collectors.groupingBy(FinancePayment::getRequestId));
        Map<Long, List<Map<String, Object>>> inv = flow.linksOf(ids);
        return rs.stream().map(r -> dto(r, ap.getOrDefault(r.getId(), List.of()), pay.getOrDefault(r.getId(), List.of()),
                inv.getOrDefault(r.getId(), List.of()))).toList();
    }

    public Map<String, Object> get(Long id, Authentication auth) {
        FinanceRequest r = visible(id, auth);
        Map<String, Object> d = dto(r, approvals.findByRequestIdOrderByIdAsc(id), payments.findByRequestIdOrderByPaidOnAscIdAsc(id),
                flow.linksOf(List.of(id)).getOrDefault(id, List.of()));
        d.put("events", events.findByRequestIdOrderByEventAtAscIdAsc(id).stream().map(e -> Map.of(
                "at", e.getEventAt(), "by", Optional.ofNullable(e.getByName()).orElse(""),
                "kind", Optional.ofNullable(e.getKind()).orElse(""), "text", Optional.ofNullable(e.getText()).orElse(""))).toList());
        return d;
    }

    private FinanceRequest visible(Long id, Authentication auth) {
        FinanceRequest r = requests.findById(id).orElseThrow(() -> new NoSuchElementException("Request not found"));
        if (!seesAll(auth) && !r.getRaisedByEmail().equalsIgnoreCase(auth.getName())) throw new NoSuchElementException("Request not found");
        return r;
    }

    private Map<String, Object> dto(FinanceRequest r, List<FinanceApproval> ap, List<FinancePayment> pay, List<Map<String, Object>> inv) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", r.getId());
        d.put("requestNo", r.getRequestNo());
        d.put("projectName", r.getProjectName());
        d.put("toProjectName", r.getToProjectName());
        d.put("cancelReason", r.getCancelReason());
        d.put("cancelledByName", r.getCancelledByName());
        d.put("type", r.getType());
        d.put("typeNotes", r.getTypeNotes());
        d.put("paidTo", r.getPaidTo());
        d.put("vendorType", r.getVendorType());
        d.put("billRemarks", r.getBillRemarks());
        d.put("advance", Boolean.TRUE.equals(r.getAdvance()));
        d.put("invoices", inv);
        d.put("amount", r.getAmount());
        d.put("paymentMode", r.getPaymentMode());
        d.put("neededBy", r.getNeededBy());
        d.put("purpose", r.getPurpose());
        d.put("urgent", Boolean.TRUE.equals(r.getUrgent()));
        d.put("raisedByEmail", r.getRaisedByEmail());
        d.put("raisedByName", r.getRaisedByName());
        d.put("raisedAt", r.getRaisedAt());
        d.put("status", r.getStatus());
        d.put("fullyApprovedAt", r.getFullyApprovedAt());
        d.put("closedAt", r.getClosedAt());
        d.put("attachmentName", r.getAttachmentName());
        d.put("approvals", ap.stream().map(a -> {
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("partnerUserId", a.getPartnerUserId());
            x.put("partnerName", a.getPartnerName());
            x.put("decision", a.getDecision());
            x.put("remarks", a.getRemarks());
            x.put("actedAt", a.getActedAt());
            return x;
        }).toList());
        d.put("payments", pay.stream().map(p -> {
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("id", p.getId());
            x.put("paidOn", p.getPaidOn());
            x.put("amount", p.getAmount());
            x.put("mode", p.getMode());
            x.put("reference", p.getReference());
            x.put("bankAccount", p.getBankAccount());
            x.put("approvalsAtPayment", p.getApprovalsAtPayment());
            x.put("partnersAtPayment", p.getPartnersAtPayment());
            x.put("recordedByName", p.getRecordedByName());
            x.put("recordedAt", p.getRecordedAt());
            return x;
        }).toList());
        BigDecimal paid = pay.stream().map(FinancePayment::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        d.put("paidAmount", paid);
        d.put("balance", r.getAmount().subtract(paid));
        return d;
    }

    // ---------------------------------------------------------------- type list

    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void seedTypes() {
        if (types.count() > 0) return;
        int i = 0;
        for (String n : DEFAULT_TYPES) types.save(newType(n, ++i));
        types.save(newType(OTHER, 1000));
        log.info("Seeded {} finance request types", DEFAULT_TYPES.size() + 1);
    }

    private static FinanceRequestType newType(String name, int order) {
        FinanceRequestType t = new FinanceRequestType();
        t.setName(name);
        t.setSortOrder(order);
        return t;
    }

    /** Names that can be picked when raising, in list order, with "Other" always last */
    public List<String> activeTypes() {
        List<String> out = new ArrayList<>(types.findAllByOrderBySortOrderAscIdAsc().stream()
                .filter(FinanceRequestType::isActive).map(FinanceRequestType::getName).filter(n -> !OTHER.equals(n)).toList());
        out.add(OTHER);
        return out;
    }

    public List<Map<String, Object>> typeList() {
        List<FinanceRequestType> all = new ArrayList<>(types.findAllByOrderBySortOrderAscIdAsc());
        all.sort(Comparator.comparing((FinanceRequestType t) -> OTHER.equals(t.getName())));
        return all.stream().map(t -> {
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("id", t.getId());
            x.put("name", t.getName());
            x.put("active", t.isActive());
            x.put("used", requests.countByType(t.getName()));
            x.put("locked", OTHER.equals(t.getName()));
            return x;
        }).toList();
    }

    private String typeName(Object o) {
        String n = str(o);
        if (n == null) throw new IllegalArgumentException("Enter the type name");
        n = n.replaceAll("\\s+", " ");
        if (n.length() > TYPE_MAX) throw new IllegalArgumentException("Keep the type name within " + TYPE_MAX + " letters");
        return n;
    }

    private FinanceRequestType editableType(Long id) {
        FinanceRequestType t = types.findById(id).orElseThrow(() -> new NoSuchElementException("Type not found"));
        if (OTHER.equals(t.getName())) throw new IllegalArgumentException("\"Other\" is built in and can't be changed");
        return t;
    }

    @Transactional
    public List<Map<String, Object>> addType(Map<String, Object> b, Authentication auth) {
        String name = typeName(b.get("name"));
        Optional<FinanceRequestType> same = types.findByNameIgnoreCase(name);
        if (same.isPresent()) {
            if (same.get().isActive()) throw new IllegalArgumentException("\"" + same.get().getName() + "\" is already in the list");
            same.get().setActive(true);   // adding a hidden type again just shows it
            types.save(same.get());
        } else {
            int last = types.findAllByOrderBySortOrderAscIdAsc().stream().filter(t -> !OTHER.equals(t.getName()))
                    .map(FinanceRequestType::getSortOrder).filter(Objects::nonNull).max(Integer::compare).orElse(0);
            types.save(newType(name, last + 1));
        }
        log.info("Finance request type '{}' added by {}", name, auth.getName());
        return typeList();
    }

    /** {"name": "...", "active": true|false}: renaming also renames it on requests already raised */
    @Transactional
    public List<Map<String, Object>> updateType(Long id, Map<String, Object> b, Authentication auth) {
        FinanceRequestType t = editableType(id);
        if (b.containsKey("name")) {
            String name = typeName(b.get("name"));
            if (!name.equals(t.getName())) {
                types.findByNameIgnoreCase(name).filter(o -> !o.getId().equals(id)).ifPresent(o -> {
                    throw new IllegalArgumentException("\"" + o.getName() + "\" is already in the list");
                });
                int moved = requests.renameType(t.getName(), name);
                log.info("Finance request type '{}' renamed to '{}' by {} ({} requests updated)", t.getName(), name, auth.getName(), moved);
                t.setName(name);
            }
        }
        if (b.get("active") instanceof Boolean a) t.setActive(a);
        types.save(t);
        return typeList();
    }

    /** {"ids": [...]} in the wanted order */
    @Transactional
    public List<Map<String, Object>> reorderTypes(List<?> ids) {
        int i = 0;
        for (Object o : ids) {
            Long id = Long.valueOf(String.valueOf(o));
            FinanceRequestType t = types.findById(id).orElseThrow(() -> new NoSuchElementException("Type not found"));
            t.setSortOrder(OTHER.equals(t.getName()) ? 1000 : ++i);
            types.save(t);
        }
        return typeList();
    }

    @Transactional
    public List<Map<String, Object>> deleteType(Long id, Authentication auth) {
        FinanceRequestType t = editableType(id);
        long used = requests.countByType(t.getName());
        if (used > 0) throw new IllegalArgumentException("\"" + t.getName() + "\" is used on " + used + " request(s), so it can only be hidden");
        types.delete(t);
        log.info("Finance request type '{}' deleted by {}", t.getName(), auth.getName());
        return typeList();
    }

    // ---------------------------------------------------------------- raising

    @Transactional
    public Map<String, Object> create(Map<String, Object> b, Authentication auth) {
        List<FinanceApprovalMember> partners = members.findByRoleOrderBySortOrderAscIdAsc(PARTNER);
        if (partners.isEmpty()) throw new IllegalArgumentException("No partners are set up yet. Ask the admin to add them under ⚙ Approvers.");
        FinanceRequest r = new FinanceRequest();
        apply(r, b);
        LocalDateTime now = LocalDateTime.now(IST);
        r.setRaisedByEmail(auth.getName());
        r.setRaisedByName(displayNameOf(auth));
        r.setRaisedAt(now);
        r.setStatus(PENDING);
        r = requests.save(r);
        r.setRequestNo(String.format("FA-%04d", r.getId()));
        // against vendor invoice(s), or an advance with no invoice
        boolean linked = flow.linkInvoices(r, b.get("invoiceIds"));
        r.setAdvance(!linked && Boolean.TRUE.equals(b.get("advance")));
        r = requests.save(r);
        for (FinanceApprovalMember p : partners) {
            FinanceApproval a = new FinanceApproval();
            a.setRequestId(r.getId());
            a.setPartnerUserId(p.getUserId());
            a.setPartnerName(p.getDisplayName());
            a.setDecision(PENDING);
            approvals.save(a);
        }
        event(r.getId(), r.getRaisedByName(), "RAISED", "Raised for " + inr(r.getAmount()) + " to " + r.getPaidTo());
        FinanceRequest saved = r;
        afterCommit(() -> mailNewRequest(saved, partners));
        return get(r.getId(), auth);
    }

    private List<String> vendorTypes() {
        Map<String, String> out = new LinkedHashMap<>();
        for (String v : VENDOR_TYPES) out.put(v.toLowerCase(), v);
        List<String> more = new ArrayList<>(requests.usedVendorTypes());
        vendorOptions.findByKindOrderByNameAsc(FinanceVendorOption.VENDOR_TYPE).forEach(o -> more.add(o.getName()));
        more.stream().sorted(String.CASE_INSENSITIVE_ORDER).forEach(v -> out.putIfAbsent(v.toLowerCase(), v));
        return new ArrayList<>(out.values());
    }

    /** Vendor / company names: added ones plus everyone paid before, each with its vendor type where known */
    private List<Map<String, Object>> vendors() {
        Map<String, Map<String, Object>> out = new TreeMap<>();
        for (FinanceVendorOption o : vendorOptions.findByKindOrderByNameAsc(FinanceVendorOption.VENDOR))
            out.put(o.getName().toLowerCase(), vendorRow(o.getName(), o.getVendorType()));
        for (Object[] row : requests.usedVendors()) {
            String name = (String) row[0], type = (String) row[1];
            if (name == null) continue;
            Map<String, Object> have = out.get(name.toLowerCase());
            if (have == null) out.put(name.toLowerCase(), vendorRow(name, type));
            else if (have.get("vendorType") == null && type != null) have.put("vendorType", type);
        }
        return new ArrayList<>(out.values());
    }

    private static Map<String, Object> vendorRow(String name, String type) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name); m.put("vendorType", type);
        return m;
    }

    /** "+ Add new vendor type" / "+ Add new vendor": {"kind": "VENDOR_TYPE"|"VENDOR", "name", "vendorType"} */
    @Transactional
    public Map<String, Object> addVendorOption(Map<String, Object> b, Authentication auth) {
        String kind = str(b.get("kind"));
        String name = str(b.get("name"));
        if (name != null) name = name.replaceAll("\\s+", " ");
        FinanceVendorOption o = new FinanceVendorOption();
        String added;
        if (FinanceVendorOption.VENDOR_TYPE.equals(kind)) {
            if (name == null) throw new IllegalArgumentException("Enter the vendor type");
            if (name.length() > VENDOR_TYPE_MAX) throw new IllegalArgumentException("Keep the vendor type within " + VENDOR_TYPE_MAX + " letters");
            String n = name;
            Optional<String> same = vendorTypes().stream().filter(v -> v.equalsIgnoreCase(n)).findFirst();
            added = same.orElse(name);
            if (same.isEmpty()) { o.setKind(kind); o.setName(name); }
        } else if (FinanceVendorOption.VENDOR.equals(kind)) {
            if (name == null) throw new IllegalArgumentException("Enter the vendor name / company name");
            if (name.length() > 200) throw new IllegalArgumentException("Vendor name is too long");
            String type = str(b.get("vendorType"));
            if (type == null) throw new IllegalArgumentException("Choose the vendor type first");
            if (type.length() > VENDOR_TYPE_MAX) throw new IllegalArgumentException("Vendor type is too long");
            String n = name;
            Optional<String> same = vendors().stream().map(v -> (String) v.get("name")).filter(v -> v.equalsIgnoreCase(n)).findFirst();
            added = same.orElse(name);
            if (same.isEmpty()) { o.setKind(kind); o.setName(name); o.setVendorType(type); }
        } else throw new IllegalArgumentException("Unknown kind");
        if (o.getKind() != null) {
            o.setCreatedBy(auth.getName());
            o.setCreatedAt(LocalDateTime.now(IST));
            vendorOptions.save(o);
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("added", added);
        res.put("vendorTypes", vendorTypes());
        res.put("vendors", vendors());
        return res;
    }

    private void apply(FinanceRequest r, Map<String, Object> b) {
        String type = str(b.get("type"));
        if (type == null || !activeTypes().contains(type)) throw new IllegalArgumentException("Choose the type of payment");
        String typeNotes = "Other".equals(type) ? str(b.get("typeNotes")) : null;
        if ("Other".equals(type) && typeNotes == null) throw new IllegalArgumentException("Type \"Other\": please write the reason in the notes");
        if (typeNotes != null && typeNotes.length() > 1000) throw new IllegalArgumentException("Notes are too long");
        String paidTo = str(b.get("paidTo"));
        if (paidTo == null) throw new IllegalArgumentException("Enter the vendor name / company name");
        if (paidTo.length() > 200) throw new IllegalArgumentException("Vendor name is too long");
        String vendorType = str(b.get("vendorType"));
        if (vendorType == null) throw new IllegalArgumentException("Choose the vendor type (Iron / Steel, Cement, Labour, Sub Contractor …)");
        if (vendorType.length() > VENDOR_TYPE_MAX) throw new IllegalArgumentException("Vendor type is too long");
        // a bill comes as a separate upload right after; without one, a remark is required
        String billRemarks = str(b.get("billRemarks"));
        boolean againstInvoice = b.get("invoiceIds") instanceof List<?> l && !l.isEmpty();
        if (!Boolean.TRUE.equals(b.get("withBill")) && !againstInvoice && billRemarks == null)
            throw new IllegalArgumentException("No bill attached: please enter the remarks");
        if (billRemarks != null && billRemarks.length() > 2000) throw new IllegalArgumentException("Remarks are too long");
        BigDecimal amt = money(b.get("amount"));
        if (amt == null || amt.signum() <= 0) throw new IllegalArgumentException("Enter an amount greater than 0");
        if (amt.compareTo(new BigDecimal("100000000000")) > 0) throw new IllegalArgumentException("Amount is too large");
        String purpose = str(b.get("purpose"));
        if (purpose == null) throw new IllegalArgumentException("Enter the purpose");
        if (purpose.length() > 2000) throw new IllegalArgumentException("Purpose is too long");
        String mode = str(b.get("paymentMode"));
        if (mode != null && !MODES.contains(mode)) throw new IllegalArgumentException("Unknown payment mode");
        String project = str(b.get("projectName"));
        if (project != null && project.length() > 120) throw new IllegalArgumentException("Project name is too long");
        String toProject = str(b.get("toProjectName"));
        if (toProject == null) throw new IllegalArgumentException("Choose the project the money is spent on (To project)");
        if (toProject.length() > 120) throw new IllegalArgumentException("To project name is too long");
        r.setType(type);
        r.setTypeNotes(typeNotes);
        r.setPaidTo(paidTo);
        r.setVendorType(vendorType);
        r.setBillRemarks(billRemarks);
        r.setAmount(amt);
        r.setPurpose(purpose);
        r.setPaymentMode(mode);
        r.setProjectName(project);
        r.setToProjectName(toProject);
        r.setUrgent(Boolean.TRUE.equals(b.get("urgent")));
        String nb = str(b.get("neededBy"));
        try { r.setNeededBy(nb == null ? null : LocalDate.parse(nb)); }
        catch (Exception e) { throw new IllegalArgumentException("Needed-by date is not valid"); }
    }

    /**
     * Requests are never deleted. Instead they are cancelled, with a reason, and stay on record (left out of all
     * totals). The admin can cancel any request; the requester can cancel their own while no partner has acted on it.
     * A request with payments recorded against it can't be cancelled, so paid money never drops out of the reports.
     */
    @Transactional
    public Map<String, Object> cancel(Long id, String reason, Authentication auth) {
        FinanceRequest r = visible(id, auth);
        boolean admin = isAdmin(auth);
        if (!admin && !r.getRaisedByEmail().equalsIgnoreCase(auth.getName())) throw new IllegalArgumentException("Only the person who raised it (or the admin) can cancel it");
        if (isCancelled(r)) throw new IllegalArgumentException(r.getRequestNo() + " is already cancelled");
        reason = reason == null ? "" : reason.trim();
        if (reason.isEmpty()) throw new IllegalArgumentException("Please give a reason for cancelling");
        if (reason.length() > 1000) throw new IllegalArgumentException("Reason is too long");
        if (!admin) {
            if (!PENDING.equals(r.getStatus())) throw new IllegalArgumentException("Only a pending request can be cancelled. Ask the admin.");
            if (approvals.findByRequestIdOrderByIdAsc(id).stream().anyMatch(a -> !PENDING.equals(a.getDecision())))
                throw new IllegalArgumentException("A partner has already acted on this request. Ask the admin to cancel it.");
        }
        if (!payments.findByRequestIdOrderByPaidOnAscIdAsc(id).isEmpty())
            throw new IllegalArgumentException("Money has been paid against " + r.getRequestNo() + ", so it can't be cancelled");
        String by = displayNameOf(auth);
        r.setStatus(CANCELLED);
        r.setClosedAt(LocalDateTime.now(IST));
        r.setCancelReason(reason);
        r.setCancelledByName(by);
        requests.save(r);
        event(id, by, "CANCELLED", "Cancelled: " + reason);
        log.info("Finance request {} ({} to {}) cancelled by {}", r.getRequestNo(), inr(r.getAmount()), r.getPaidTo(), auth.getName());
        return get(id, auth);
    }

    // ---------------------------------------------------------------- approving

    @Transactional
    public Map<String, Object> decide(Long id, String decision, String remarks, Authentication auth) {
        FinanceApprovalMember me = memberOf(auth, PARTNER).orElseThrow(() -> new IllegalArgumentException("Only partners can approve"));
        if (!Set.of(APPROVED, REJECTED, QUERY).contains(decision)) throw new IllegalArgumentException("Unknown decision");
        remarks = remarks == null ? null : remarks.trim();
        if (remarks != null && remarks.isEmpty()) remarks = null;
        if (remarks != null && remarks.length() > 1000) throw new IllegalArgumentException("Remarks are too long");
        if (!APPROVED.equals(decision) && remarks == null) throw new IllegalArgumentException(REJECTED.equals(decision) ? "Please give a reason for rejecting" : "Please type your question");
        FinanceRequest r = requests.findById(id).orElseThrow(() -> new NoSuchElementException("Request not found"));
        if (REJECTED.equals(r.getStatus())) throw new IllegalArgumentException(r.getRequestNo() + " is already rejected");
        if (isCancelled(r)) throw new IllegalArgumentException(r.getRequestNo() + " was cancelled");
        List<FinanceApproval> all = approvals.findByRequestIdOrderByIdAsc(id);
        FinanceApproval mine = all.stream().filter(a -> a.getPartnerUserId().equals(me.getUserId())).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("You are not an approver on " + r.getRequestNo()));
        if (APPROVED.equals(mine.getDecision()) || REJECTED.equals(mine.getDecision()))
            throw new IllegalArgumentException("You have already " + mine.getDecision().toLowerCase() + " " + r.getRequestNo());
        LocalDateTime now = LocalDateTime.now(IST);
        mine.setDecision(decision);
        mine.setRemarks(remarks);
        mine.setActedAt(now);
        approvals.save(mine);
        String verb = APPROVED.equals(decision) ? "Approved" : REJECTED.equals(decision) ? "Rejected" : "Asked a question";
        event(id, me.getDisplayName(), decision, verb + (remarks == null ? "" : ": " + remarks));

        String before = r.getStatus();
        if (all.stream().anyMatch(a -> REJECTED.equals(a.getDecision()))) {
            r.setStatus(REJECTED);
            r.setClosedAt(now);
        } else if (all.stream().allMatch(a -> APPROVED.equals(a.getDecision()))) {
            r.setStatus(APPROVED);
            r.setFullyApprovedAt(now);
            event(id, null, "FULLY_APPROVED", "Approved by all " + all.size() + " partners");
        } else if (all.stream().anyMatch(a -> QUERY.equals(a.getDecision()))) {
            r.setStatus(QUERY);
        } else {
            r.setStatus(PENDING);
        }
        requests.save(r);
        if (!r.getStatus().equals(before) || QUERY.equals(decision)) {
            String partner = me.getDisplayName();
            String why = remarks;
            afterCommit(() -> mailDecision(r, decision, partner, why));
        }
        return get(id, auth);
    }

    @Transactional
    public Map<String, Object> approveMany(List<Long> ids, Authentication auth) {
        int done = 0;
        List<String> skipped = new ArrayList<>();
        for (Long id : ids) {
            try { decide(id, APPROVED, null, auth); done++; }
            catch (RuntimeException e) { skipped.add(requests.findById(id).map(FinanceRequest::getRequestNo).orElse("#" + id) + ": " + e.getMessage()); }
        }
        return Map.of("approved", done, "skipped", skipped);
    }

    @Transactional
    public Map<String, Object> comment(Long id, String text, Authentication auth) {
        visible(id, auth);
        text = text == null ? "" : text.trim();
        if (text.isEmpty()) throw new IllegalArgumentException("Type a comment");
        if (text.length() > 1000) throw new IllegalArgumentException("Comment is too long");
        event(id, displayNameOf(auth), "COMMENT", text);
        return get(id, auth);
    }

    // ---------------------------------------------------------------- paying

    @Transactional
    public Map<String, Object> pay(Long id, Map<String, Object> b, Authentication auth) {
        if (!canPay(auth)) throw new IllegalArgumentException("Only the accounts team can record payments");
        FinanceRequest r = requests.findById(id).orElseThrow(() -> new NoSuchElementException("Request not found"));
        if (REJECTED.equals(r.getStatus())) throw new IllegalArgumentException(r.getRequestNo() + " was rejected by a partner. Do not pay.");
        if (isCancelled(r)) throw new IllegalArgumentException(r.getRequestNo() + " was cancelled");
        BigDecimal amt = money(b.get("amount"));
        if (amt == null || amt.signum() <= 0) throw new IllegalArgumentException("Enter the amount paid");
        BigDecimal paid = payments.findByRequestIdOrderByPaidOnAscIdAsc(id).stream().map(FinancePayment::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal balance = r.getAmount().subtract(paid);
        if (amt.compareTo(balance) > 0) throw new IllegalArgumentException("Only " + inr(balance) + " is left to pay on " + r.getRequestNo());
        LocalDate paidOn;
        try { paidOn = LocalDate.parse(Objects.requireNonNull(str(b.get("paidOn")))); }
        catch (Exception e) { throw new IllegalArgumentException("Enter the date it was paid"); }
        LocalDate raised = r.getRaisedAt().toLocalDate();
        if (paidOn.isBefore(raised)) throw new IllegalArgumentException("Paid date can't be before " + raised.format(DMY) + ", when the request was raised");
        if (paidOn.isAfter(LocalDate.now(IST))) throw new IllegalArgumentException("Paid date can't be in the future");
        String mode = str(b.get("mode"));
        if (mode == null) throw new IllegalArgumentException("Choose how it was paid");
        String ref = str(b.get("reference"));
        if (ref == null) throw new IllegalArgumentException("Enter the UTR / cheque / reference no");
        if (ref.length() > 100) throw new IllegalArgumentException("Reference is too long");
        String bank = str(b.get("bankAccount"));
        if (bank != null && bank.length() > 100) throw new IllegalArgumentException("Bank account is too long");

        // Approvals that were in place by the end of the day the money was paid
        List<FinanceApproval> all = approvals.findByRequestIdOrderByIdAsc(id);
        int approvedThen = (int) all.stream().filter(a -> APPROVED.equals(a.getDecision()) && a.getActedAt() != null
                && !a.getActedAt().toLocalDate().isAfter(paidOn)).count();
        FinancePayment p = new FinancePayment();
        p.setRequestId(id);
        p.setPaidOn(paidOn);
        p.setAmount(amt);
        p.setMode(mode.length() > 30 ? mode.substring(0, 30) : mode);
        p.setReference(ref);
        p.setBankAccount(bank);
        p.setApprovalsAtPayment(approvedThen);
        p.setPartnersAtPayment(all.size());
        p.setRecordedByEmail(auth.getName());
        p.setRecordedByName(displayNameOf(auth));
        p.setRecordedAt(LocalDateTime.now(IST));
        payments.save(p);
        boolean full = amt.compareTo(balance) == 0;
        event(id, p.getRecordedByName(), "PAID", (full && paid.signum() == 0 ? "Paid " : full ? "Paid the balance " : "Part paid ")
                + inr(amt) + " on " + paidOn.format(DMY) + " · " + mode + " · " + ref + " (" + approvedThen + " of " + all.size() + " approvals then)");
        return get(id, auth);
    }

    /** Admin: remove a payment entered by mistake (kept in the history) */
    @Transactional
    public Map<String, Object> deletePayment(Long id, Long paymentId, Authentication auth) {
        if (!isAdmin(auth)) throw new IllegalArgumentException("Only the admin can remove a payment");
        FinancePayment p = payments.findById(paymentId).filter(x -> x.getRequestId().equals(id))
                .orElseThrow(() -> new NoSuchElementException("Payment not found"));
        payments.delete(p);
        event(id, displayNameOf(auth), "PAYMENT_REMOVED", "Removed payment of " + inr(p.getAmount()) + " dated " + p.getPaidOn().format(DMY) + " (" + p.getReference() + ")");
        return get(id, auth);
    }

    // ---------------------------------------------------------------- attachment

    private Path root() throws IOException {
        Path p = Paths.get(storageDir).toAbsolutePath().normalize();
        Files.createDirectories(p);
        return p;
    }

    @Transactional
    public Map<String, Object> attach(Long id, MultipartFile file, Authentication auth) throws IOException {
        FinanceRequest r = visible(id, auth);
        if (!seesAll(auth) && !r.getRaisedByEmail().equalsIgnoreCase(auth.getName())) throw new IllegalArgumentException("Not allowed");
        if (isCancelled(r)) throw new IllegalArgumentException(r.getRequestNo() + " was cancelled");
        if (file == null || file.isEmpty()) throw new IllegalArgumentException("Choose a file");
        if (file.getSize() > MAX_FILE_BYTES) throw new IllegalArgumentException("File is too large (max 15 MB)");
        String original = Optional.ofNullable(file.getOriginalFilename()).orElse("file");
        String name = Paths.get(original).getFileName().toString();
        int dot = name.lastIndexOf('.');
        String ext = dot >= 0 ? name.substring(dot).toLowerCase() : "";
        if (!FILE_TYPES.contains(ext)) throw new IllegalArgumentException("Attach a PDF, photo, Excel or Word file");
        if (Files.getFileStore(root()).getUsableSpace() / (1024 * 1024) < 1000) throw new IllegalStateException("The server is low on disk space");
        String stored = UUID.randomUUID() + ext;
        Path f = root().resolve(stored).normalize();
        if (!f.startsWith(root())) throw new IllegalStateException("Invalid storage path");
        try (InputStream in = file.getInputStream()) { Files.copy(in, f, StandardCopyOption.REPLACE_EXISTING); }
        String old = r.getAttachmentFile();
        r.setAttachmentFile(stored);
        r.setAttachmentName(name.length() > 200 ? name.substring(name.length() - 200) : name);
        // The type comes from the extension, never from the browser, so a file can't be served as a web page
        r.setAttachmentType(switch (ext) {
            case ".pdf" -> "application/pdf";
            case ".jpg", ".jpeg" -> "image/jpeg";
            case ".png" -> "image/png";
            case ".webp" -> "image/webp";
            case ".heic" -> "image/heic";
            default -> "application/octet-stream";
        });
        requests.save(r);
        if (old != null) {
            Path o = root().resolve(old).normalize();
            if (o.startsWith(root())) Files.deleteIfExists(o);
        }
        event(id, displayNameOf(auth), "ATTACHMENT", "Attached " + r.getAttachmentName());
        return get(id, auth);
    }

    public record Attachment(Path path, String name, String type) {}

    public Attachment attachment(Long id, Authentication auth) throws IOException {
        FinanceRequest r = visible(id, auth);
        if (r.getAttachmentFile() == null) throw new NoSuchElementException("No attachment");
        Path f = root().resolve(r.getAttachmentFile()).normalize();
        if (!f.startsWith(root()) || !Files.exists(f)) throw new NoSuchElementException("Attachment file is missing");
        return new Attachment(f, r.getAttachmentName(), r.getAttachmentType());
    }

    // ---------------------------------------------------------------- approvers set-up (admin)

    @Transactional
    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> saveMembers(List<Map<String, Object>> list) {
        Map<String, Integer> order = new HashMap<>();
        List<FinanceApprovalMember> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Map<String, Object> m : list) {
            String role = String.valueOf(m.get("role")).toUpperCase();
            if (!PARTNER.equals(role) && !ACCOUNTS.equals(role)) throw new IllegalArgumentException("Role must be PARTNER or ACCOUNTS");
            Long userId = m.get("userId") instanceof Number n ? n.longValue() : null;
            if (userId == null || users.findById(userId).isEmpty()) throw new IllegalArgumentException("Choose a user for every row");
            if (!seen.add(role + userId)) throw new IllegalArgumentException("The same user is listed twice as " + role.toLowerCase());
            String name = str(m.get("displayName"));
            if (name == null) throw new IllegalArgumentException("Enter a display name for every row");
            FinanceApprovalMember x = new FinanceApprovalMember();
            x.setUserId(userId);
            x.setDisplayName(name.length() > 80 ? name.substring(0, 80) : name);
            x.setRole(role);
            x.setSortOrder(order.merge(role, 1, Integer::sum));
            out.add(x);
        }
        members.deleteAllInBatch();
        members.saveAll(out);
        return memberList();
    }

    // ---------------------------------------------------------------- helpers

    private void event(Long requestId, String by, String kind, String text) {
        FinanceRequestEvent e = new FinanceRequestEvent();
        e.setRequestId(requestId);
        e.setEventAt(LocalDateTime.now(IST));
        e.setByName(by);
        e.setKind(kind);
        e.setText(text);
        events.save(e);
    }

    private void afterCommit(Runnable r) {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override public void afterCommit() { mailer.submit(safe(r)); }
                    });
        } else {
            mailer.submit(safe(r));
        }
    }

    private static Runnable safe(Runnable r) {
        return () -> { try { r.run(); } catch (Exception e) { log.warn("Finance approval mail failed: {}", e.getMessage()); } };
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = String.valueOf(o).trim();
        return s.isEmpty() ? null : s;
    }

    private static BigDecimal money(Object o) {
        if (o == null) return null;
        try { return new BigDecimal(String.valueOf(o).replace(",", "").trim()).setScale(2, RoundingMode.HALF_UP); }
        catch (NumberFormatException e) { return null; }
    }

    /** ₹ 1,00,000 — Indian grouping (Java's own en-IN format groups in thousands) */
    static String inr(BigDecimal v) {
        BigDecimal a = v.abs().setScale(2, RoundingMode.HALF_UP);
        String whole = a.toBigInteger().toString();
        String paise = a.remainder(BigDecimal.ONE).movePointRight(2).toBigInteger().toString();
        StringBuilder sb = new StringBuilder();
        int n = whole.length();
        for (int i = 0; i < n; i++) {
            int rest = n - i - 1; // digits still to come
            sb.append(whole.charAt(i));
            if (rest == 3 || (rest > 3 && (rest - 3) % 2 == 0)) sb.append(',');
        }
        return (v.signum() < 0 ? "-₹ " : "₹ ") + sb + ("0".equals(paise) ? "" : "." + (paise.length() == 1 ? "0" + paise : paise));
    }

    private static String esc(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    // ---------------------------------------------------------------- mails

    private String pageUrl() { return siteUrl + "/activities/finance-approvals"; }

    private Optional<String> emailOf(Long userId) {
        return users.findById(userId).filter(User::isActive).map(User::getEmail);
    }

    private List<String> accountsEmails() {
        return members.findByRoleOrderBySortOrderAscIdAsc(ACCOUNTS).stream().map(m -> emailOf(m.getUserId())).flatMap(Optional::stream).toList();
    }

    private String card(FinanceRequest r) {
        return "<table style='border-collapse:collapse;font-size:14px'>"
                + row("Request", "<b>" + esc(r.getRequestNo()) + "</b>" + (Boolean.TRUE.equals(r.getUrgent()) ? " <span style='color:#b91c1c'>(Urgent)</span>" : ""))
                + row("Vendor", esc(r.getPaidTo()) + (r.getVendorType() == null ? "" : " (" + esc(r.getVendorType()) + ")")) + row("Amount", "<b>" + inr(r.getAmount()) + "</b>")
                + row("Payment type", esc(r.getType()) + (r.getTypeNotes() == null ? "" : " – " + esc(r.getTypeNotes()))) + row("Purpose", esc(r.getPurpose()))
                + (r.getBillRemarks() == null ? "" : row("No bill – remarks", esc(r.getBillRemarks())))
                + (r.getProjectName() == null ? "" : row("From project", esc(r.getProjectName())))
                + (r.getToProjectName() == null ? "" : row("To project", "<b>" + esc(r.getToProjectName()) + "</b>"))
                + row("Raised by", esc(r.getRaisedByName()) + " on " + r.getRaisedAt().format(DMY_HM)) + "</table>";
    }

    private static String row(String k, String v) {
        return "<tr><td style='padding:3px 12px 3px 0;color:#6b7280'>" + k + "</td><td style='padding:3px 0'>" + v + "</td></tr>";
    }

    private String button(String label) {
        return "<p style='margin:18px 0'><a href='" + pageUrl() + "' style='background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600'>"
                + label + "</a></p>";
    }

    private void mailNewRequest(FinanceRequest r, List<FinanceApprovalMember> partners) {
        String subject = (Boolean.TRUE.equals(r.getUrgent()) ? "URGENT: " : "") + "Approval needed: " + r.getRequestNo() + " · " + inr(r.getAmount()) + " to " + r.getPaidTo();
        for (FinanceApprovalMember p : partners) {
            emailOf(p.getUserId()).ifPresent(to -> send(to, subject,
                    "<p>Dear " + esc(p.getDisplayName()) + ",</p><p>A new payment request needs your approval.</p>" + card(r) + button("Open and approve →")));
        }
    }

    /**
     * WhatsApp ping to every partner whose user profile has a phone number; mail still carries the full details.
     * Called by the controller once the new request is committed, so the raiser can be told who got it. Each partner
     * comes back as {name, status: SENT | FAILED | NO_PHONE | OFF | PENDING, error?}. Gives up waiting after
     * WA_WAIT_SECONDS so a slow WhatsApp API can't hold the submit; whatever is still going on finishes in the background.
     */
    public List<Map<String, String>> whatsAppNewRequest(Long requestId) {
        FinanceRequest r = requests.findById(requestId).orElseThrow();
        List<FinanceApprovalMember> partners = members.findByRoleOrderBySortOrderAscIdAsc(PARTNER);
        List<Map<String, String>> out = new ArrayList<>();
        if (!whatsApp.isConfigured()) {
            log.info("WhatsApp not configured; no WhatsApp for {}", r.getRequestNo());
            partners.forEach(p -> out.add(Map.of("name", p.getDisplayName(), "status", "OFF")));
            return out;
        }
        String text = (Boolean.TRUE.equals(r.getUrgent()) ? "🔴 *URGENT* – " : "") + "*Approval needed: " + r.getRequestNo() + "*\n"
                + "Amount: *" + inr(r.getAmount()) + "*\n"
                + "Vendor: " + r.getPaidTo() + (r.getVendorType() == null ? "" : " (" + r.getVendorType() + ")") + "\n"
                + "Payment type: " + r.getType() + (r.getTypeNotes() == null ? "" : " – " + r.getTypeNotes()) + "\n"
                + (r.getProjectName() == null ? "" : "From project: " + r.getProjectName() + "\n")
                + (r.getToProjectName() == null ? "" : "To project: *" + r.getToProjectName() + "*\n")
                + "Purpose: " + r.getPurpose() + "\n"
                + (r.getBillRemarks() == null ? "" : "No bill – remarks: " + r.getBillRemarks() + "\n")
                + "Raised by: " + r.getRaisedByName() + " on " + r.getRaisedAt().format(DMY_HM) + "\n\n"
                + "Open and approve: " + pageUrl();
        Map<String, CompletableFuture<Map<String, Object>>> sends = new LinkedHashMap<>();
        for (FinanceApprovalMember p : partners) {
            Optional<String> phone = users.findById(p.getUserId()).filter(User::isActive).map(User::getPhone).map(FinanceApprovalService::waNumber);
            if (phone.isEmpty()) {
                log.info("No phone number for partner {}; no WhatsApp for {}", p.getDisplayName(), r.getRequestNo());
                sends.put(p.getDisplayName(), null);
            } else {
                sends.put(p.getDisplayName(), CompletableFuture.supplyAsync(
                        () -> whatsApp.sendTextMessage(phone.get(), "Dear " + p.getDisplayName() + ",\n" + text), whatsAppPool));
            }
        }
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(WA_WAIT_SECONDS);
        List<String> sent = new ArrayList<>(), notSent = new ArrayList<>();
        sends.forEach((name, f) -> {
            Map<String, String> x = new LinkedHashMap<>();
            x.put("name", name);
            if (f == null) {
                x.put("status", "NO_PHONE");
                notSent.add(name + " (no phone number)");
            } else {
                try {
                    Map<String, Object> res = f.get(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
                    boolean ok = Boolean.TRUE.equals(res.get("success"));
                    x.put("status", ok ? "SENT" : "FAILED");
                    if (ok) sent.add(name);
                    else { x.put("error", String.valueOf(res.get("error"))); notSent.add(name + " (failed)"); }
                    log.info("Finance WhatsApp {} to {}: {}", r.getRequestNo(), name, ok ? "sent" : res.get("error"));
                } catch (TimeoutException e) {
                    x.put("status", "PENDING");
                    sent.add(name + " (still sending)");
                } catch (Exception e) {
                    x.put("status", "FAILED");
                    x.put("error", e.getMessage());
                    notSent.add(name + " (failed)");
                }
            }
            out.add(x);
        });
        if (!partners.isEmpty()) {
            event(r.getId(), "System", "WHATSAPP", (sent.isEmpty() ? "" : "WhatsApp sent to " + String.join(", ", sent))
                    + (sent.isEmpty() || notSent.isEmpty() ? "" : "; ") + (notSent.isEmpty() ? "" : "No WhatsApp: " + String.join(", ", notSent)));
        }
        return out;
    }

    /** Digits only with country code, as the WhatsApp Cloud API wants; bare 10-digit numbers are taken as Indian. */
    static String waNumber(String phone) {
        String d = phone == null ? "" : phone.replaceAll("[^0-9]", "");
        if (d.length() == 11 && d.startsWith("0")) d = d.substring(1);
        if (d.length() == 10) d = "91" + d;
        return d.length() < 11 ? null : d;
    }

    private void mailDecision(FinanceRequest r, String decision, String partner, String remarks) {
        Set<String> to = new LinkedHashSet<>();
        users.findByEmail(r.getRaisedByEmail()).filter(User::isActive).ifPresent(u -> to.add(u.getEmail()));
        String subject, intro;
        if (REJECTED.equals(decision)) {
            to.addAll(accountsEmails());
            subject = "Rejected – do not pay: " + r.getRequestNo() + " · " + inr(r.getAmount()) + " to " + r.getPaidTo();
            intro = "<p><b style='color:#b91c1c'>" + esc(partner) + " rejected this request.</b> Accounts must not pay it.</p><p>Reason: " + esc(remarks) + "</p>";
        } else if (QUERY.equals(decision)) {
            subject = "Question on " + r.getRequestNo() + " from " + partner;
            intro = "<p>" + esc(partner) + " asked: <b>" + esc(remarks) + "</b></p><p>Please reply in the request's comments.</p>";
        } else {
            to.addAll(accountsEmails());
            subject = "Fully approved: " + r.getRequestNo() + " · " + inr(r.getAmount()) + " to " + r.getPaidTo();
            intro = "<p><b style='color:#15803d'>All partners have approved this request.</b></p>";
        }
        for (String t : to) send(t, subject, intro + card(r) + button("Open request →"));
    }

    /** Every day at 9 AM, Sundays included: each partner gets their own pending list; accounts get everything open */
    @Scheduled(cron = "0 0 9 * * *", zone = "Asia/Kolkata")
    public void dailyReminder() {
        try {
            List<FinanceRequest> open = requests.findByStatusIn(List.of(PENDING, QUERY, APPROVED));
            if (open.isEmpty()) return;
            List<Long> ids = open.stream().map(FinanceRequest::getId).toList();
            Map<Long, List<FinanceApproval>> ap = approvals.findByRequestIdIn(ids).stream().collect(Collectors.groupingBy(FinanceApproval::getRequestId));
            Map<Long, List<FinancePayment>> pay = payments.findByRequestIdIn(ids).stream().collect(Collectors.groupingBy(FinancePayment::getRequestId));
            LocalDate today = LocalDate.now(IST);
            open.sort(Comparator.comparing(FinanceRequest::getRaisedAt));

            for (FinanceApprovalMember p : members.findByRoleOrderBySortOrderAscIdAsc(PARTNER)) {
                List<FinanceRequest> mine = open.stream().filter(r -> !APPROVED.equals(r.getStatus()) && ap.getOrDefault(r.getId(), List.of()).stream()
                        .anyMatch(a -> a.getPartnerUserId().equals(p.getUserId()) && (PENDING.equals(a.getDecision()) || QUERY.equals(a.getDecision())))).toList();
                if (mine.isEmpty()) continue;
                BigDecimal total = mine.stream().map(FinanceRequest::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
                long paidAlready = mine.stream().filter(r -> !pay.getOrDefault(r.getId(), List.of()).isEmpty()).count();
                String body = "<p>Good morning " + esc(p.getDisplayName()) + ",</p><p>These requests are waiting for your approval (oldest first)."
                        + (paidAlready > 0 ? " <b style='color:#b91c1c'>" + paidAlready + " already have payments</b> recorded by Accounts." : "") + "</p>"
                        + table(mine, ap, pay, today, p.getUserId()) + button("Open and approve →");
                emailOf(p.getUserId()).ifPresent(to -> send(to, mine.size() + " payment request" + (mine.size() == 1 ? "" : "s") + " waiting for your approval · " + inr(total), body));
            }

            List<FinanceRequest> forAccounts = open.stream().filter(r -> {
                BigDecimal paid = pay.getOrDefault(r.getId(), List.of()).stream().map(FinancePayment::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
                return !APPROVED.equals(r.getStatus()) || paid.compareTo(r.getAmount()) < 0;
            }).toList();
            if (!forAccounts.isEmpty()) {
                long pendingCount = forAccounts.stream().filter(r -> !APPROVED.equals(r.getStatus())).count();
                String body = "<p>Good morning,</p><p>Open finance requests: <b>" + pendingCount + "</b> waiting for partner approval and <b>"
                        + (forAccounts.size() - pendingCount) + "</b> fully approved but not fully paid.</p>"
                        + table(forAccounts, ap, pay, today, null) + button("Open Finance Payments Vs Approvals →");
                for (String to : accountsEmails()) send(to, "Finance requests open today: " + forAccounts.size(), body);
            }
        } catch (Exception e) {
            log.error("Finance approvals daily reminder failed: {}", e.getMessage());
        }
    }

    private String table(List<FinanceRequest> rs, Map<Long, List<FinanceApproval>> ap, Map<Long, List<FinancePayment>> pay, LocalDate today, Long forPartner) {
        StringBuilder sb = new StringBuilder("<table style='border-collapse:collapse;font-size:13px;border:1px solid #e5e7eb'>"
                + "<tr style='background:#f3f4f6'>" + th("Request") + th("Paid to / purpose") + th("Amount") + th("Waiting") + th("Approvals") + th("Payment") + "</tr>");
        for (FinanceRequest r : rs) {
            long days = ChronoUnit.DAYS.between(r.getRaisedAt().toLocalDate(), today);
            String approvalsText = ap.getOrDefault(r.getId(), List.of()).stream()
                    .map(a -> esc(a.getPartnerName()) + (APPROVED.equals(a.getDecision()) ? " ✓" : QUERY.equals(a.getDecision()) ? " ?" : " –")
                            + (a.getPartnerUserId().equals(forPartner) ? " (you)" : ""))
                    .collect(Collectors.joining(", "));
            BigDecimal paid = pay.getOrDefault(r.getId(), List.of()).stream().map(FinancePayment::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
            String payText = paid.signum() == 0 ? "Not paid" : paid.compareTo(r.getAmount()) >= 0 ? "<span style='color:#b91c1c'>Paid</span>"
                    : "<span style='color:#b45309'>Part paid " + inr(paid) + "</span>";
            sb.append("<tr style='border-top:1px solid #e5e7eb'>")
                    .append(td("<b>" + esc(r.getRequestNo()) + "</b>" + (Boolean.TRUE.equals(r.getUrgent()) ? "<br><span style='color:#b91c1c'>Urgent</span>" : "")))
                    .append(td(esc(r.getPaidTo()) + "<br><span style='color:#6b7280'>" + esc(r.getPurpose()) + "</span>"))
                    .append(td(inr(r.getAmount())))
                    .append(td(days >= 3 ? "<b style='color:#b91c1c'>" + days + " days</b>" : days == 0 ? "today" : days + " day" + (days == 1 ? "" : "s")))
                    .append(td(approvalsText)).append(td(payText)).append("</tr>");
        }
        return sb.append("</table>").toString();
    }

    private static String th(String s) { return "<th style='text-align:left;padding:6px 8px'>" + s + "</th>"; }
    private static String td(String s) { return "<td style='padding:6px 8px;vertical-align:top'>" + s + "</td>"; }

    private void send(String to, String subject, String html) {
        try {
            MimeMessage m = mailSender.createMimeMessage();
            MimeMessageHelper h = new MimeMessageHelper(m, false, "UTF-8");
            h.setFrom(fromAddress);
            h.setTo(to);
            h.setSubject(subject);
            h.setText("<div style='font-family:Arial,sans-serif;color:#1f2937'>" + html
                    + "<p style='color:#9ca3af;font-size:12px'>Arcadia Premium · Finance Payments Vs Approvals</p></div>", true);
            mailSender.send(m);
        } catch (Exception e) {
            log.warn("Could not send finance approval mail '{}': {}", subject, e.getMessage());
        }
    }
}

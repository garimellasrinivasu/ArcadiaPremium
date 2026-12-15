package com.arcadia.premium.service;

import com.arcadia.premium.model.*;
import com.arcadia.premium.repository.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Arcadia Financials: money received (Finance InFlow) and vendor invoices, with how much of each invoice is paid,
 * in a payment request, and still due. Who may do what is checked by the controller.
 */
@Service
public class FinanceFlowService {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    public static final List<String> RECEIPT_CATEGORIES = List.of("Opening balance", "Customer instalment", "Flat booking advance",
            "Partner capital", "Loan received", "Bank interest", "Refund / other");
    public static final List<String> RECEIPT_MODES = List.of("NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash deposit", "Auto credit", "Other");
    private static final long MAX_FILE_BYTES = 15L * 1024 * 1024;
    private static final Set<String> FILE_TYPES = Set.of(".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".xlsx", ".xls", ".doc", ".docx");
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("100000000000");

    private final FinanceReceiptRepository receipts;
    private final FinanceInvoiceRepository invoices;
    private final FinanceRequestInvoiceRepository links;
    private final FinanceRequestRepository requests;
    private final FinancePaymentRepository payments;

    @Value("${app.finance-approvals.storage-dir:./data/finance-files}")
    private String storageDir;
    @org.springframework.beans.factory.annotation.Autowired
    private FinanceVendorOptionRepository vendorOptions;

    public FinanceFlowService(FinanceReceiptRepository receipts, FinanceInvoiceRepository invoices, FinanceRequestInvoiceRepository links,
                              FinanceRequestRepository requests, FinancePaymentRepository payments) {
        this.receipts = receipts;
        this.invoices = invoices;
        this.links = links;
        this.requests = requests;
        this.payments = payments;
    }

    // ================================================================ receipts (InFlow)

    public Map<String, Object> receiptList() {
        List<FinanceReceipt> all = receipts.findAllByOrderByReceivedOnAscIdAsc().stream().filter(r -> !Boolean.TRUE.equals(r.getRemoved())).toList();
        Map<String, String> cats = new LinkedHashMap<>();
        RECEIPT_CATEGORIES.forEach(c -> cats.put(c.toLowerCase(), c));
        all.stream().map(FinanceReceipt::getCategory).sorted(String.CASE_INSENSITIVE_ORDER).forEach(c -> cats.putIfAbsent(c.toLowerCase(), c));
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("receipts", all.stream().map(this::receiptDto).toList());
        m.put("categories", new ArrayList<>(cats.values()));
        m.put("modes", RECEIPT_MODES);
        m.put("payers", all.stream().map(FinanceReceipt::getReceivedFrom).collect(Collectors.toCollection(() -> new TreeSet<>(String.CASE_INSENSITIVE_ORDER))));
        return m;
    }

    private Map<String, Object> receiptDto(FinanceReceipt r) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", r.getId());
        d.put("receivedOn", r.getReceivedOn());
        d.put("amount", r.getAmount());
        d.put("receivedFrom", r.getReceivedFrom());
        d.put("category", r.getCategory());
        d.put("unitRef", r.getUnitRef());
        d.put("mode", r.getMode());
        d.put("reference", r.getReference());
        d.put("remarks", r.getRemarks());
        d.put("attachmentName", r.getAttachmentName());
        d.put("createdByName", r.getCreatedByName());
        d.put("createdAt", r.getCreatedAt());
        d.put("updatedByName", r.getUpdatedByName());
        d.put("updatedAt", r.getUpdatedAt());
        return d;
    }

    @Transactional
    public Map<String, Object> saveReceipt(Long id, Map<String, Object> b, String email, String by) {
        FinanceReceipt r = id == null ? new FinanceReceipt() : liveReceipt(id);
        LocalDate on = date(b.get("receivedOn"), "Enter the date the money was received");
        if (on.isAfter(LocalDate.now(IST))) throw new IllegalArgumentException("Received date can't be in the future");
        BigDecimal amt = amount(b.get("amount"));
        String from = text(b.get("receivedFrom"), 200, "Received from");
        if (from == null) throw new IllegalArgumentException("Enter who the money was received from");
        String cat = text(b.get("category"), 60, "Category");
        if (cat == null) throw new IllegalArgumentException("Choose the category");
        String mode = text(b.get("mode"), 30, "Mode");
        if (mode == null) throw new IllegalArgumentException("Choose how it was received");
        String ref = text(b.get("reference"), 100, "UTR / cheque no.");
        if (ref == null && !"Opening balance".equalsIgnoreCase(cat) && !"Auto credit".equals(mode) && !"Cash deposit".equals(mode))
            throw new IllegalArgumentException("Enter the UTR / cheque / reference no");
        r.setReceivedOn(on);
        r.setAmount(amt);
        r.setReceivedFrom(from.replaceAll("\\s+", " "));
        r.setCategory(cat.replaceAll("\\s+", " "));
        r.setUnitRef(text(b.get("unitRef"), 60, "Villa / plot"));
        r.setMode(mode);
        r.setReference(ref);
        r.setRemarks(text(b.get("remarks"), 2000, "Remarks"));
        LocalDateTime now = LocalDateTime.now(IST);
        if (id == null) { r.setCreatedByEmail(email); r.setCreatedByName(by); r.setCreatedAt(now); }
        else { r.setUpdatedByName(by); r.setUpdatedAt(now); }
        return receiptDto(receipts.save(r));
    }

    /** Admin only (checked by the controller). Kept in the table, left out of every total. */
    @Transactional
    public Map<String, Object> removeReceipt(Long id, String reason, String by) {
        FinanceReceipt r = liveReceipt(id);
        if (reason == null || reason.isBlank()) throw new IllegalArgumentException("Enter why this receipt is being removed");
        r.setRemoved(true);
        r.setRemovedReason(reason.trim().length() > 2000 ? reason.trim().substring(0, 2000) : reason.trim());
        r.setRemovedByName(by);
        r.setUpdatedByName(by);
        r.setUpdatedAt(LocalDateTime.now(IST));
        receipts.save(r);
        return Map.of("ok", true);
    }

    private FinanceReceipt liveReceipt(Long id) {
        return receipts.findById(id).filter(r -> !Boolean.TRUE.equals(r.getRemoved())).orElseThrow(() -> new NoSuchElementException("Receipt not found"));
    }

    @Transactional
    public Map<String, Object> attachReceipt(Long id, MultipartFile file) throws IOException {
        FinanceReceipt r = liveReceipt(id);
        Stored s = store(file, r.getAttachmentFile());
        r.setAttachmentFile(s.file()); r.setAttachmentName(s.name()); r.setAttachmentType(s.type());
        return receiptDto(receipts.save(r));
    }

    public FinanceApprovalService.Attachment receiptAttachment(Long id) throws IOException {
        FinanceReceipt r = liveReceipt(id);
        return open(r.getAttachmentFile(), r.getAttachmentName(), r.getAttachmentType());
    }

    // ================================================================ vendors (🏢 Vendors)

    /**
     * Every vendor: the ones added with their details, plus names only used in older requests / invoices
     * (id null, details not added yet). PAN and bank details only for partners, accounts and admins.
     */
    public List<Map<String, Object>> vendorList(boolean full) {
        Map<String, Map<String, Object>> out = new TreeMap<>();
        Set<String> used = new HashSet<>();
        for (Object[] row : requests.usedVendors()) if (row[0] != null) used.add(((String) row[0]).toLowerCase());
        for (FinanceInvoice i : invoices.findAll()) used.add(i.getVendorName().toLowerCase());
        for (FinanceVendorOption o : vendorOptions.findByKindOrderByNameAsc(FinanceVendorOption.VENDOR)) {
            Map<String, Object> d = new LinkedHashMap<>();
            d.put("id", o.getId()); d.put("name", o.getName()); d.put("vendorType", o.getVendorType());
            d.put("contactPerson", o.getContactPerson()); d.put("phone", o.getPhone()); d.put("email", o.getEmail());
            d.put("gstin", o.getGstin()); d.put("address", o.getAddress()); d.put("notes", o.getNotes());
            if (full) { d.put("pan", o.getPan()); d.put("bankName", o.getBankName()); d.put("bankAccount", o.getBankAccount()); d.put("ifsc", o.getIfsc()); }
            d.put("used", used.contains(o.getName().toLowerCase()));
            out.put(o.getName().toLowerCase(), d);
        }
        java.util.function.BiConsumer<String, String> legacy = (name, type) -> {
            if (name == null) return;
            Map<String, Object> d = out.get(name.toLowerCase());
            if (d == null) {
                d = new LinkedHashMap<>();
                d.put("id", null); d.put("name", name); d.put("vendorType", type); d.put("used", true);
                out.put(name.toLowerCase(), d);
            } else if (d.get("vendorType") == null && type != null) d.put("vendorType", type);
        };
        for (Object[] row : requests.usedVendors()) legacy.accept((String) row[0], (String) row[1]);
        for (FinanceInvoice i : invoices.findAll()) legacy.accept(i.getVendorName(), i.getVendorType());
        return new ArrayList<>(out.values());
    }

    @Transactional
    public Map<String, Object> saveVendor(Long id, Map<String, Object> b, String email, String by) {
        String name = text(b.get("name"), 200, "Vendor name");
        if (name == null) throw new IllegalArgumentException("Enter the vendor / company name");
        name = name.replaceAll("\\s+", " ");
        String type = text(b.get("vendorType"), 60, "Vendor type");
        if (type == null) throw new IllegalArgumentException("Choose the vendor type");
        String n = name;
        Optional<FinanceVendorOption> same = vendorOptions.findByKindOrderByNameAsc(FinanceVendorOption.VENDOR).stream()
                .filter(o -> o.getName().equalsIgnoreCase(n)).findFirst();
        FinanceVendorOption o;
        if (id == null) {
            if (same.isPresent()) throw new IllegalArgumentException(same.get().getName() + " is already in the vendor list. Edit it there.");
            o = new FinanceVendorOption();
            o.setKind(FinanceVendorOption.VENDOR);
            o.setCreatedBy(email);
            o.setCreatedAt(LocalDateTime.now(IST));
        } else {
            o = vendorOptions.findById(id).filter(x -> FinanceVendorOption.VENDOR.equals(x.getKind()))
                    .orElseThrow(() -> new NoSuchElementException("Vendor not found"));
            if (same.isPresent() && !same.get().getId().equals(id)) throw new IllegalArgumentException(same.get().getName() + " is already in the vendor list");
            if (!o.getName().equals(name) && vendorList(false).stream().anyMatch(v -> Boolean.TRUE.equals(v.get("used")) && ((String) v.get("name")).equalsIgnoreCase(o.getName()))
                    && !o.getName().equalsIgnoreCase(name))
                throw new IllegalArgumentException("This vendor already has requests or invoices, so the name can't be changed");
            o.setUpdatedBy(by);
            o.setUpdatedAt(LocalDateTime.now(IST));
        }
        String phone = text(b.get("phone"), 30, "Phone");
        if (phone != null && !phone.matches("[0-9+()\\-\\s,/]{6,30}")) throw new IllegalArgumentException("Phone number is not valid");
        String mail = text(b.get("email"), 150, "Email");
        if (mail != null && !mail.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) throw new IllegalArgumentException("Email is not valid");
        String gstin = up(text(b.get("gstin"), 20, "GSTIN"));
        if (gstin != null && !gstin.matches("[0-9A-Z]{15}")) throw new IllegalArgumentException("GSTIN must be 15 letters / digits");
        String pan = up(text(b.get("pan"), 15, "PAN"));
        if (pan != null && !pan.matches("[A-Z]{5}[0-9]{4}[A-Z]")) throw new IllegalArgumentException("PAN must look like ABCDE1234F");
        String ifsc = up(text(b.get("ifsc"), 15, "IFSC"));
        if (ifsc != null && !ifsc.matches("[A-Z]{4}0[A-Z0-9]{6}")) throw new IllegalArgumentException("IFSC must look like SBIN0001234");
        String acct = text(b.get("bankAccount"), 40, "Account no.");
        if (acct != null && !acct.matches("[0-9A-Za-z\\-\\s]{6,40}")) throw new IllegalArgumentException("Bank account no. is not valid");
        o.setName(name);
        o.setVendorType(type);
        o.setContactPerson(text(b.get("contactPerson"), 120, "Contact person"));
        o.setPhone(phone);
        o.setEmail(mail);
        o.setGstin(gstin);
        o.setPan(pan);
        o.setAddress(text(b.get("address"), 2000, "Address"));
        o.setBankName(text(b.get("bankName"), 120, "Bank name"));
        o.setBankAccount(acct);
        o.setIfsc(ifsc);
        o.setNotes(text(b.get("notes"), 2000, "Notes"));
        vendorOptions.save(o);
        // the vendor type goes into the Vendor type list too
        boolean typeKnown = FinanceApprovalService.VENDOR_TYPES.stream().anyMatch(t -> t.equalsIgnoreCase(type)) || vendorOptions.findByKindOrderByNameAsc(FinanceVendorOption.VENDOR_TYPE).stream().anyMatch(t -> t.getName().equalsIgnoreCase(type))
                || requests.usedVendorTypes().stream().anyMatch(t -> t.equalsIgnoreCase(type));
        if (!typeKnown) {
            FinanceVendorOption t = new FinanceVendorOption();
            t.setKind(FinanceVendorOption.VENDOR_TYPE); t.setName(type); t.setCreatedBy(email); t.setCreatedAt(LocalDateTime.now(IST));
            vendorOptions.save(t);
        }
        return Map.of("id", o.getId(), "name", o.getName());
    }

    private static String up(String s) { return s == null ? null : s.toUpperCase().replaceAll("\\s", ""); }

    // ================================================================ invoices

    /** Paid / in a request / balance of every invoice, worked out from the links and the payments */
    private record InvState(FinanceInvoice inv, BigDecimal paid, BigDecimal inRequest, List<Map<String, Object>> reqs) {}

    private Map<Long, InvState> states() {
        List<FinanceInvoice> all = invoices.findAllByOrderByInvoiceDateAscIdAsc();
        Map<Long, InvState> out = new LinkedHashMap<>();
        Map<Long, BigDecimal[]> acc = new HashMap<>();
        Map<Long, List<Map<String, Object>>> reqs = new HashMap<>();
        for (FinanceInvoice i : all) { acc.put(i.getId(), new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO}); reqs.put(i.getId(), new ArrayList<>()); }
        List<FinanceRequestInvoice> ls = links.findAllByOrderByIdAsc();
        Set<Long> reqIds = ls.stream().map(FinanceRequestInvoice::getRequestId).collect(Collectors.toSet());
        Map<Long, FinanceRequest> rs = requests.findAllById(reqIds).stream().collect(Collectors.toMap(FinanceRequest::getId, r -> r));
        Map<Long, BigDecimal> paidByReq = reqIds.isEmpty() ? Map.of() : payments.findByRequestIdIn(reqIds).stream()
                .collect(Collectors.groupingBy(FinancePayment::getRequestId, Collectors.reducing(BigDecimal.ZERO, FinancePayment::getAmount, BigDecimal::add)));
        Map<Long, BigDecimal> left = new HashMap<>(paidByReq);
        for (FinanceRequestInvoice l : ls) {
            FinanceRequest r = rs.get(l.getRequestId());
            BigDecimal[] a = acc.get(l.getInvoiceId());
            if (r == null || a == null) continue;
            BigDecimal remaining = left.getOrDefault(r.getId(), BigDecimal.ZERO);
            BigDecimal paidPart = remaining.min(l.getAmount());
            left.put(r.getId(), remaining.subtract(paidPart));
            a[0] = a[0].add(paidPart);
            boolean live = !FinanceApprovalService.isCancelled(r) && !FinanceApprovalService.REJECTED.equals(r.getStatus());
            BigDecimal open = live ? l.getAmount().subtract(paidPart) : BigDecimal.ZERO;
            a[1] = a[1].add(open);
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("requestId", r.getId()); x.put("requestNo", r.getRequestNo()); x.put("status", r.getStatus());
            x.put("amount", l.getAmount()); x.put("paid", paidPart);
            reqs.get(l.getInvoiceId()).add(x);
        }
        for (FinanceInvoice i : all) out.put(i.getId(), new InvState(i, acc.get(i.getId())[0], acc.get(i.getId())[1], reqs.get(i.getId())));
        return out;
    }

    private Map<String, Object> invoiceDto(InvState s) {
        FinanceInvoice i = s.inv();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", i.getId());
        d.put("vendorName", i.getVendorName());
        d.put("vendorType", i.getVendorType());
        d.put("invoiceNo", i.getInvoiceNo());
        d.put("invoiceDate", i.getInvoiceDate());
        d.put("dueDate", i.getDueDate());
        d.put("taxableAmount", i.getTaxableAmount());
        d.put("gstAmount", i.getGstAmount());
        d.put("amount", i.getAmount());
        d.put("projectName", i.getProjectName());
        d.put("description", i.getDescription());
        d.put("attachmentName", i.getAttachmentName());
        d.put("createdByName", i.getCreatedByName());
        d.put("createdAt", i.getCreatedAt());
        d.put("cancelled", Boolean.TRUE.equals(i.getCancelled()));
        d.put("cancelReason", i.getCancelReason());
        d.put("paid", s.paid());
        d.put("inRequest", s.inRequest());
        BigDecimal bal = Boolean.TRUE.equals(i.getCancelled()) ? BigDecimal.ZERO : i.getAmount().subtract(s.paid());
        d.put("balance", bal);
        d.put("free", bal.subtract(s.inRequest()).max(BigDecimal.ZERO));
        d.put("requests", s.reqs());
        return d;
    }

    /** Every invoice, and one summary row per vendor */
    public Map<String, Object> invoiceList() {
        Map<Long, InvState> st = states();
        LocalDate today = LocalDate.now(IST);
        Map<String, Map<String, Object>> vendors = new TreeMap<>();
        for (InvState s : st.values()) {
            FinanceInvoice i = s.inv();
            if (Boolean.TRUE.equals(i.getCancelled())) continue;
            Map<String, Object> v = vendor(vendors, i.getVendorName(), i.getVendorType());
            BigDecimal bal = i.getAmount().subtract(s.paid());
            add(v, "invoiced", i.getAmount());
            add(v, "paid", s.paid());
            add(v, "inRequest", s.inRequest());
            add(v, "pending", bal);
            v.merge("invoices", 1, (a, b2) -> (Integer) a + 1);
            if (bal.signum() > 0) {
                LocalDate oldest = (LocalDate) v.get("oldestUnpaid");
                if (oldest == null || i.getInvoiceDate().isBefore(oldest)) v.put("oldestUnpaid", i.getInvoiceDate());
                if (i.getDueDate() != null && i.getDueDate().isBefore(today)) v.merge("overdue", 1, (a, b2) -> (Integer) a + 1);
            }
        }
        // advances: requests marked "advance", paid or not
        List<FinanceRequest> adv = requests.findAll().stream().filter(r -> Boolean.TRUE.equals(r.getAdvance()) && !FinanceApprovalService.isCancelled(r)).toList();
        Map<Long, BigDecimal> advPaid = adv.isEmpty() ? Map.of() : payments.findByRequestIdIn(adv.stream().map(FinanceRequest::getId).toList()).stream()
                .collect(Collectors.groupingBy(FinancePayment::getRequestId, Collectors.reducing(BigDecimal.ZERO, FinancePayment::getAmount, BigDecimal::add)));
        for (FinanceRequest r : adv) {
            BigDecimal p = advPaid.getOrDefault(r.getId(), BigDecimal.ZERO);
            if (p.signum() == 0) continue;
            add(vendor(vendors, r.getPaidTo(), r.getVendorType()), "advancePaid", p);
        }
        for (Map<String, Object> v : vendors.values())
            v.put("notRequested", ((BigDecimal) v.get("pending")).subtract((BigDecimal) v.get("inRequest")).max(BigDecimal.ZERO));
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("invoices", st.values().stream().map(this::invoiceDto).toList());
        m.put("vendors", new ArrayList<>(vendors.values()));
        return m;
    }

    private static Map<String, Object> vendor(Map<String, Map<String, Object>> vendors, String name, String type) {
        return vendors.computeIfAbsent(name.toLowerCase(), k -> {
            Map<String, Object> v = new LinkedHashMap<>();
            v.put("name", name); v.put("vendorType", type);
            for (String f : List.of("invoiced", "paid", "inRequest", "pending", "advancePaid")) v.put(f, BigDecimal.ZERO);
            v.put("invoices", 0); v.put("overdue", 0); v.put("oldestUnpaid", null);
            return v;
        });
    }

    private static void add(Map<String, Object> v, String k, BigDecimal x) { v.put(k, ((BigDecimal) v.get(k)).add(x)); }

    /** Invoices add, payments (against its invoices, and advances) subtract */
    public List<Map<String, Object>> vendorStatement(String name) {
        if (name == null || name.isBlank()) throw new IllegalArgumentException("Choose a vendor");
        Map<Long, InvState> st = states();
        List<Map<String, Object>> rows = new ArrayList<>();
        Set<Long> reqIds = new HashSet<>();
        Map<Long, String> invNos = new HashMap<>();
        for (InvState s : st.values()) {
            FinanceInvoice i = s.inv();
            if (Boolean.TRUE.equals(i.getCancelled()) || !i.getVendorName().equalsIgnoreCase(name.trim())) continue;
            invNos.put(i.getId(), i.getInvoiceNo());
            rows.add(row(i.getInvoiceDate(), "INVOICE", "Invoice " + i.getInvoiceNo() + (i.getDescription() != null ? " · " + i.getDescription() : ""), i.getAmount(), null, i.getId(), null));
            s.reqs().forEach(x -> reqIds.add((Long) x.get("requestId")));
        }
        requests.findAll().stream().filter(r -> Boolean.TRUE.equals(r.getAdvance()) && !FinanceApprovalService.isCancelled(r)
                && r.getPaidTo().equalsIgnoreCase(name.trim())).forEach(r -> reqIds.add(r.getId()));
        Map<Long, FinanceRequest> rs = requests.findAllById(reqIds).stream().collect(Collectors.toMap(FinanceRequest::getId, r -> r));
        Map<Long, List<String>> invOfReq = new HashMap<>();
        for (FinanceRequestInvoice l : links.findByRequestIdInOrderByIdAsc(reqIds.isEmpty() ? List.of(-1L) : reqIds))
            if (invNos.containsKey(l.getInvoiceId())) invOfReq.computeIfAbsent(l.getRequestId(), k -> new ArrayList<>()).add(invNos.get(l.getInvoiceId()));
        if (!reqIds.isEmpty()) for (FinancePayment p : payments.findByRequestIdIn(reqIds)) {
            FinanceRequest r = rs.get(p.getRequestId());
            if (r == null) continue;
            String against = Boolean.TRUE.equals(r.getAdvance()) ? "Advance" : "Against " + String.join(", ", invOfReq.getOrDefault(r.getId(), List.of()));
            rows.add(row(p.getPaidOn(), "PAYMENT", "Paid · " + r.getRequestNo() + " · " + against + " · " + p.getMode() + " " + p.getReference(), null, p.getAmount(), null, r.getId()));
        }
        rows.sort(Comparator.comparing((Map<String, Object> x) -> (LocalDate) x.get("date")).thenComparing(x -> "INVOICE".equals(x.get("kind")) ? 0 : 1));
        BigDecimal bal = BigDecimal.ZERO;
        for (Map<String, Object> x : rows) {
            if (x.get("invoice") != null) bal = bal.add((BigDecimal) x.get("invoice"));
            if (x.get("paid") != null) bal = bal.subtract((BigDecimal) x.get("paid"));
            x.put("balance", bal);
        }
        return rows;
    }

    private static Map<String, Object> row(LocalDate date, String kind, String text, BigDecimal inv, BigDecimal paid, Long invoiceId, Long requestId) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("date", date); m.put("kind", kind); m.put("text", text); m.put("invoice", inv); m.put("paid", paid);
        m.put("invoiceId", invoiceId); m.put("requestId", requestId);
        return m;
    }

    @Transactional
    public Map<String, Object> saveInvoice(Long id, Map<String, Object> b, String email, String by) {
        FinanceInvoice i = id == null ? new FinanceInvoice() : liveInvoice(id);
        String vendor = text(b.get("vendorName"), 200, "Vendor name");
        if (vendor == null) throw new IllegalArgumentException("Choose the vendor");
        vendor = vendor.replaceAll("\\s+", " ");
        String vType = text(b.get("vendorType"), 60, "Vendor type");
        if (vType == null) throw new IllegalArgumentException("Choose the vendor type");
        String no = text(b.get("invoiceNo"), 60, "Invoice no.");
        if (no == null) throw new IllegalArgumentException("Enter the invoice number");
        LocalDate on = date(b.get("invoiceDate"), "Enter the invoice date");
        if (on.isAfter(LocalDate.now(IST))) throw new IllegalArgumentException("Invoice date can't be in the future");
        String dueS = str(b.get("dueDate"));
        LocalDate due = dueS == null ? null : date(dueS, "Due date is not valid");
        if (due != null && due.isBefore(on)) throw new IllegalArgumentException("Due date can't be before the invoice date");
        BigDecimal amt = amount(b.get("amount"));
        BigDecimal taxable = optAmount(b.get("taxableAmount")), gst = optAmount(b.get("gstAmount"));
        String v = vendor, n = no;
        boolean dup = invoices.findAll().stream().anyMatch(x -> !Objects.equals(x.getId(), id) && !Boolean.TRUE.equals(x.getCancelled())
                && x.getVendorName().equalsIgnoreCase(v) && x.getInvoiceNo().equalsIgnoreCase(n));
        if (dup) throw new IllegalArgumentException("Invoice " + no + " of " + vendor + " is already entered");
        if (id != null) {
            InvState s = states().get(id);
            BigDecimal used = s.paid().add(s.inRequest());
            if (!s.reqs().isEmpty() && !i.getVendorName().equalsIgnoreCase(vendor))
                throw new IllegalArgumentException("This invoice is already in a payment request, so the vendor can't be changed");
            if (amt.compareTo(used) < 0)
                throw new IllegalArgumentException("Amount can't be less than " + FinanceApprovalService.inr(used) + " already paid or in a request");
        }
        i.setVendorName(vendor);
        i.setVendorType(vType);
        i.setInvoiceNo(no);
        i.setInvoiceDate(on);
        i.setDueDate(due);
        i.setTaxableAmount(taxable);
        i.setGstAmount(gst);
        i.setAmount(amt);
        i.setProjectName(text(b.get("projectName"), 120, "Project"));
        i.setDescription(text(b.get("description"), 2000, "Description"));
        LocalDateTime now = LocalDateTime.now(IST);
        if (id == null) { i.setCreatedByEmail(email); i.setCreatedByName(by); i.setCreatedAt(now); }
        else { i.setUpdatedByName(by); i.setUpdatedAt(now); }
        i = invoices.save(i);
        return invoiceDto(states().get(i.getId()));
    }

    @Transactional
    public Map<String, Object> cancelInvoice(Long id, String reason, String by) {
        FinanceInvoice i = liveInvoice(id);
        if (reason == null || reason.isBlank()) throw new IllegalArgumentException("Enter why this invoice is being cancelled");
        InvState s = states().get(id);
        if (s.paid().signum() > 0 || s.inRequest().signum() > 0)
            throw new IllegalArgumentException("This invoice is already paid or in a payment request, so it can't be cancelled");
        i.setCancelled(true);
        i.setCancelReason(reason.trim().length() > 2000 ? reason.trim().substring(0, 2000) : reason.trim());
        i.setCancelledByName(by);
        invoices.save(i);
        return Map.of("ok", true);
    }

    private FinanceInvoice liveInvoice(Long id) {
        return invoices.findById(id).filter(i -> !Boolean.TRUE.equals(i.getCancelled())).orElseThrow(() -> new NoSuchElementException("Invoice not found"));
    }

    @Transactional
    public Map<String, Object> attachInvoice(Long id, MultipartFile file) throws IOException {
        FinanceInvoice i = liveInvoice(id);
        Stored s = store(file, i.getAttachmentFile());
        i.setAttachmentFile(s.file()); i.setAttachmentName(s.name()); i.setAttachmentType(s.type());
        invoices.save(i);
        return invoiceDto(states().get(id));
    }

    public FinanceApprovalService.Attachment invoiceAttachment(Long id) throws IOException {
        FinanceInvoice i = invoices.findById(id).orElseThrow(() -> new NoSuchElementException("Invoice not found"));
        return open(i.getAttachmentFile(), i.getAttachmentName(), i.getAttachmentType());
    }

    // ================================================================ requests ↔ invoices

    /**
     * Called while a request is raised: spreads the request amount over the ticked invoices (oldest first),
     * never more than what is still free on each. Returns true when at least one invoice was linked.
     */
    @Transactional
    public boolean linkInvoices(FinanceRequest r, Object idsObj) {
        List<Long> ids = new ArrayList<>();
        if (idsObj instanceof List<?> l) for (Object o : l) if (o instanceof Number n) ids.add(n.longValue());
        if (ids.isEmpty()) return false;
        Map<Long, InvState> st = states();
        List<InvState> chosen = new ArrayList<>();
        for (Long id : new LinkedHashSet<>(ids)) {
            InvState s = st.get(id);
            if (s == null || Boolean.TRUE.equals(s.inv().getCancelled())) throw new IllegalArgumentException("A ticked invoice was not found");
            if (!s.inv().getVendorName().equalsIgnoreCase(r.getPaidTo()))
                throw new IllegalArgumentException("Invoice " + s.inv().getInvoiceNo() + " is from " + s.inv().getVendorName() + ", not " + r.getPaidTo());
            chosen.add(s);
        }
        chosen.sort(Comparator.comparing((InvState s) -> s.inv().getInvoiceDate()).thenComparing(s -> s.inv().getId()));
        BigDecimal free = BigDecimal.ZERO;
        for (InvState s : chosen) free = free.add(free(s));
        if (r.getAmount().compareTo(free) > 0)
            throw new IllegalArgumentException("Only " + FinanceApprovalService.inr(free) + " is left to request on the ticked invoice(s). "
                    + "Lower the amount, or raise the extra as an advance.");
        BigDecimal left = r.getAmount();
        for (InvState s : chosen) {
            if (left.signum() <= 0) break;
            BigDecimal part = left.min(free(s));
            if (part.signum() <= 0) continue;
            FinanceRequestInvoice l = new FinanceRequestInvoice();
            l.setRequestId(r.getId());
            l.setInvoiceId(s.inv().getId());
            l.setAmount(part);
            links.save(l);
            left = left.subtract(part);
        }
        return true;
    }

    private static BigDecimal free(InvState s) {
        return s.inv().getAmount().subtract(s.paid()).subtract(s.inRequest()).max(BigDecimal.ZERO);
    }

    /** For the request list: invoice no. and amount of each linked invoice */
    public Map<Long, List<Map<String, Object>>> linksOf(Collection<Long> requestIds) {
        if (requestIds.isEmpty()) return Map.of();
        List<FinanceRequestInvoice> ls = links.findByRequestIdInOrderByIdAsc(requestIds);
        Map<Long, FinanceInvoice> inv = invoices.findAllById(ls.stream().map(FinanceRequestInvoice::getInvoiceId).collect(Collectors.toSet()))
                .stream().collect(Collectors.toMap(FinanceInvoice::getId, i -> i));
        Map<Long, List<Map<String, Object>>> out = new HashMap<>();
        for (FinanceRequestInvoice l : ls) {
            FinanceInvoice i = inv.get(l.getInvoiceId());
            if (i == null) continue;
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("invoiceId", i.getId()); x.put("invoiceNo", i.getInvoiceNo()); x.put("invoiceDate", i.getInvoiceDate()); x.put("amount", l.getAmount());
            out.computeIfAbsent(l.getRequestId(), k -> new ArrayList<>()).add(x);
        }
        return out;
    }

    // ================================================================ helpers

    private record Stored(String file, String name, String type) {}

    private Path root() throws IOException {
        Path p = Paths.get(storageDir).toAbsolutePath().normalize();
        Files.createDirectories(p);
        return p;
    }

    private Stored store(MultipartFile file, String old) throws IOException {
        if (file == null || file.isEmpty()) throw new IllegalArgumentException("Choose a file");
        if (file.getSize() > MAX_FILE_BYTES) throw new IllegalArgumentException("File is too large (max 15 MB)");
        String name = Paths.get(Optional.ofNullable(file.getOriginalFilename()).orElse("file")).getFileName().toString();
        int dot = name.lastIndexOf('.');
        String ext = dot >= 0 ? name.substring(dot).toLowerCase() : "";
        if (!FILE_TYPES.contains(ext)) throw new IllegalArgumentException("Attach a PDF, photo, Excel or Word file");
        if (Files.getFileStore(root()).getUsableSpace() / (1024 * 1024) < 1000) throw new IllegalStateException("The server is low on disk space");
        String stored = UUID.randomUUID() + ext;
        Path f = root().resolve(stored).normalize();
        if (!f.startsWith(root())) throw new IllegalStateException("Invalid storage path");
        try (InputStream in = file.getInputStream()) { Files.copy(in, f, StandardCopyOption.REPLACE_EXISTING); }
        if (old != null) {
            Path o = root().resolve(old).normalize();
            if (o.startsWith(root())) Files.deleteIfExists(o);
        }
        // The type comes from the extension, never from the browser, so a file can't be served as a web page
        String type = switch (ext) {
            case ".pdf" -> "application/pdf";
            case ".jpg", ".jpeg" -> "image/jpeg";
            case ".png" -> "image/png";
            case ".webp" -> "image/webp";
            case ".heic" -> "image/heic";
            default -> "application/octet-stream";
        };
        return new Stored(stored, name.length() > 200 ? name.substring(name.length() - 200) : name, type);
    }

    private FinanceApprovalService.Attachment open(String file, String name, String type) throws IOException {
        if (file == null) throw new NoSuchElementException("No attachment");
        Path f = root().resolve(file).normalize();
        if (!f.startsWith(root()) || !Files.exists(f)) throw new NoSuchElementException("Attachment file is missing");
        return new FinanceApprovalService.Attachment(f, name, type);
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = String.valueOf(o).trim();
        return s.isEmpty() ? null : s;
    }

    private static String text(Object o, int max, String label) {
        String s = str(o);
        if (s != null && s.length() > max) throw new IllegalArgumentException(label + " is too long (max " + max + ")");
        return s;
    }

    private static LocalDate date(Object o, String msg) {
        try { return LocalDate.parse(Objects.requireNonNull(str(o))); }
        catch (Exception e) { throw new IllegalArgumentException(msg); }
    }

    private static BigDecimal optAmount(Object o) {
        if (str(o) == null) return null;
        try {
            BigDecimal v = new BigDecimal(String.valueOf(o).replace(",", "").trim()).setScale(2, RoundingMode.HALF_UP);
            if (v.signum() < 0 || v.compareTo(MAX_AMOUNT) > 0) throw new IllegalArgumentException("Amount is not valid");
            return v;
        } catch (NumberFormatException e) { throw new IllegalArgumentException("Amount is not valid"); }
    }

    private static BigDecimal amount(Object o) {
        BigDecimal v = optAmount(o);
        if (v == null || v.signum() <= 0) throw new IllegalArgumentException("Enter an amount greater than 0");
        return v;
    }
}

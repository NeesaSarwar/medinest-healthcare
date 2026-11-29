// MediNest Live Dashboard Controller (Supabase + Chart.js)
let sb = null;
let charts = {};
let cachedPatients = [];

const TAB_TITLES = {
  dashboard:  "National Healthcare Command Dashboard",
  facilities: "Facilities, Wards & Live Bed Management (M1–M2)",
  patients:   "Patient 360° Registry & Allergies (M3)",
  workforce:  "Medical Workforce & Licence Compliance (M4)",
  scheduling: "Appointments & Inter-Facility Referrals (M5)",
  clinical:   "Clinical Safety, Lab, Pharmacy & Blood Bank (M6–M9)",
  billing:    "Billing, Insurance Claims & Audit Trail (M10–M11)"
};

function getCredentials() {
  const savedUrl = localStorage.getItem("medinest_sb_url");
  const savedKey = localStorage.getItem("medinest_sb_key");
  const url = savedUrl || (window.MEDINEST_CONFIG && window.MEDINEST_CONFIG.SUPABASE_URL) || "";
  const key = savedKey || (window.MEDINEST_CONFIG && window.MEDINEST_CONFIG.SUPABASE_ANON_KEY) || "";
  return { url: url.trim(), key: key.trim() };
}

function showBanner(type, html) {
  const el = document.getElementById("globalAlert");
  el.className = `mx-8 mt-5 p-4 rounded-xl border text-sm ${
    type === "error"
      ? "bg-rose-50 border-rose-200 text-rose-800"
      : "bg-amber-50 border-amber-200 text-amber-800"
  }`;
  el.innerHTML = html;
  el.classList.remove("hidden");
}

function hideBanner() {
  document.getElementById("globalAlert").classList.add("hidden");
}

function badge(text, tone = "slate") {
  const map = {
    green:  "bg-emerald-100 text-emerald-800",
    red:    "bg-rose-100 text-rose-800",
    amber:  "bg-amber-100 text-amber-800",
    purple: "bg-purple-100 text-purple-800",
    blue:   "bg-sky-100 text-sky-800",
    slate:  "bg-slate-100 text-slate-700"
  };
  return `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${map[tone] || map.slate}">${text}</span>`;
}

function statusTone(status) {
  const s = (status || "").toLowerCase();
  if (["available", "active", "operational", "confirmed", "paid", "verified", "completed"].includes(s)) return "green";
  if (["occupied", "recalled", "criticalhigh", "criticallow", "severe", "lifethreatening", "expired"].includes(s)) return "red";
  if (["undercleaning", "scheduled", "pending", "partiallypaid", "submitted", "resulted"].includes(s)) return "amber";
  if (["hospital", "doctor"].includes(s)) return "purple";
  if (["clinic", "nurse", "bloodbank"].includes(s)) return "blue";
  return "slate";
}

function fmtMoney(val) {
  return Number(val || 0).toLocaleString("en-PK");
}

function initSupabase() {
  const { url, key } = getCredentials();
  const statusEl = document.getElementById("dbStatusBadge");

  if (!url || !key || key.includes("PASTE_YOUR_")) {
    statusEl.textContent = "Key Needed";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-700";
    showBanner(
      "warn",
      `<strong>One last step to go live:</strong> Click <strong>⚙️ Configure Supabase Key</strong> in the bottom-left sidebar (or paste your <code>anon</code> public key into <code>config.js</code> on GitHub) to load your live 59-table MediNest database.`
    );
    return false;
  }

  sb = window.supabase.createClient(url, key);
  hideBanner();
  return true;
}

async function loadAllData() {
  if (!initSupabase()) return;
  const statusEl = document.getElementById("dbStatusBadge");
  statusEl.textContent = "Syncing...";

  try {
    const [
      facRes, occRes, diagRes, revRes, utilRes,
      wardBedRes, bedsRes, patRes, allergyRes,
      licRes, staffRes, apptRes, critLabRes,
      expStockRes, bloodRes, auditRes
    ] = await Promise.all([
      sb.from("healthcare_facility").select("*").order("facility_id"),
      sb.from("v_hospital_occupancy").select("*"),
      sb.from("v_monthly_diagnoses").select("*"),
      sb.from("v_facility_revenue").select("*"),
      sb.from("v_service_utilization").select("*"),
      sb.from("v_bed_availability").select("*"),
      sb.from("bed").select("bed_id, bed_no, bed_type, status, daily_charge, ward(ward_name)").order("bed_id"),
      sb.from("patient").select("patient_id, national_health_no, blood_group, patient_status, person(first_name, last_name, cnic, gender)").order("patient_id"),
      sb.from("patient_allergy").select("allergen_name, allergen_type, severity, reaction, patient(person(first_name, last_name))"),
      sb.from("v_licence_expiry").select("*"),
      sb.from("staff").select("employee_no, staff_category, designation, employment_type, staff_status, person(first_name, last_name)").order("staff_id"),
      sb.from("appointment").select("appointment_date, start_time, booking_channel, status, patient(person(first_name, last_name))").order("appointment_date"),
      sb.from("v_unverified_critical_labs").select("*"),
      sb.from("v_expiring_stock").select("*"),
      sb.from("v_blood_stock_status").select("*"),
      sb.from("audit_log").select("*").order("changed_at", { ascending: false }).limit(20)
    ]);

    if (facRes.error) throw facRes.error;

    statusEl.textContent = "Live Connected";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700";

    const facilities = facRes.data || [];
    const occupancy = occRes.data || [];
    const diagnoses = diagRes.data || [];
    const revenue = revRes.data || [];
    const patients = patRes.data || [];
    const critLabs = critLabRes.data || [];
    const licences = licRes.data || [];
    cachedPatients = patients;

    // KPIs
    document.getElementById("kpiFacilities").textContent = facilities.length;
    document.getElementById("kpiPatients").textContent = patients.length;
    const totalBeds = occupancy.reduce((s, r) => s + Number(r.total_beds || 0), 0);
    const occBeds = occupancy.reduce((s, r) => s + Number(r.occupied_beds || 0), 0);
    const occPct = totalBeds ? Math.round((occBeds / totalBeds) * 100) : 0;
    document.getElementById("kpiOccupancy").textContent = `${occPct}%`;
    document.getElementById("kpiBedsDetail").textContent = `${occBeds} occupied / ${totalBeds} total beds`;
    document.getElementById("kpiAlerts").textContent = critLabs.length + licences.length;

    // Charts
    renderCharts(occupancy, diagnoses, revenue);

    // Tables
    renderUtilization(utilRes.data || []);
    renderFacilities(facilities);
    renderWardBeds(wardBedRes.data || []);
    renderBedGrid(bedsRes.data || []);
    renderPatients(patients);
    renderAllergies(allergyRes.data || []);
    renderLicences(licences);
    renderStaff(staffRes.data || []);
    renderAppointments(apptRes.data || []);
    populateReferralDropdowns(patients, facilities);
    renderCriticalLabs(critLabs);
    renderExpiringStock(expStockRes.data || []);
    renderBloodStock(bloodRes.data || []);
    renderRevenue(revenue);
    renderAuditLog(auditRes.data || []);

  } catch (err) {
    statusEl.textContent = "Error";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700";
    showBanner("error", `<strong>Database Connection Error:</strong> ${err.message || err}`);
  }
}

function destroyChart(id) {
  if (charts[id]) { charts[id].destroy(); delete charts[id]; }
}

function renderCharts(occupancy, diagnoses, revenue) {
  destroyChart("occ");
  charts.occ = new Chart(document.getElementById("chartOccupancy"), {
    type: "bar",
    data: {
      labels: occupancy.map(r => r.facility_name.replace(" Hospital", "")),
      datasets: [{
        label: "Occupancy %",
        data: occupancy.map(r => Number(r.occupancy_rate_pct || 0)),
        backgroundColor: "#7C3AED",
        borderRadius: 6
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, max: 100 } }
    }
  });

  destroyChart("diag");
  charts.diag = new Chart(document.getElementById("chartDiagnoses"), {
    type: "bar",
    data: {
      labels: diagnoses.map(r => `${r.icd_code}`),
      datasets: [{
        label: "Cases",
        data: diagnoses.map(r => Number(r.case_count || 0)),
        backgroundColor: diagnoses.map(r => r.is_notifiable ? "#E11D48" : "#6366F1"),
        borderRadius: 6
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }
    }
  });

  destroyChart("rev");
  charts.rev = new Chart(document.getElementById("chartRevenue"), {
    type: "bar",
    data: {
      labels: revenue.map(r => r.facility_name.replace(" Hospital", "")),
      datasets: [
        { label: "Billed", data: revenue.map(r => Number(r.total_billed || 0)), backgroundColor: "#A855F7", borderRadius: 5 },
        { label: "Paid",   data: revenue.map(r => Number(r.total_paid || 0)),   backgroundColor: "#10B981", borderRadius: 5 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true } }
    }
  });
}

function renderUtilization(rows) {
  document.getElementById("tblUtilization").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-semibold text-slate-800">${r.facility_name}</td>
      <td class="px-6 py-3">${r.total_encounters}</td>
      <td class="px-6 py-3">${r.total_prescriptions}</td>
      <td class="px-6 py-3">${r.total_lab_orders}</td>
    </tr>`).join("") || emptyRow(4);
}

function renderFacilities(rows) {
  document.getElementById("tblFacilities").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-mono text-xs text-slate-500">${r.facility_code}</td>
      <td class="px-6 py-3 font-semibold text-slate-900">${r.facility_name}</td>
      <td class="px-6 py-3">${badge(r.facility_type, statusTone(r.facility_type))}</td>
      <td class="px-6 py-3">${r.ownership_type}</td>
      <td class="px-6 py-3">${r.care_level}</td>
      <td class="px-6 py-3 font-mono text-xs">${r.moh_registration_code}</td>
      <td class="px-6 py-3">${badge(r.operating_status, statusTone(r.operating_status))}</td>
    </tr>`).join("") || emptyRow(7);
}

function renderWardBeds(rows) {
  document.getElementById("tblWardBeds").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-semibold">${r.facility_name}</td>
      <td class="px-6 py-3">${r.ward_name}</td>
      <td class="px-6 py-3">${badge(r.ward_type, "purple")}</td>
      <td class="px-6 py-3 font-bold text-emerald-600">${r.available_beds}</td>
      <td class="px-6 py-3 font-bold text-rose-600">${r.occupied_beds}</td>
      <td class="px-6 py-3 text-amber-600">${r.cleaning_beds}</td>
      <td class="px-6 py-3 text-slate-500">${r.maintenance_beds}</td>
    </tr>`).join("") || emptyRow(7);
}

function renderBedGrid(rows) {
  document.getElementById("bedGrid").innerHTML = rows.map(b => {
    const tone = statusTone(b.status);
    const canToggle = b.status === "Available" || b.status === "Occupied";
    return `
      <button ${canToggle ? `onclick="toggleBed(${b.bed_id}, '${b.status}')"` : "disabled"}
        class="p-3.5 rounded-xl border text-left transition ${canToggle ? "hover:border-purple-400 hover:shadow-sm cursor-pointer" : "opacity-75 cursor-not-allowed"} bg-slate-50 border-slate-200">
        <div class="flex items-center justify-between mb-1.5">
          <span class="font-bold text-slate-900 text-sm">${b.bed_no}</span>
          ${badge(b.status, tone)}
        </div>
        <p class="text-[11px] text-slate-500 truncate">${b.ward ? b.ward.ward_name : ""}</p>
        <p class="text-[11px] text-slate-400 mt-0.5">${b.bed_type} · PKR ${fmtMoney(b.daily_charge)}/day</p>
      </button>`;
  }).join("");
}

window.toggleBed = async function(bedId, currentStatus) {
  const nextStatus = currentStatus === "Available" ? "Occupied" : "Available";
  const { error } = await sb.from("bed").update({ status: nextStatus, status_changed_at: new Date().toISOString() }).eq("bed_id", bedId);
  if (error) {
    showBanner("error", `Failed to update bed: ${error.message}`);
  } else {
    loadAllData();
  }
};

function renderPatients(rows) {
  document.getElementById("tblPatients").innerHTML = rows.map(r => {
    const p = r.person || {};
    return `
      <tr class="hover:bg-slate-50">
        <td class="px-5 py-3 font-mono text-xs text-purple-700 font-semibold">${r.national_health_no || "—"}</td>
        <td class="px-5 py-3 font-semibold text-slate-900">${p.first_name || ""} ${p.last_name || ""}</td>
        <td class="px-5 py-3 font-mono text-xs">${p.cnic || "Unidentified"}</td>
        <td class="px-5 py-3">${badge(r.blood_group, "red")}</td>
        <td class="px-5 py-3">${badge(r.patient_status, statusTone(r.patient_status))}</td>
      </tr>`;
  }).join("") || emptyRow(5);
}

function renderAllergies(rows) {
  document.getElementById("tblAllergies").innerHTML = rows.map(r => {
    const p = (r.patient && r.patient.person) || {};
    return `
      <tr class="hover:bg-slate-50">
        <td class="px-6 py-3 font-semibold">${p.first_name || ""} ${p.last_name || ""}</td>
        <td class="px-6 py-3 font-semibold text-rose-700">${r.allergen_name}</td>
        <td class="px-6 py-3">${r.allergen_type}</td>
        <td class="px-6 py-3">${badge(r.severity, statusTone(r.severity))}</td>
        <td class="px-6 py-3 text-slate-600">${r.reaction || "—"}</td>
      </tr>`;
  }).join("") || emptyRow(5);
}

function renderLicences(rows) {
  document.getElementById("tblLicenceExpiry").innerHTML = rows.map(r => `
    <tr class="hover:bg-rose-50/40">
      <td class="px-6 py-3 font-semibold text-slate-900">${r.staff_name}</td>
      <td class="px-6 py-3">${badge(r.role, statusTone(r.role))}</td>
      <td class="px-6 py-3 font-mono text-xs">${r.licence_no}</td>
      <td class="px-6 py-3 font-bold text-rose-600">${r.expiry_date}</td>
    </tr>`).join("") || emptyRow(4, "No licences expiring within 30 days");
}

function renderStaff(rows) {
  document.getElementById("tblStaff").innerHTML = rows.map(r => {
    const p = r.person || {};
    return `
      <tr class="hover:bg-slate-50">
        <td class="px-6 py-3 font-mono text-xs">${r.employee_no}</td>
        <td class="px-6 py-3 font-semibold text-slate-900">${p.first_name || ""} ${p.last_name || ""}</td>
        <td class="px-6 py-3">${badge(r.staff_category, statusTone(r.staff_category))}</td>
        <td class="px-6 py-3">${r.designation}</td>
        <td class="px-6 py-3">${r.employment_type}</td>
        <td class="px-6 py-3">${badge(r.staff_status, statusTone(r.staff_status))}</td>
      </tr>`;
  }).join("") || emptyRow(6);
}

function renderAppointments(rows) {
  document.getElementById("tblAppointments").innerHTML = rows.map(r => {
    const p = (r.patient && r.patient.person) || {};
    return `
      <tr class="hover:bg-slate-50">
        <td class="px-5 py-3 font-mono text-xs">${r.appointment_date}</td>
        <td class="px-5 py-3 font-semibold">${(r.start_time || "").slice(0, 5)}</td>
        <td class="px-5 py-3 font-semibold text-slate-900">${p.first_name || ""} ${p.last_name || ""}</td>
        <td class="px-5 py-3">${r.booking_channel}</td>
        <td class="px-5 py-3">${badge(r.status, statusTone(r.status))}</td>
      </tr>`;
  }).join("") || emptyRow(5);
}

function populateReferralDropdowns(patients, facilities) {
  const patOpts = patients.map(r => {
    const p = r.person || {};
    return `<option value="${r.patient_id}">${p.first_name || ""} ${p.last_name || ""} (${r.national_health_no || r.patient_id})</option>`;
  }).join("");
  const facOpts = facilities.map(f => `<option value="${f.facility_id}">${f.facility_name}</option>`).join("");
  document.getElementById("refPatient").innerHTML = patOpts;
  document.getElementById("refOrigin").innerHTML = facOpts;
  document.getElementById("refDest").innerHTML = facOpts;
}

function renderCriticalLabs(rows) {
  document.getElementById("tblCriticalLabs").innerHTML = rows.map(r => `
    <tr class="hover:bg-rose-50/40">
      <td class="px-5 py-3 font-mono text-xs">${r.order_no}</td>
      <td class="px-5 py-3 font-semibold">${r.patient_name}</td>
      <td class="px-5 py-3">${r.test_name}</td>
      <td class="px-5 py-3 font-bold">${r.result_value}</td>
      <td class="px-5 py-3">${badge(r.abnormal_flag, "red")}</td>
    </tr>`).join("") || emptyRow(5, "No unverified critical labs");
}

function renderExpiringStock(rows) {
  document.getElementById("tblExpiringStock").innerHTML = rows.map(r => `
    <tr class="hover:bg-amber-50/40">
      <td class="px-5 py-3 font-semibold">${r.brand_name}</td>
      <td class="px-5 py-3 font-mono text-xs">${r.batch_no}</td>
      <td class="px-5 py-3 font-bold">${r.days_to_expiry}d</td>
      <td class="px-5 py-3">${r.quantity_on_hand}</td>
      <td class="px-5 py-3">${badge(r.status, statusTone(r.status))}</td>
    </tr>`).join("") || emptyRow(5);
}

function renderBloodStock(rows) {
  document.getElementById("tblBloodStock").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-semibold">${r.blood_bank_name}</td>
      <td class="px-6 py-3">${badge(r.blood_group, "red")}</td>
      <td class="px-6 py-3">${r.component_type}</td>
      <td class="px-6 py-3">${badge(r.unit_status, statusTone(r.unit_status))}</td>
      <td class="px-6 py-3 font-bold">${r.unit_count}</td>
      <td class="px-6 py-3 font-mono text-xs">${r.earliest_expiry}</td>
    </tr>`).join("") || emptyRow(6);
}

function renderRevenue(rows) {
  document.getElementById("tblRevenue").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-semibold text-slate-900">${r.facility_name}</td>
      <td class="px-6 py-3 font-semibold">${fmtMoney(r.total_billed)}</td>
      <td class="px-6 py-3 text-emerald-600 font-semibold">${fmtMoney(r.total_paid)}</td>
      <td class="px-6 py-3 text-rose-600 font-semibold">${fmtMoney(r.balance_due)}</td>
      <td class="px-6 py-3">${badge(r.pending_claims + " Pending", r.pending_claims > 0 ? "amber" : "green")}</td>
    </tr>`).join("") || emptyRow(5);
}

function renderAuditLog(rows) {
  document.getElementById("tblAuditLog").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-6 py-3 font-mono text-xs text-slate-500">${new Date(r.changed_at).toLocaleString()}</td>
      <td class="px-6 py-3 font-mono text-xs font-semibold">${r.table_name}</td>
      <td class="px-6 py-3 font-mono text-xs">#${r.record_key}</td>
      <td class="px-6 py-3">${badge(r.action_type, "purple")}</td>
      <td class="px-6 py-3 font-mono text-xs">${r.client_ip_address || "—"}</td>
      <td class="px-6 py-3 text-slate-600">${r.access_reason || "—"}</td>
    </tr>`).join("") || emptyRow(6);
}

function emptyRow(cols, text = "No records found") {
  return `<tr><td colspan="${cols}" class="px-6 py-6 text-center text-xs text-slate-400">${text}</td></tr>`;
}

// =========================================================
// EVENTS & FORMS
// =========================================================
document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach(b => {
      b.classList.remove("nav-active");
      b.classList.add("text-slate-600");
    });
    btn.classList.add("nav-active");
    btn.classList.remove("text-slate-600");

    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById(`tab-${tab}`).classList.remove("hidden");
    document.getElementById("pageTitle").textContent = TAB_TITLES[tab];
  });
});

document.getElementById("patientSearch").addEventListener("input", e => {
  const q = e.target.value.toLowerCase();
  const filtered = cachedPatients.filter(r => {
    const p = r.person || {};
    return `${p.first_name || ""} ${p.last_name || ""} ${p.cnic || ""} ${r.national_health_no || ""}`.toLowerCase().includes(q);
  });
  renderPatients(filtered);
});

document.getElementById("patientForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = document.getElementById("patientFormMsg");
  const fd = new FormData(e.target);

  const { data: personData, error: pErr } = await sb
    .from("person")
    .insert({
      city_id: 1,
      identity_status: "Verified",
      cnic: fd.get("cnic"),
      first_name: fd.get("first_name"),
      last_name: fd.get("last_name"),
      gender: fd.get("gender")
    })
    .select("person_id")
    .single();

  if (pErr) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ PostgreSQL Constraint Blocked (BR01):</strong><br/>${pErr.message}`;
    msg.classList.remove("hidden");
    return;
  }

  const nhn = `NHN-PK-${String(personData.person_id).padStart(4, "0")}`;
  const { error: patErr } = await sb.from("patient").insert({
    patient_id: personData.person_id,
    registering_facility_id: 1,
    national_health_no: nhn,
    blood_group: fd.get("blood_group"),
    patient_category: "Citizen"
  });

  if (patErr) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ Error:</strong> ${patErr.message}`;
  } else {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-emerald-50 border border-emerald-200 text-emerald-800";
    msg.innerHTML = `<strong>✅ Patient Registered!</strong> Assigned ID: <code>${nhn}</code>`;
    e.target.reset();
    loadAllData();
  }
  msg.classList.remove("hidden");
});

document.getElementById("referralForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = document.getElementById("referralFormMsg");
  const fd = new FormData(e.target);

  const { error } = await sb.from("referral").insert({
    patient_id: Number(fd.get("patient_id")),
    origin_facility_id: Number(fd.get("origin_facility_id")),
    destination_facility_id: Number(fd.get("destination_facility_id")),
    referring_doctor_id: 1,
    referral_no: `REF-${Date.now().toString().slice(-5)}`,
    urgency: fd.get("urgency"),
    referral_reason: fd.get("referral_reason")
  });

  if (error) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ PostgreSQL Constraint Blocked (BR05):</strong><br/>${error.message}`;
  } else {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-emerald-50 border border-emerald-200 text-emerald-800";
    msg.innerHTML = `<strong>✅ Referral Issued Successfully!</strong>`;
    e.target.reset();
  }
  msg.classList.remove("hidden");
});

// Config modal
document.getElementById("openConfigBtn").addEventListener("click", () => {
  const { url, key } = getCredentials();
  document.getElementById("cfgUrl").value = url;
  document.getElementById("cfgKey").value = key.includes("PASTE_YOUR_") ? "" : key;
  document.getElementById("configModal").classList.remove("hidden");
});
document.getElementById("closeConfigBtn").addEventListener("click", () => {
  document.getElementById("configModal").classList.add("hidden");
});
document.getElementById("saveConfigBtn").addEventListener("click", () => {
  localStorage.setItem("medinest_sb_url", document.getElementById("cfgUrl").value.trim());
  localStorage.setItem("medinest_sb_key", document.getElementById("cfgKey").value.trim());
  document.getElementById("configModal").classList.add("hidden");
  loadAllData();
});

document.getElementById("refreshBtn").addEventListener("click", loadAllData);

// Initial load
loadAllData();


// Mobile drawer toggle
const sidebarEl = document.getElementById("sidebar");
const overlayEl = document.getElementById("mobileOverlay");
function openDrawer() {
  if (!sidebarEl) return;
  sidebarEl.classList.remove("-translate-x-full");
  overlayEl.classList.remove("hidden");
}
function closeDrawer() {
  if (!sidebarEl) return;
  sidebarEl.classList.add("-translate-x-full");
  overlayEl.classList.add("hidden");
}
const openBtn = document.getElementById("openSidebarBtn");
const closeBtn = document.getElementById("closeSidebarBtn");
if (openBtn) openBtn.addEventListener("click", openDrawer);
if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
if (overlayEl) overlayEl.addEventListener("click", closeDrawer);
document.querySelectorAll(".nav-btn").forEach(b => b.addEventListener("click", closeDrawer));

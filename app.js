// MediNest v2 Controller: Staff Login + Live Audit + Map + AI Assistant + Chart.js
let sb = null;
let charts = {};
let facilityMap = null;
let currentUser = null;
let liveCache = {};

const TAB_TITLES = {
  "doctor-portal": "My Doctor Portal — Appointments, Clinics & Fees",
  dashboard:  "National Healthcare Command Dashboard",
  facilities: "Facilities, Live GPS Map & Bed Board (M1–M2)",
  patients:   "Patient 360° Registry & Allergies (M3)",
  workforce:  "MBBS / FCPS Specialist Doctors & Licences (M4)",
  scheduling: "Appointments & Inter-Facility Referrals (M5)",
  clinical:   "Clinical Safety, Lab, Pharmacy & Blood Bank (M6–M9)",
  billing:    "Billing, Insurance Claims & Live Audit Trail (M10–M11)"
};

function getCredentials() {
  const savedUrl = localStorage.getItem("medinest_sb_url");
  const savedKey = localStorage.getItem("medinest_sb_key");
  const url = savedUrl || (window.MEDINEST_CONFIG && window.MEDINEST_CONFIG.SUPABASE_URL) || "";
  const key = savedKey || (window.MEDINEST_CONFIG && window.MEDINEST_CONFIG.SUPABASE_ANON_KEY) || "";
  return { url: url.trim(), key: key.trim() };
}

function initSupabase() {
  const { url, key } = getCredentials();
  const statusEl = document.getElementById("dbStatusBadge");
  if (!url || !key || key.includes("PASTE_YOUR_")) {
    statusEl.textContent = "Key Needed";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-700";
    return false;
  }
  sb = window.supabase.createClient(url, key);
  return true;
}

function badge(text, tone = "slate") {
  const map = {
    green: "bg-emerald-100 text-emerald-800", red: "bg-rose-100 text-rose-800",
    amber: "bg-amber-100 text-amber-800", purple: "bg-purple-100 text-teal-800",
    blue: "bg-sky-100 text-sky-800", slate: "bg-slate-100 text-slate-700"
  };
  return `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${map[tone] || map.slate}">${text}</span>`;
}

function statusTone(s) {
  const v = (s || "").toLowerCase();
  if (["available", "active", "operational", "confirmed", "paid", "verified", "completed"].includes(v)) return "green";
  if (["occupied", "recalled", "criticalhigh", "criticallow", "severe", "lifethreatening", "expired"].includes(v)) return "red";
  if (["undercleaning", "scheduled", "pending", "partiallypaid", "submitted", "resulted"].includes(v)) return "amber";
  if (["hospital", "doctor", "professor", "consultant"].includes(v)) return "purple";
  if (["clinic", "nurse", "bloodbank", "houseofficer"].includes(v)) return "blue";
  return "slate";
}

function fmtMoney(v) { return Number(v || 0).toLocaleString("en-PK"); }
function emptyRow(cols, text = "No records found") {
  return `<tr><td colspan="${cols}" class="px-6 py-6 text-center text-xs text-slate-400">${text}</td></tr>`;
}

// ================= LIVE AUDIT LOGGING =================
async function logAudit(tableName, recordKey, actionType, details) {
  if (!sb || !currentUser) return;
  await sb.from("audit_log").insert({
    changed_by_user_id: currentUser.user_id,
    table_name: tableName,
    record_key: String(recordKey),
    action_type: actionType,
    new_values: { user: currentUser.username, role: currentUser.role_name, note: details },
    client_ip_address: "web-portal",
    access_reason: details
  });
}

// ================= STAFF LOGIN =================
async function performLogin(username) {
  const errEl = document.getElementById("loginError");
  errEl.classList.add("hidden");

  if (!initSupabase()) {
    errEl.textContent = "Please click 'Configure Supabase API Key' below and paste your Publishable key first.";
    errEl.classList.remove("hidden");
    return;
  }

  const { data, error } = await sb
    .from("user_account")
    .select("user_id, person_id, username, password_hash, account_status, person(first_name, last_name), role(role_name)")
    .eq("username", username.trim())
    .single();

  if (error || !data) {
    errEl.textContent = `Account "${username}" not found in user_account table. Try dr.kamran or admin.hamza.`;
    errEl.classList.remove("hidden");
    return;
  }

  currentUser = {
    user_id: data.user_id,
    person_id: data.person_id,
    username: data.username,
    full_name: data.person ? `${data.person.first_name} ${data.person.last_name || ""}`.trim() : data.username,
    role_name: data.role ? data.role.role_name : "Staff"
  };

  localStorage.setItem("medinest_user", JSON.stringify(currentUser));

  // Update last_login_at & write LOGIN event to audit_log!
  await sb.from("user_account").update({ last_login_at: new Date().toISOString() }).eq("user_id", currentUser.user_id);
  await logAudit("user_account", currentUser.user_id, "VIEW", `Staff login: ${currentUser.full_name} (${currentUser.role_name})`);

  applyLoggedInUI();
  loadAllData();
}

window.quickLogin = function(username) {
  document.getElementById("loginUsername").value = username;
  performLogin(username);
};

// Role-Based Access Control (RBAC) — aligns with MediNest M11 ROLE permissions
const ROLE_ALLOWED_TABS = {
  SystemAdmin:   ["dashboard", "facilities", "patients", "workforce", "scheduling", "clinical", "billing"],
  FacilityAdmin: ["dashboard", "facilities", "patients", "workforce", "scheduling", "clinical", "billing"],
  Doctor:        ["doctor-portal", "patients", "clinical"],
  Nurse:         ["dashboard", "facilities", "patients", "scheduling", "clinical"],
  Pharmacist:    ["dashboard", "clinical"],
  Auditor:       ["dashboard", "facilities", "billing"]
};

function getAllowedTabs(roleName) {
  return ROLE_ALLOWED_TABS[roleName] || ["dashboard", "facilities", "patients", "scheduling", "clinical"];
}

function applyLoggedInUI() {
  if (!currentUser) {
    document.getElementById("loginScreen").classList.remove("hidden");
    return;
  }
  document.getElementById("loginScreen").classList.add("hidden");
  document.getElementById("loggedUserLabel").textContent = `${currentUser.full_name} (${currentUser.role_name})`;
  const badgeEl = document.getElementById("userBadge");
  badgeEl.classList.remove("hidden");

  const isAdmin = currentUser.role_name === "SystemAdmin" || currentUser.role_name === "FacilityAdmin";
  badgeEl.className = isAdmin
    ? "flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-800"
    : "flex items-center gap-2 px-3 py-1.5 rounded-full bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-800";

  // Show only tabs allowed for this role
  const allowed = getAllowedTabs(currentUser.role_name);
  document.querySelectorAll(".nav-btn").forEach(btn => {
    const tab = btn.dataset.tab;
    if (allowed.includes(tab)) {
      btn.classList.remove("hidden");
    } else {
      btn.classList.add("hidden");
    }
  });

  // Restrict "Configure Supabase Key" button to Admins only
  const cfgBtn = document.getElementById("openConfigBtn");
  if (cfgBtn) cfgBtn.classList.toggle("hidden", !isAdmin);

  // If currently on a tab not allowed for this role, switch safely to Dashboard
  const activeTabPanel = document.querySelector(".tab-panel:not(.hidden)");
  const activeTabName = activeTabPanel ? activeTabPanel.id.replace("tab-", "") : "dashboard";
  if (!allowed.includes(activeTabName)) {
    const defaultBtn = document.querySelector(`.nav-btn[data-tab="${allowed[0]}"]`);
    if (defaultBtn) defaultBtn.click();
  }
}

document.getElementById("loginForm").addEventListener("submit", e => {
  e.preventDefault();
  performLogin(document.getElementById("loginUsername").value);
});

document.getElementById("logoutBtn").addEventListener("click", () => {
  currentUser = null;
  localStorage.removeItem("medinest_user");
  document.getElementById("loginScreen").classList.remove("hidden");
});

// ================= LOAD ALL LIVE DATA =================
async function loadAllData() {
  if (!initSupabase()) return;
  const statusEl = document.getElementById("dbStatusBadge");
  statusEl.textContent = "Syncing...";

  try {
    const [
      facRes, occRes, diagRes, revRes, utilRes,
      bedsRes, patRes, allergyRes, docRes, licRes,
      schedRes, apptRes, critLabRes, expStockRes, bloodRes, auditRes
    ] = await Promise.all([
      sb.from("healthcare_facility").select("*, city(city_name), ward(ward_name, ward_type, bed(bed_no, status, bed_type))").order("facility_id"),
      sb.from("v_hospital_occupancy").select("*"),
      sb.from("v_monthly_diagnoses").select("*"),
      sb.from("v_facility_revenue").select("*"),
      sb.from("v_service_utilization").select("*"),
      sb.from("bed").select("bed_id, bed_no, bed_type, status, daily_charge, ward(ward_name, facility_id, healthcare_facility(facility_name))").order("bed_id"),
      sb.from("patient").select("patient_id, national_health_no, blood_group, patient_status, person(first_name, last_name, full_name_ur, address_ur, preferred_language, cnic, gender)").order("patient_id"),
      sb.from("patient_allergy").select("allergen_name, allergen_type, severity, reaction, patient(person(first_name, last_name))"),
      sb.from("doctor").select("doctor_id, qualification, doctor_grade, pmdc_registration_no, consultation_fee, rating, review_count, duty_status, duty_shift, current_hospital_id, specialty(specialty_name), staff(person(first_name, last_name))").order("doctor_id"),
      sb.from("v_licence_expiry").select("*"),
      sb.from("consultation_schedule").select("schedule_id, doctor_id, facility_id, room_no, start_time, end_time, healthcare_facility(facility_name), doctor(staff(person(first_name, last_name)))"),
      sb.from("appointment").select("appointment_id, appointment_date, start_time, created_by, status, patient(person(first_name, last_name))").order("appointment_date", { ascending: false }),
      sb.from("v_unverified_critical_labs").select("*"),
      sb.from("v_expiring_stock").select("*"),
      sb.from("v_blood_stock_status").select("*"),
      sb.from("audit_log").select("audit_id, table_name, record_key, action_type, changed_at, access_reason, user_account(username)").order("changed_at", { ascending: false }).limit(25)
    ]);

    if (facRes.error) throw facRes.error;

    statusEl.textContent = "Live Connected";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700";

    liveCache = {
      facilities: facRes.data || [],
      occupancy:  occRes.data || [],
      diagnoses:  diagRes.data || [],
      revenue:    revRes.data || [],
      beds:       bedsRes.data || [],
      patients:   patRes.data || [],
      doctors:    docRes.data || [],
      licences:   licRes.data || [],
      critLabs:   critLabRes.data || [],
      expStock:   expStockRes.data || [],
      blood:      bloodRes.data || []
    };

    // KPIs
    document.getElementById("kpiFacilities").textContent = liveCache.facilities.length;
    document.getElementById("kpiPatients").textContent = liveCache.patients.length;
    const totalBeds = liveCache.occupancy.reduce((s, r) => s + Number(r.total_beds || 0), 0);
    const occBeds = liveCache.occupancy.reduce((s, r) => s + Number(r.occupied_beds || 0), 0);
    document.getElementById("kpiOccupancy").textContent = `${totalBeds ? Math.round((occBeds / totalBeds) * 100) : 0}%`;
    document.getElementById("kpiBedsDetail").textContent = `${occBeds} occupied / ${totalBeds} total beds`;
    document.getElementById("kpiAlerts").textContent = liveCache.critLabs.length + liveCache.licences.length;

    renderCharts(liveCache.occupancy, liveCache.diagnoses, liveCache.revenue);
    renderUtilization(utilRes.data || []);
    renderCityFacilities(selectedCity);
    renderBedGrid(liveCache.beds);
    renderPatients(liveCache.patients);
    renderAllergies(allergyRes.data || []);
    renderDoctors(liveCache.doctors);
    renderLicences(liveCache.licences);
    populateBookingDropdowns(liveCache.patients, schedRes.data || [], liveCache.facilities);
    renderAppointments(apptRes.data || []);
    renderCriticalLabs(liveCache.critLabs);
    renderExpiringStock(liveCache.expStock);
    renderBloodStock(liveCache.blood);
    renderRevenue(liveCache.revenue);
    renderAuditLog(auditRes.data || []);
    if (currentUser && currentUser.role_name === "Doctor") { await loadDoctorPortal(); }
  } catch (err) {
    statusEl.textContent = "Error";
    statusEl.className = "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700";
    const alertEl = document.getElementById("globalAlert");
    alertEl.className = "mx-4 sm:mx-8 mt-4 p-4 rounded-xl border bg-rose-50 border-rose-200 text-rose-800 text-xs";
    alertEl.innerHTML = `<strong>Database Error:</strong> ${err.message || err}`;
    alertEl.classList.remove("hidden");
  }
}

// ================= INTERACTIVE LEAFLET + GOOGLE MAPS =================
function renderMap(facilities) {
  const mapEl = document.getElementById("facilityMap");
  if (!mapEl || typeof L === "undefined") return;
  if (!facilityMap) {
    facilityMap = L.map("facilityMap").setView([33.6844, 73.0479], 6);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(facilityMap);
  }
  facilityMap.eachLayer(layer => { if (layer instanceof L.Marker) facilityMap.removeLayer(layer); });

  const pts = [];
  facilities.forEach(f => {
    if (f.latitude && f.longitude) {
      const lat = Number(f.latitude), lng = Number(f.longitude);
      pts.push([lat, lng]);
      const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
      L.marker([lat, lng]).addTo(facilityMap).bindPopup(`
        <div style="font-family:Inter,sans-serif;font-size:12px;min-width:170px;">
          <strong>${f.facility_name}</strong><br/>
          <span style="color:#6d28d9;font-weight:600;">${f.facility_type}</span> · ${f.ownership_type}<br/>
          <span style="color:#64748b;">${f.area || ""} (${f.care_level})</span><br/>
          <a href="${gmapsUrl}" target="_blank" style="display:inline-block;margin-top:6px;padding:4px 8px;background:#7c3aed;color:#fff;border-radius:6px;text-decoration:none;font-weight:600;">
            📍 Directions in Google Maps
          </a>
        </div>
      `);
    }
  });
  if (pts.length) facilityMap.fitBounds(pts, { padding: [30, 30] });
}

// ================= CHARTS & TABLES =================
function destroyChart(id) { if (charts[id]) { charts[id].destroy(); delete charts[id]; } }

function renderCharts(occupancy, diagnoses, revenue) {
  destroyChart("occ");
  charts.occ = new Chart(document.getElementById("chartOccupancy"), {
    type: "bar",
    data: {
      labels: occupancy.map(r => r.facility_name.replace(" Hospital", "")),
      datasets: [{ label: "Occupancy %", data: occupancy.map(r => Number(r.occupancy_rate_pct || 0)), backgroundColor: "#0D9488", borderRadius: 6 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 100 } } }
  });

  destroyChart("diag");
  charts.diag = new Chart(document.getElementById("chartDiagnoses"), {
    type: "bar",
    data: {
      labels: diagnoses.map(r => r.icd_code),
      datasets: [{ label: "Cases", data: diagnoses.map(r => Number(r.case_count || 0)), backgroundColor: diagnoses.map(r => r.is_notifiable ? "#E11D48" : "#6366F1"), borderRadius: 6 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } }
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
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
  });
}

function renderUtilization(rows) {
  document.getElementById("tblUtilization").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50"><td class="px-4 sm:px-6 py-3 font-semibold">${r.facility_name}</td><td class="px-4 sm:px-6 py-3">${r.total_encounters}</td><td class="px-4 sm:px-6 py-3">${r.total_prescriptions}</td><td class="px-4 sm:px-6 py-3">${r.total_lab_orders}</td></tr>`).join("") || emptyRow(4);
}

function renderFacilities(rows) {
  document.getElementById("tblFacilities").innerHTML = rows.map(r => {
    const mapLink = r.latitude && r.longitude
      ? `<a href="https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}" target="_blank" class="text-teal-600 hover:underline font-semibold">📍 Open Map</a>`
      : "—";
    return `<tr class="hover:bg-slate-50">
      <td class="px-4 py-3 font-mono text-xs text-slate-500">${r.facility_code}</td>
      <td class="px-4 py-3 font-semibold text-slate-900">${r.facility_name}</td>
      <td class="px-4 py-3">${badge(r.facility_type, statusTone(r.facility_type))}</td>
      <td class="px-4 py-3">${r.care_level}</td>
      <td class="px-4 py-3">${badge(r.operating_status, statusTone(r.operating_status))}</td>
      <td class="px-4 py-3">${mapLink}</td>
    </tr>`;
  }).join("") || emptyRow(6);
}

function renderBedGrid(rows) {
  document.getElementById("bedGrid").innerHTML = rows.map(b => {
    const canToggle = b.status === "Available" || b.status === "Occupied";
    return `<button ${canToggle ? `onclick="toggleBed(${b.bed_id}, '${b.bed_no}', '${b.status}')"` : "disabled"}
      class="p-3.5 rounded-xl border text-left transition ${canToggle ? "hover:border-teal-400 hover:shadow-sm cursor-pointer" : "opacity-75 cursor-not-allowed"} bg-slate-50 border-slate-200">
      <div class="flex items-center justify-between mb-1.5"><span class="font-bold text-slate-900 text-sm">${b.bed_no}</span>${badge(b.status, statusTone(b.status))}</div>
      <p class="text-[11px] text-slate-500 truncate">${b.ward ? b.ward.ward_name : ""}</p>
      <p class="text-[11px] text-slate-400 mt-0.5">${b.bed_type} · PKR ${fmtMoney(b.daily_charge)}/day</p>
    </button>`;
  }).join("");
}

window.toggleBed = async function(bedId, bedNo, currentStatus) {
  const nextStatus = currentStatus === "Available" ? "Occupied" : "Available";
  const { error } = await sb.from("bed").update({
    status: nextStatus,
    status_changed_at: new Date().toISOString(),
    modified_by: currentUser ? currentUser.username : "portal"
  }).eq("bed_id", bedId);
  if (!error) {
    await logAudit("bed", bedId, "UPDATE", `Changed Bed ${bedNo} from ${currentStatus} to ${nextStatus}`);
    loadAllData();
  }
};

function renderPatients(rows) {
  document.getElementById("tblPatients").innerHTML = rows.map(r => {
    const p = r.person || {};
    const urduLine = p.full_name_ur
      ? `<div dir="rtl" class="urdu-text text-xs text-teal-700 font-normal mt-0.5 text-left">${p.full_name_ur}</div>`
      : "";
    const langTag = p.preferred_language
      ? `<span class="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 mt-0.5">${p.preferred_language}</span>`
      : "";
    return `<tr class="hover:bg-slate-50">
      <td class="px-4 py-3 font-mono text-xs text-teal-700 font-semibold">${r.national_health_no || "—"}</td>
      <td class="px-4 py-3"><div class="font-semibold text-slate-900">${p.first_name || ""} ${p.last_name || ""}</div>${urduLine}${langTag}</td>
      <td class="px-4 py-3 font-mono text-xs">${p.cnic || "—"}</td>
      <td class="px-4 py-3">${badge(r.blood_group, "red")}</td>
      <td class="px-4 py-3">${badge(r.patient_status, statusTone(r.patient_status))}</td>
    </tr>`;
  }).join("") || emptyRow(5);
}

function renderAllergies(rows) {
  document.getElementById("tblAllergies").innerHTML = rows.map(r => {
    const p = (r.patient && r.patient.person) || {};
    return `<tr class="hover:bg-slate-50"><td class="px-4 sm:px-6 py-3 font-semibold">${p.first_name || ""} ${p.last_name || ""}</td><td class="px-4 sm:px-6 py-3 font-semibold text-rose-700">${r.allergen_name}</td><td class="px-4 sm:px-6 py-3">${r.allergen_type}</td><td class="px-4 sm:px-6 py-3">${badge(r.severity, statusTone(r.severity))}</td><td class="px-4 sm:px-6 py-3 text-slate-600">${r.reaction || "—"}</td></tr>`;
  }).join("") || emptyRow(5);
}

function renderDoctors(rows) {
  document.getElementById("tblDoctors").innerHTML = rows.map(d => {
    const p = (d.staff && d.staff.person) || {};
    const spec = (d.specialty && d.specialty.specialty_name) || "—";
    return `<tr class="hover:bg-slate-50">
      <td class="px-4 py-3 font-semibold text-slate-900">Dr. ${p.first_name || ""} ${p.last_name || ""}</td>
      <td class="px-4 py-3">${badge(d.qualification || "MBBS", "purple")}</td>
      <td class="px-4 py-3 font-medium text-slate-700">${spec}</td>
      <td class="px-4 py-3">${badge(d.doctor_grade, statusTone(d.doctor_grade))}</td>
      <td class="px-4 py-3 font-mono text-xs">${d.pmdc_registration_no}</td>
      <td class="px-4 py-3 font-semibold">PKR ${fmtMoney(d.consultation_fee)}</td>
    </tr>`;
  }).join("") || emptyRow(6);
}

function renderLicences(rows) {
  document.getElementById("tblLicenceExpiry").innerHTML = rows.map(r => `
    <tr class="hover:bg-rose-50/40"><td class="px-4 sm:px-6 py-3 font-semibold">${r.staff_name}</td><td class="px-4 sm:px-6 py-3">${badge(r.role, statusTone(r.role))}</td><td class="px-4 sm:px-6 py-3 font-mono text-xs">${r.licence_no}</td><td class="px-4 sm:px-6 py-3 font-bold text-rose-600">${r.expiry_date}</td></tr>`).join("") || emptyRow(4);
}

function populateBookingDropdowns(patients, schedules, facilities) {
  const patOpts = patients.map(r => {
    const p = r.person || {};
    return `<option value="${r.patient_id}">${p.first_name || ""} ${p.last_name || ""} (${r.national_health_no || r.patient_id})</option>`;
  }).join("");
  const schedOpts = schedules.map(s => {
    const dp = (s.doctor && s.doctor.staff && s.doctor.staff.person) || {};
    return `<option value="${s.schedule_id}">Dr. ${dp.first_name || ""} ${dp.last_name || ""} — ${s.room_no || "OPD"} (${(s.start_time || "").slice(0,5)})</option>`;
  }).join("");
  const facOpts = facilities.map(f => `<option value="${f.facility_id}">${f.facility_name}</option>`).join("");

  document.getElementById("apptPatient").innerHTML = patOpts;
  document.getElementById("apptSchedule").innerHTML = schedOpts;
  document.getElementById("refPatient").innerHTML = patOpts;
  document.getElementById("refOrigin").innerHTML = facOpts;
  document.getElementById("refDest").innerHTML = facOpts;

  const tmrw = new Date(Date.now() + 86400000).toISOString().split("T")[0];
  if (!document.getElementById("apptDate").value) document.getElementById("apptDate").value = tmrw;
}

function renderAppointments(rows) {
  document.getElementById("tblAppointments").innerHTML = rows.map(r => {
    const p = (r.patient && r.patient.person) || {};
    return `<tr class="hover:bg-slate-50"><td class="px-4 py-3 font-mono text-xs">${r.appointment_date}</td><td class="px-4 py-3 font-semibold">${(r.start_time || "").slice(0,5)}</td><td class="px-4 py-3 font-semibold">${p.first_name || ""} ${p.last_name || ""}</td><td class="px-4 py-3 font-mono text-xs text-teal-700">${r.created_by || "system"}</td><td class="px-4 py-3">${badge(r.status, statusTone(r.status))}</td></tr>`;
  }).join("") || emptyRow(5);
}

function renderCriticalLabs(rows) {
  document.getElementById("tblCriticalLabs").innerHTML = rows.map(r => `
    <tr class="hover:bg-rose-50/40"><td class="px-4 py-3 font-mono text-xs">${r.order_no}</td><td class="px-4 py-3 font-semibold">${r.patient_name}</td><td class="px-4 py-3">${r.test_name}</td><td class="px-4 py-3 font-bold">${r.result_value}</td><td class="px-4 py-3">${badge(r.abnormal_flag, "red")}</td></tr>`).join("") || emptyRow(5);
}

function renderExpiringStock(rows) {
  document.getElementById("tblExpiringStock").innerHTML = rows.map(r => `
    <tr class="hover:bg-amber-50/40"><td class="px-4 py-3 font-semibold">${r.brand_name}</td><td class="px-4 py-3 font-mono text-xs">${r.batch_no}</td><td class="px-4 py-3 font-bold">${r.days_to_expiry}d</td><td class="px-4 py-3">${r.quantity_on_hand}</td><td class="px-4 py-3">${badge(r.status, statusTone(r.status))}</td></tr>`).join("") || emptyRow(5);
}

function renderBloodStock(rows) {
  document.getElementById("tblBloodStock").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50"><td class="px-4 sm:px-6 py-3 font-semibold">${r.blood_bank_name}</td><td class="px-4 sm:px-6 py-3">${badge(r.blood_group, "red")}</td><td class="px-4 sm:px-6 py-3">${r.component_type}</td><td class="px-4 sm:px-6 py-3">${badge(r.unit_status, statusTone(r.unit_status))}</td><td class="px-4 sm:px-6 py-3 font-bold">${r.unit_count}</td><td class="px-4 sm:px-6 py-3 font-mono text-xs">${r.earliest_expiry}</td></tr>`).join("") || emptyRow(6);
}

function renderRevenue(rows) {
  document.getElementById("tblRevenue").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50"><td class="px-4 sm:px-6 py-3 font-semibold">${r.facility_name}</td><td class="px-4 sm:px-6 py-3 font-semibold">${fmtMoney(r.total_billed)}</td><td class="px-4 sm:px-6 py-3 text-emerald-600 font-semibold">${fmtMoney(r.total_paid)}</td><td class="px-4 sm:px-6 py-3 text-rose-600 font-semibold">${fmtMoney(r.balance_due)}</td><td class="px-4 sm:px-6 py-3">${badge(r.pending_claims + " Pending", r.pending_claims > 0 ? "amber" : "green")}</td></tr>`).join("") || emptyRow(5);
}

function renderAuditLog(rows) {
  document.getElementById("tblAuditLog").innerHTML = rows.map(r => `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 font-mono text-[11px] text-slate-500">${new Date(r.changed_at).toLocaleString()}</td>
      <td class="px-4 py-3 font-semibold text-teal-700">${r.user_account ? r.user_account.username : "system"}</td>
      <td class="px-4 py-3 font-mono text-xs">${r.table_name}</td>
      <td class="px-4 py-3 font-mono text-xs">#${r.record_key}</td>
      <td class="px-4 py-3">${badge(r.action_type, "purple")}</td>
      <td class="px-4 py-3 text-slate-600">${r.access_reason || "—"}</td>
    </tr>`).join("") || emptyRow(6);
}

// ================= LIVE FORMS (WITH AUDIT LOGGING) =================
document.getElementById("patientForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = document.getElementById("patientFormMsg");
  const fd = new FormData(e.target);
  const actor = currentUser ? currentUser.username : "portal";

  const { data: personData, error: pErr } = await sb.from("person").insert({
    city_id: 1, identity_status: "Verified", cnic: fd.get("cnic"),
    first_name: fd.get("first_name"), last_name: fd.get("last_name"),
    full_name_ur: (fd.get("full_name_ur") || "").trim() || null,
    address_ur: (fd.get("address_ur") || "").trim() || null,
    preferred_language: fd.get("preferred_language") || "Urdu",
    gender: fd.get("gender"), created_by: actor
  }).select("person_id").single();

  if (pErr) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ PostgreSQL Blocked (BR01):</strong> ${pErr.message}`;
    msg.classList.remove("hidden");
    return;
  }

  const nhn = `NHN-PK-${String(personData.person_id).padStart(4, "0")}`;
  const { error: patErr } = await sb.from("patient").insert({
    patient_id: personData.person_id, registering_facility_id: 1,
    national_health_no: nhn, blood_group: fd.get("blood_group"),
    patient_category: "Citizen", created_by: actor
  });

  if (patErr) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ Error:</strong> ${patErr.message}`;
  } else {
    await logAudit("patient", personData.person_id, "INSERT", `Registered patient ${fd.get("first_name")} ${fd.get("last_name")} (${nhn})`);
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-emerald-50 border border-emerald-200 text-emerald-800";
    msg.innerHTML = `<strong>✅ Patient Registered &amp; Logged!</strong> ID: <code>${nhn}</code>`;
    e.target.reset();
    loadAllData();
  }
  msg.classList.remove("hidden");
});

document.getElementById("apptForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = document.getElementById("apptFormMsg");
  const fd = new FormData(e.target);
  const actor = currentUser ? currentUser.username : "portal";

  const { data, error } = await sb.from("appointment").insert({
    patient_id: Number(fd.get("patient_id")),
    schedule_id: Number(fd.get("schedule_id")),
    appointment_date: fd.get("appointment_date"),
    start_time: fd.get("start_time"),
    end_time: fd.get("end_time"),
    appointment_type: "New",
    booking_channel: "Online",
    status: "Confirmed",
    reason_for_visit: fd.get("reason_for_visit"),
    created_by: actor
  }).select("appointment_id").single();

  if (error) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ PostgreSQL Blocked (BR04):</strong> ${error.message}`;
  } else {
    await logAudit("appointment", data.appointment_id, "INSERT", `Booked appointment on ${fd.get("appointment_date")} at ${fd.get("start_time")}`);
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-emerald-50 border border-emerald-200 text-emerald-800";
    msg.innerHTML = `<strong>✅ Appointment #${data.appointment_id} Booked by ${actor}!</strong>`;
    loadAllData();
  }
  msg.classList.remove("hidden");
});

document.getElementById("referralForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = document.getElementById("referralFormMsg");
  const fd = new FormData(e.target);
  const actor = currentUser ? currentUser.username : "portal";

  const { data, error } = await sb.from("referral").insert({
    patient_id: Number(fd.get("patient_id")),
    origin_facility_id: Number(fd.get("origin_facility_id")),
    destination_facility_id: Number(fd.get("destination_facility_id")),
    referring_doctor_id: 1,
    referral_no: `REF-${Date.now().toString().slice(-5)}`,
    urgency: fd.get("urgency"),
    referral_reason: fd.get("referral_reason"),
    created_by: actor
  }).select("referral_id").single();

  if (error) {
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-rose-50 border border-rose-200 text-rose-800";
    msg.innerHTML = `<strong>❌ PostgreSQL Blocked (BR05):</strong> ${error.message}`;
  } else {
    await logAudit("referral", data.referral_id, "INSERT", `Issued ${fd.get("urgency")} referral`);
    msg.className = "mt-3 p-3 rounded-lg text-xs bg-emerald-50 border border-emerald-200 text-emerald-800";
    msg.innerHTML = `<strong>✅ Referral #${data.referral_id} Issued &amp; Logged!</strong>`;
    e.target.reset();
    loadAllData();
  }
  msg.classList.remove("hidden");
});

// ================= MEDINEST AI CHATBOT (LIVE POSTGRESQL) =================
function appendChat(role, html) {
  const box = document.getElementById("chatMessages");
  const div = document.createElement("div");
  div.className = role === "user"
    ? "ml-8 bg-teal-600 text-white rounded-xl p-2.5 text-right"
    : "mr-4 bg-white border border-slate-200 rounded-xl p-3 text-slate-700";
  div.innerHTML = html;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

window.askBot = function(question) {
  appendChat("user", question);
  const q = question.toLowerCase();
  let reply = "";

  if (q.includes("bed") || q.includes("free") || q.includes("occup")) {
    const avail = (liveCache.beds || []).filter(b => b.status === "Available");
    reply = `<strong>🛏️ Live Bed Status:</strong> ${avail.length} beds are currently <strong>Available</strong> out of ${(liveCache.beds || []).length} total:<br/>` +
      avail.map(b => `• <strong>${b.bed_no}</strong> (${b.ward ? b.ward.ward_name : ""}, ${b.bed_type})`).join("<br/>");
  } else if (q.includes("doc") || q.includes("fcps") || q.includes("mbbs") || q.includes("special")) {
    const docs = liveCache.doctors || [];
    reply = `<strong>🩺 Active Doctors (${docs.length}):</strong><br/>` +
      docs.map(d => {
        const p = (d.staff && d.staff.person) || {};
        return `• <strong>Dr. ${p.first_name || ""} ${p.last_name || ""}</strong> — ${d.qualification || "MBBS"} (${d.specialty ? d.specialty.specialty_name : ""})`;
      }).join("<br/>");
  } else if (q.includes("dengue") || q.includes("diag")) {
    const diags = liveCache.diagnoses || [];
    reply = `<strong>🦟 Diagnoses Summary:</strong><br/>` +
      diags.map(d => `• <strong>${d.icd_code}</strong> (${d.description}): <strong>${d.case_count}</strong> cases ${d.is_notifiable ? "🔴 <em>Notifiable</em>" : ""}`).join("<br/>");
  } else if (q.includes("lab") || q.includes("alert") || q.includes("crit") || q.includes("licen")) {
    const labs = liveCache.critLabs || [];
    const lics = liveCache.licences || [];
    reply = `<strong>🚨 Active Safety Alerts:</strong><br/>` +
      labs.map(l => `• Critical Lab: <strong>${l.test_name}</strong> for ${l.patient_name} (${l.result_value} — ${l.abnormal_flag})`).join("<br/>") +
      (lics.length ? "<br/>" + lics.map(l => `• Expiring Licence: <strong>${l.staff_name}</strong> (${l.role}, expires ${l.expiry_date})`).join("<br/>") : "");
  } else if (q.includes("stock") || q.includes("expir") || q.includes("med") || q.includes("recall")) {
    const st = liveCache.expStock || [];
    reply = `<strong>💊 Pharmacy Alerts (${st.length}):</strong><br/>` +
      st.map(s => `• <strong>${s.brand_name}</strong> (${s.batch_no}) — ${s.status}, ${s.days_to_expiry} days left, Qty ${s.quantity_on_hand}`).join("<br/>");
  } else if (q.includes("rev") || q.includes("bill") || q.includes("money") || q.includes("claim")) {
    const rev = liveCache.revenue || [];
    reply = `<strong>💳 Facility Revenue:</strong><br/>` +
      rev.map(r => `• <strong>${r.facility_name}</strong>: Billed PKR ${fmtMoney(r.total_billed)}, Paid PKR ${fmtMoney(r.total_paid)}, Due PKR ${fmtMoney(r.balance_due)}`).join("<br/>");
  } else if (q.includes("blood")) {
    const bl = liveCache.blood || [];
    reply = `<strong>🩸 Blood Bank Stock:</strong><br/>` +
      bl.map(b => `• <strong>${b.blood_group}</strong> ${b.component_type} (${b.unit_status}) — ${b.unit_count} unit(s) at ${b.blood_bank_name}`).join("<br/>");
  } else {
    reply = `I can query your live MediNest database! Try asking about <strong>free beds</strong>, <strong>MBBS/FCPS doctors</strong>, <strong>dengue cases</strong>, <strong>critical labs</strong>, <strong>expiring stock</strong>, <strong>blood bank</strong>, or <strong>revenue</strong>.`;
  }

  setTimeout(() => appendChat("bot", reply), 180);
};

document.getElementById("chatToggleBtn").addEventListener("click", () => document.getElementById("chatWidget").classList.toggle("hidden"));
document.getElementById("chatCloseBtn").addEventListener("click", () => document.getElementById("chatWidget").classList.add("hidden"));
document.getElementById("chatForm").addEventListener("submit", e => {
  e.preventDefault();
  const inp = document.getElementById("chatInput");
  if (!inp.value.trim()) return;
  askBot(inp.value.trim());
  inp.value = "";
});

// ================= NAV, MOBILE DRAWER & CONFIG =================
const sidebarEl = document.getElementById("sidebar");
const overlayEl = document.getElementById("mobileOverlay");
const closeDrawer = () => { sidebarEl.classList.add("-translate-x-full"); overlayEl.classList.add("hidden"); };
document.getElementById("openSidebarBtn").addEventListener("click", () => { sidebarEl.classList.remove("-translate-x-full"); overlayEl.classList.remove("hidden"); });
document.getElementById("closeSidebarBtn").addEventListener("click", closeDrawer);
overlayEl.addEventListener("click", closeDrawer);

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    if (currentUser && !getAllowedTabs(currentUser.role_name).includes(tab)) return;
    document.querySelectorAll(".nav-btn").forEach(b => { b.classList.remove("nav-active"); b.classList.add("text-slate-600"); });
    btn.classList.add("nav-active"); btn.classList.remove("text-slate-600");
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById(`tab-${tab}`).classList.remove("hidden");
    document.getElementById("pageTitle").textContent = TAB_TITLES[tab];
    closeDrawer();
    if (tab === "facilities" && facilityMap) setTimeout(() => facilityMap.invalidateSize(), 200);
  });
});

document.getElementById("patientSearch").addEventListener("input", e => {
  const q = e.target.value.toLowerCase();
  renderPatients((liveCache.patients || []).filter(r => {
    const p = r.person || {};
    return `${p.first_name || ""} ${p.last_name || ""} ${p.full_name_ur || ""} ${p.preferred_language || ""} ${p.cnic || ""} ${r.national_health_no || ""}`.toLowerCase().includes(q);
  }));
});

const openCfg = () => {
  const { url, key } = getCredentials();
  document.getElementById("cfgUrl").value = url;
  document.getElementById("cfgKey").value = key.includes("PASTE_YOUR_") ? "" : key;
  document.getElementById("configModal").classList.remove("hidden");
};
document.getElementById("openConfigBtn").addEventListener("click", openCfg);
document.getElementById("loginConfigBtn").addEventListener("click", openCfg);
document.getElementById("closeConfigBtn").addEventListener("click", () => document.getElementById("configModal").classList.add("hidden"));
document.getElementById("saveConfigBtn").addEventListener("click", () => {
  localStorage.setItem("medinest_sb_url", document.getElementById("cfgUrl").value.trim());
  localStorage.setItem("medinest_sb_key", document.getElementById("cfgKey").value.trim());
  document.getElementById("configModal").classList.add("hidden");
  if (currentUser) loadAllData();
});
document.getElementById("refreshBtn").addEventListener("click", loadAllData);

// Restore session if logged in
const savedUser = localStorage.getItem("medinest_user");
if (savedUser) {
  try { currentUser = JSON.parse(savedUser); applyLoggedInUI(); loadAllData(); } catch (_) {}
}


// ================= ISLAMABAD / RAWALPINDI CITY SWITCHER =================
let selectedCity = "All";

function filterByCity(facilities, cityFilter) {
  if (cityFilter === "All") return facilities;
  if (cityFilter === "Other") {
    return facilities.filter(f => {
      const cn = (f.city && f.city.city_name) || "";
      return cn !== "Islamabad" && cn !== "Rawalpindi";
    });
  }
  return facilities.filter(f => ((f.city && f.city.city_name) || "").toLowerCase() === cityFilter.toLowerCase());
}

function getFacilityBedCounts(f) {
  const wards = f.ward || [];
  let total = 0, avail = 0, occ = 0;
  wards.forEach(w => {
    (w.bed || []).forEach(b => {
      total++;
      if (b.status === "Available") avail++;
      if (b.status === "Occupied") occ++;
    });
  });
  return { total, avail, occ, wardCount: wards.length };
}

function renderCityFacilities(cityFilter) {
  selectedCity = cityFilter;
  const rows = filterByCity(liveCache.facilities || [], cityFilter);

  const heading = document.getElementById("mapHeading");
  const summary = document.getElementById("citySummaryText");
  if (heading) {
    heading.textContent = cityFilter === "All"
      ? "🗺️ Live National Facility Map (All Cities)"
      : `🗺️ ${cityFilter} Healthcare Facilities Map (${rows.length} Facilities)`;
  }
  const totBeds = rows.reduce((s, f) => s + getFacilityBedCounts(f).total, 0);
  const avBeds = rows.reduce((s, f) => s + getFacilityBedCounts(f).avail, 0);
  if (summary) {
    summary.textContent = `Showing ${rows.length} facilities · ${avBeds} available beds out of ${totBeds} total beds`;
  }

  // Render rich cards for every facility in selected city
  const cardsEl = document.getElementById("cityFacilityCards");
  if (cardsEl) {
    cardsEl.innerHTML = rows.map(f => {
      const cn = (f.city && f.city.city_name) || "Pakistan";
      const bc = getFacilityBedCounts(f);
      const gmaps = f.latitude && f.longitude
        ? `https://www.google.com/maps/dir/?api=1&destination=${f.latitude},${f.longitude}`
        : "#";
      return `
        <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-4 hover:border-purple-300 transition flex flex-col justify-between">
          <div>
            <div class="flex items-start justify-between gap-2 mb-2">
              <h4 class="font-bold text-slate-900 text-sm leading-snug">${f.facility_name}</h4>
              ${badge(f.facility_type, statusTone(f.facility_type))}
            </div>
            <p class="text-xs text-slate-500 mb-2">📍 ${f.area || f.street_address || cn}, <strong>${cn}</strong></p>
            <div class="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 bg-slate-50 rounded-lg p-2.5 mb-3">
              <div><span class="text-slate-400">Ownership:</span> <strong>${f.ownership_type}</strong></div>
              <div><span class="text-slate-400">Care:</span> <strong>${f.care_level}</strong></div>
              <div><span class="text-slate-400">Emergency:</span> <strong>${f.has_emergency_unit ? "24/7 ER" : "No ER"}</strong></div>
              <div><span class="text-slate-400">Beds:</span> <strong class="text-emerald-700">${bc.avail} Free</strong> / ${bc.total}</div>
              <div class="col-span-2"><span class="text-slate-400">Phone:</span> <strong>${f.contact_phone || "—"}</strong> · <span class="font-mono text-[10px]">${f.moh_registration_code}</span></div>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <button onclick="focusFacilityOnMap(${f.latitude || 0}, ${f.longitude || 0})" class="text-teal-700 font-semibold hover:underline">🎯 Map</button>
            <button onclick="selectHospitalBeds(${f.facility_id})" class="text-emerald-700 font-semibold hover:underline">🛏️ View Beds</button>
            <a href="${gmaps}" target="_blank" class="px-2.5 py-1 rounded-md bg-teal-50 hover:bg-purple-100 text-teal-700 font-semibold">Directions ↗</a>
          </div>
        </div>`;
    }).join("") || `<div class="col-span-full text-center text-xs text-slate-400 py-6">No facilities found for ${cityFilter}.</div>`;
  }

  // Render filtered directory table
  document.getElementById("tblFacilities").innerHTML = rows.map(f => {
    const cn = (f.city && f.city.city_name) || "—";
    const bc = getFacilityBedCounts(f);
    const mapLink = f.latitude && f.longitude
      ? `<a href="https://www.google.com/maps/dir/?api=1&destination=${f.latitude},${f.longitude}" target="_blank" class="text-teal-600 hover:underline font-semibold">📍 Directions</a>`
      : "—";
    return `<tr class="hover:bg-slate-50">
      <td class="px-4 py-3 font-semibold text-teal-700">${cn}</td>
      <td class="px-4 py-3 font-semibold text-slate-900">${f.facility_name}</td>
      <td class="px-4 py-3">${badge(f.facility_type, statusTone(f.facility_type))}</td>
      <td class="px-4 py-3 text-xs text-slate-600">${f.area || "—"}<br/><span class="font-mono text-[11px]">${f.contact_phone || ""}</span></td>
      <td class="px-4 py-3 font-semibold"><span class="text-emerald-600">${bc.avail}</span> / ${bc.total}</td>
      <td class="px-4 py-3">${mapLink}</td>
    </tr>`;
  }).join("") || emptyRow(6);

  renderMap(rows);
}

window.focusFacilityOnMap = function(lat, lng) {
  if (facilityMap && lat && lng) {
    facilityMap.setView([lat, lng], 14, { animate: true });
    document.getElementById("facilityMap").scrollIntoView({ behavior: "smooth", block: "center" });
  }
};

document.querySelectorAll(".city-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".city-btn").forEach(b => {
      b.classList.remove("bg-teal-600", "text-white", "shadow-sm");
      b.classList.add("bg-slate-100", "text-slate-700");
    });
    btn.classList.add("bg-teal-600", "text-white", "shadow-sm");
    btn.classList.remove("bg-slate-100", "text-slate-700");
    renderCityFacilities(btn.dataset.city);
  });
});

// ================= OVERRIDE askBot TO CALL REAL GEMINI API (/api/chat) =================
const localFallbackAskBot = window.askBot;
window.askBot = async function(question) {
  appendChat("user", question);
  const thinkingId = "thinking-" + Date.now();
  const box = document.getElementById("chatMessages");
  const tDiv = document.createElement("div");
  tDiv.id = thinkingId;
  tDiv.className = "mr-4 bg-white border border-slate-200 rounded-xl p-2.5 text-slate-400 italic";
  tDiv.textContent = "✨ Gemini is checking live MediNest data...";
  box.appendChild(tDiv);
  box.scrollTop = box.scrollHeight;

  try {
    const dbContext = {
      facilities: (liveCache.facilities || []).map(f => ({
        name: f.facility_name,
        city: f.city ? f.city.city_name : "",
        type: f.facility_type,
        ownership: f.ownership_type,
        care_level: f.care_level,
        area: f.area,
        phone: f.contact_phone,
        beds: getFacilityBedCounts(f)
      })),
      patients: (liveCache.patients || []).map(pt => ({
        nhn: pt.national_health_no,
        name: pt.person ? `${pt.person.first_name} ${pt.person.last_name || ""}`.trim() : "",
        urdu_name: pt.person ? pt.person.full_name_ur : null,
        language: pt.person ? pt.person.preferred_language : "Urdu",
        blood_group: pt.blood_group
      })),
      doctors: (liveCache.doctors || []).map(d => ({
        name: d.staff && d.staff.person ? `Dr. ${d.staff.person.first_name} ${d.staff.person.last_name || ""}` : "",
        qualification: d.qualification,
        specialty: d.specialty ? d.specialty.specialty_name : "",
        grade: d.doctor_grade,
        fee_pkr: d.consultation_fee
      })),
      diagnoses: liveCache.diagnoses || [],
      critical_labs: liveCache.critLabs || [],
      expiring_licences: liveCache.licences || [],
      expiring_stock: liveCache.expStock || [],
      blood_stock: liveCache.blood || [],
      revenue: liveCache.revenue || []
    };

    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, dbContext })
    });
    const rawText = await res.text();
    let data = {};
    try { data = JSON.parse(rawText); } catch (_) {}
    const el = document.getElementById(thinkingId);
    if (el) el.remove();

    if (res.ok && data.reply) {
      const formatted = data.reply
        .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br/>");
      appendChat("bot", `<span class="text-[10px] font-bold text-teal-600 uppercase">✨ Gemini Live DB</span><div dir="auto" class="mt-1 leading-relaxed">${formatted}</div>`);
      return;
    }
    throw new Error(data.error || `HTTP ${res.status} from /api/chat`);
  } catch (err) {
    const el = document.getElementById(thinkingId);
    if (el) el.remove();
    const q = question.toLowerCase();
    const avail = (liveCache.beds || []).filter(b => b.status === "Available");
    let localReply = "";
    if (/^(hi|hello|hey|salam|assalam|سلام)/.test(q.trim())) {
      localReply = `Hello! I'm MediNest AI. You can ask me about <strong>free beds</strong>, <strong>doctors</strong>, <strong>appointments</strong>, <strong>Islamabad/Rawalpindi hospitals</strong>, <strong>dengue cases</strong>, or <strong>safety alerts</strong>.`;
    } else if (q.includes("appoint") || q.includes("book")) {
      const docs = (liveCache.doctors || []).slice(0, 4).map(d => {
        const p = d.staff && d.staff.person;
        return `• <strong>Dr. ${p ? p.first_name + " " + (p.last_name || "") : "Specialist"}</strong> (${d.specialty ? d.specialty.specialty_name : ""}) — PKR ${fmtMoney(d.consultation_fee)}`;
      }).join("<br/>");
      localReply = `To book an appointment, open the <strong>Appointments &amp; Referrals</strong> tab.<br/>Available specialists:<br/>${docs}`;
    } else if (q.includes("bed")) {
      localReply = `<strong>🛏️ Available Beds (${avail.length}):</strong><br/>` +
        avail.slice(0, 6).map(b => `• <strong>${b.bed_no}</strong> (${b.ward ? b.ward.ward_name : ""}) — ${b.bed_type}, PKR ${fmtMoney(b.daily_charge)}/day`).join("<br/>");
    } else if (q.includes("doc")) {
      localReply = `<strong>🩺 Specialists (${(liveCache.doctors || []).length}):</strong><br/>` +
        (liveCache.doctors || []).slice(0, 6).map(d => `• <strong>Dr. ${d.staff?.person?.first_name || ""} ${d.staff?.person?.last_name || ""}</strong> (${d.qualification || "MBBS"}, ${d.specialty?.specialty_name || ""}) — PKR ${fmtMoney(d.consultation_fee)}`).join("<br/>");
    } else if (q.includes("alert") || q.includes("lab") || q.includes("licen")) {
      localReply = `<strong>🚨 Active Alerts:</strong> ${(liveCache.critLabs || []).length} critical lab(s) and ${(liveCache.licences || []).length} expiring licence(s).`;
    } else {
      localReply = `Currently <strong>${(liveCache.facilities || []).length}</strong> facilities and <strong>${avail.length}</strong> available beds are live in MediNest.`;
    }
    appendChat("bot", `${localReply}<div class="mt-2 pt-1.5 border-t border-slate-100 text-[10px] text-rose-600">⚠️ Gemini API fallback: ${err.message}</div>`);
  }
};


// ================= CLEAN HOSPITAL-FILTERED BED BOARD (LIVE POSTGRESQL QUERY) =================
let selectedBedHospitalId = null;

function populateBedHospitalDropdown(preferredCity = null) {
  const sel = document.getElementById("bedHospitalFilter");
  if (!sel) return;

  const hospitals = (liveCache.facilities || []).filter(f => f.facility_type === "Hospital");
  if (!hospitals.length) {
    sel.innerHTML = `<option value="">No hospitals found</option>`;
    return;
  }

  // Group hospitals cleanly by city so it's effortless to find Islamabad vs Rawalpindi
  const groups = { Islamabad: [], Rawalpindi: [], Other: [] };
  hospitals.forEach(h => {
    const cityName = (h.city && h.city.city_name) || "";
    if (cityName === "Islamabad") groups.Islamabad.push(h);
    else if (cityName === "Rawalpindi") groups.Rawalpindi.push(h);
    else groups.Other.push(h);
  });

  let optionsHtml = "";
  if (groups.Islamabad.length) {
    optionsHtml += `<optgroup label="📍 Islamabad (${groups.Islamabad.length})">` +
      groups.Islamabad.map(h => `<option value="${h.facility_id}">${h.facility_name}</option>`).join("") +
      `</optgroup>`;
  }
  if (groups.Rawalpindi.length) {
    optionsHtml += `<optgroup label="📍 Rawalpindi (${groups.Rawalpindi.length})">` +
      groups.Rawalpindi.map(h => `<option value="${h.facility_id}">${h.facility_name}</option>`).join("") +
      `</optgroup>`;
  }
  if (groups.Other.length) {
    optionsHtml += `<optgroup label="🏙️ Lahore & Karachi (${groups.Other.length})">` +
      groups.Other.map(h => `<option value="${h.facility_id}">${h.facility_name}</option>`).join("") +
      `</optgroup>`;
  }
  sel.innerHTML = optionsHtml;

  // Pick city's first hospital if user just switched cities, else preserve current selection, else default to first hospital (PIMS)
  if (preferredCity && preferredCity !== "All" && groups[preferredCity] && groups[preferredCity].length) {
    selectedBedHospitalId = String(groups[preferredCity][0].facility_id);
  } else if (!selectedBedHospitalId || !hospitals.some(h => String(h.facility_id) === String(selectedBedHospitalId))) {
    selectedBedHospitalId = String(hospitals[0].facility_id);
  }
  sel.value = selectedBedHospitalId;
}

async function renderFilteredBedGrid() {
  const sel = document.getElementById("bedHospitalFilter");
  const statSel = document.getElementById("bedStatusFilter");
  const grid = document.getElementById("bedGrid");
  const banner = document.getElementById("bedHospitalBanner");
  const summaryEl = document.getElementById("bedBoardSummary");
  if (!sel || !grid) return;

  const hospVal = sel.value || selectedBedHospitalId;
  if (!hospVal) {
    grid.innerHTML = `<div class="text-center text-xs text-slate-400 py-8">Select a hospital above to view its beds.</div>`;
    return;
  }
  selectedBedHospitalId = String(hospVal);
  const statVal = statSel ? statSel.value : "ALL";

  const hospital = (liveCache.facilities || []).find(f => String(f.facility_id) === selectedBedHospitalId);
  const hospName = hospital ? hospital.facility_name : "Selected Hospital";
  const cityName = (hospital && hospital.city && hospital.city.city_name) || "";

  // Live parameterized PostgreSQL INNER JOIN query for ONLY this hospital's beds
  grid.innerHTML = `<div class="text-center text-xs text-slate-400 py-6">Loading live beds for ${hospName}...</div>`;
  let query = sb
    .from("bed")
    .select("bed_id, bed_no, bed_type, status, daily_charge, ward!inner(ward_id, ward_name, ward_type, facility_id)")
    .eq("ward.facility_id", Number(selectedBedHospitalId))
    .order("bed_id");

  if (statVal !== "ALL") {
    query = query.eq("status", statVal);
  }

  const { data: bedsData, error } = await query;
  if (error) {
    grid.innerHTML = `<div class="text-center text-xs text-rose-500 py-6">Could not load beds: ${error.message}</div>`;
    return;
  }

  const beds = bedsData || [];
  const availCount = beds.filter(b => b.status === "Available").length;
  const occCount = beds.filter(b => b.status === "Occupied").length;

  if (summaryEl) {
    summaryEl.textContent = `Live PostgreSQL query for ${hospName} · Tap Available/Occupied to toggle`;
  }

  if (banner && hospital) {
    const mapsUrl = (hospital.latitude && hospital.longitude)
      ? `https://www.google.com/maps/search/?api=1&query=${hospital.latitude},${hospital.longitude}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(hospName + " " + cityName)}`;
    banner.innerHTML = `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl bg-teal-50/60 border border-teal-100">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-bold text-slate-900 text-sm">${hospName}</span>
            ${cityName ? `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white text-teal-700 border border-teal-200">📍 ${cityName}</span>` : ""}
          </div>
          <p class="text-xs text-slate-600 mt-1">
            <span class="font-semibold text-emerald-700">${availCount} Available</span> ·
            <span class="font-semibold text-rose-600">${occCount} Occupied</span> ·
            <span class="text-slate-500">${beds.length} total shown</span>
          </p>
        </div>
        <a href="${mapsUrl}" target="_blank" rel="noopener"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-teal-700 border border-teal-200 hover:bg-teal-600 hover:text-white transition self-start sm:self-center">
          🗺️ Google Maps
        </a>
      </div>`;
  }

  if (!beds.length) {
    grid.innerHTML = `<div class="text-center text-xs text-slate-400 py-8 border border-dashed border-slate-200 rounded-xl">No beds match "${statVal}" in ${hospName}.</div>`;
    return;
  }

  // Group beds cleanly by Ward
  const wardsMap = new Map();
  beds.forEach(b => {
    const wName = (b.ward && b.ward.ward_name) || "General Ward";
    const wType = (b.ward && b.ward.ward_type) || "";
    if (!wardsMap.has(wName)) wardsMap.set(wName, { wardType: wType, beds: [] });
    wardsMap.get(wName).beds.push(b);
  });

  grid.innerHTML = Array.from(wardsMap.entries()).map(([wardName, info]) => {
    const wAvail = info.beds.filter(b => b.status === "Available").length;
    const cardsHtml = info.beds.map(b => {
      const canToggle = b.status === "Available" || b.status === "Occupied";
      return `<button ${canToggle ? `onclick="toggleBed(${b.bed_id}, '${b.bed_no}', '${b.status}')"` : "disabled"}
        class="p-4 rounded-xl border text-left transition ${canToggle ? "hover:border-teal-400 hover:shadow-sm cursor-pointer bg-white" : "opacity-75 cursor-not-allowed bg-slate-50"} border-slate-200 flex flex-col justify-between gap-2">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-slate-900 text-sm whitespace-nowrap">${b.bed_no}</span>
          <span class="whitespace-nowrap">${badge(b.status, statusTone(b.status))}</span>
        </div>
        <div class="text-[11px] text-teal-700 font-medium">${b.bed_type} · PKR ${fmtMoney(b.daily_charge)}/day</div>
      </button>`;
    }).join("");

    return `
      <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <div class="flex items-center justify-between gap-2 mb-3">
          <div class="flex items-center gap-2 flex-wrap">
            <h4 class="text-xs font-bold text-slate-800">🏥 ${wardName}</h4>
            ${info.wardType ? `<span class="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-200/70 text-slate-600">${info.wardType}</span>` : ""}
          </div>
          <span class="text-[11px] font-medium text-slate-500">${wAvail}/${info.beds.length} Available</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">${cardsHtml}</div>
      </div>`;
  }).join("");
}

window.selectHospitalBeds = function(facilityId) {
  selectedBedHospitalId = String(facilityId);
  const sel = document.getElementById("bedHospitalFilter");
  const statSel = document.getElementById("bedStatusFilter");
  if (statSel) statSel.value = "ALL";
  if (sel) {
    sel.value = selectedBedHospitalId;
    renderFilteredBedGrid();
    document.getElementById("bedBoardSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
};

document.getElementById("bedHospitalFilter")?.addEventListener("change", () => {
  selectedBedHospitalId = document.getElementById("bedHospitalFilter").value;
  renderFilteredBedGrid();
});
document.getElementById("bedStatusFilter")?.addEventListener("change", renderFilteredBedGrid);

// Sync city buttons so switching to Islamabad or Rawalpindi also switches the Bed Board to that city
document.querySelectorAll(".city-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    populateBedHospitalDropdown(btn.dataset.city);
    renderFilteredBedGrid();
  });
});

// Override renderBedGrid to populate grouped hospital dropdown & run live single-hospital query
renderBedGrid = function() {
  populateBedHospitalDropdown();
  renderFilteredBedGrid();
};


// ================= PERSONAL DOCTOR PORTAL (LIVE POSTGRESQL) =================
let activeDoctorId = null;

async function loadDoctorPortal() {
  if (!sb || !currentUser) return;

  // 1. Resolve doctor_id (equals person_id in S1/S2 specialization; fallback by name if session predates person_id)
  let docRow = null;
  if (currentUser.person_id) {
    const { data } = await sb
      .from("doctor")
      .select("doctor_id, qualification, doctor_grade, pmdc_registration_no, consultation_fee, specialty(specialty_name), staff(person(first_name, last_name))")
      .eq("doctor_id", currentUser.person_id)
      .maybeSingle();
    docRow = data;
  }
  if (!docRow && liveCache.doctors && liveCache.doctors.length) {
    docRow = liveCache.doctors.find(d => {
      const p = d.staff && d.staff.person;
      const full = p ? `${p.first_name} ${p.last_name || ""}`.trim().toLowerCase() : "";
      return full === (currentUser.full_name || "").toLowerCase();
    }) || liveCache.doctors[0];
  }
  if (!docRow) return;

  activeDoctorId = docRow.doctor_id;
  const p = (docRow.staff && docRow.staff.person) || {};
  const fullName = p.first_name ? `Dr. ${p.first_name} ${p.last_name || ""}`.trim() : `Dr. ${currentUser.full_name}`;
  const specName = (docRow.specialty && docRow.specialty.specialty_name) || "General Medicine";

  document.getElementById("docPortalName").textContent = fullName;
  document.getElementById("docPortalMeta").textContent = `${docRow.qualification || "MBBS"} · ${specName} · ${docRow.doctor_grade || "Consultant"}`;
  document.getElementById("docPortalFeeDisplay").textContent = `PKR ${fmtMoney(docRow.consultation_fee)}`;
  document.getElementById("docNewFeeInput").value = docRow.consultation_fee || "";
  document.getElementById("docKpiSpecialty").textContent = specName;
  document.getElementById("docKpiGrade").textContent = `${docRow.qualification || "MBBS"} · ${docRow.doctor_grade || "Consultant"}`;
  document.getElementById("docKpiPmdc").textContent = docRow.pmdc_registration_no || "—";

  // 2. Fetch this doctor's consultation schedules & staff assignments
  const [schedRes, assignRes] = await Promise.all([
    sb.from("consultation_schedule")
      .select("schedule_id, room_no, start_time, end_time, facility_id, healthcare_facility(facility_name, facility_type, city(city_name))")
      .eq("doctor_id", activeDoctorId),
    sb.from("staff_assignment")
      .select("assignment_id, facility_id, healthcare_facility(facility_name, facility_type, city(city_name))")
      .eq("staff_id", activeDoctorId)
  ]);

  const mySchedules = schedRes.data || [];
  const myAssignments = assignRes.data || [];

  // Merge unique facilities where this doctor works
  const facMap = new Map();
  myAssignments.forEach(a => {
    if (a.healthcare_facility) {
      facMap.set(a.facility_id, {
        name: a.healthcare_facility.facility_name,
        type: a.healthcare_facility.facility_type || "Facility",
        city: (a.healthcare_facility.city && a.healthcare_facility.city.city_name) || "",
        schedules: []
      });
    }
  });
  mySchedules.forEach(s => {
    const f = s.healthcare_facility;
    const fId = s.facility_id || 0;
    if (!facMap.has(fId)) {
      facMap.set(fId, {
        name: f ? f.facility_name : "Assigned Clinic",
        type: (f && f.facility_type) || "Clinic",
        city: (f && f.city && f.city.city_name) || "",
        schedules: []
      });
    }
    facMap.get(fId).schedules.push(`Room ${s.room_no || "OPD"} · ${(s.start_time || "").slice(0,5)}–${(s.end_time || "").slice(0,5)}`);
  });

  document.getElementById("docKpiClinics").textContent = facMap.size;
  const clinicsGrid = document.getElementById("docClinicsGrid");
  clinicsGrid.innerHTML = Array.from(facMap.values()).map(c => `
    <div class="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-2">
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="font-bold text-slate-900 text-sm">${c.name}</div>
          <div class="text-xs text-slate-500 mt-0.5">${c.city ? `📍 ${c.city}` : ""}</div>
        </div>
        ${badge(c.type, statusTone(c.type))}
      </div>
      <div class="text-xs text-teal-700 font-medium pt-2 border-t border-slate-200/70">
        ${c.schedules.length ? c.schedules.join(" · ") : "Active staff assignment on roster"}
      </div>
    </div>
  `).join("") || `<div class="col-span-full text-xs text-slate-400 py-6 text-center">No clinic assignments linked to this doctor yet.</div>`;

  // 3. Fetch ONLY this doctor's appointments (by his schedule_ids)
  const schedIds = mySchedules.map(s => s.schedule_id);
  const schedLookup = new Map(mySchedules.map(s => [s.schedule_id, s]));
  let myAppts = [];
  if (schedIds.length) {
    const { data: apptsData } = await sb
      .from("appointment")
      .select("appointment_id, schedule_id, appointment_date, start_time, status, reason_for_visit, patient(person(first_name, last_name, full_name_ur))")
      .in("schedule_id", schedIds)
      .order("appointment_date", { ascending: true });
    myAppts = apptsData || [];
  }

  const activeCount = myAppts.filter(a => a.status !== "Cancelled").length;
  document.getElementById("docKpiAppts").textContent = activeCount;

  const tbody = document.getElementById("tblDocMyAppts");
  tbody.innerHTML = myAppts.map(a => {
    const pat = (a.patient && a.patient.person) || {};
    const s = schedLookup.get(a.schedule_id);
    const facName = (s && s.healthcare_facility && s.healthcare_facility.facility_name) || "OPD";
    const roomStr = s && s.room_no ? `Room ${s.room_no}` : "";
    const urduSub = pat.full_name_ur ? `<div dir="rtl" class="urdu-text text-[11px] text-teal-700 text-left">${pat.full_name_ur}</div>` : "";
    const isCancelled = a.status === "Cancelled";
    const isConfirmed = a.status === "Confirmed";

    return `<tr class="hover:bg-slate-50">
      <td class="px-4 py-3 whitespace-nowrap">
        <div class="font-mono text-xs font-semibold text-slate-900">${a.appointment_date}</div>
        <div class="text-[11px] text-slate-500">${(a.start_time || "").slice(0,5)}</div>
      </td>
      <td class="px-4 py-3">
        <div class="font-semibold text-slate-900">${pat.first_name || ""} ${pat.last_name || ""}</div>
        ${urduSub}
      </td>
      <td class="px-4 py-3">
        <div class="text-xs font-medium text-slate-800">${facName}</div>
        <div class="text-[11px] text-slate-400">${roomStr}</div>
      </td>
      <td class="px-4 py-3 text-xs text-slate-600">${a.reason_for_visit || "Consultation"}</td>
      <td class="px-4 py-3">${badge(a.status, statusTone(a.status))}</td>
      <td class="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
        <button onclick="updateDoctorAppointment(${a.appointment_id}, 'Confirmed')" ${isConfirmed ? "disabled" : ""}
          class="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${isConfirmed ? "bg-slate-100 text-slate-400 cursor-not-allowed" : "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-600 hover:text-white cursor-pointer"}">
          ✅ Accept
        </button>
        <button onclick="updateDoctorAppointment(${a.appointment_id}, 'Cancelled')" ${isCancelled ? "disabled" : ""}
          class="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${isCancelled ? "bg-slate-100 text-slate-400 cursor-not-allowed" : "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-600 hover:text-white cursor-pointer"}">
          ❌ Cancel
        </button>
      </td>
    </tr>`;
  }).join("") || `<tr><td colspan="6" class="px-6 py-8 text-center text-xs text-slate-400">No upcoming appointments scheduled for you yet.</td></tr>`;
}

window.updateDoctorAppointment = async function(apptId, newStatus) {
  if (!sb) return;
  const msgEl = document.getElementById("docApptActionMsg");
  const { error } = await sb
    .from("appointment")
    .update({ status: newStatus })
    .eq("appointment_id", apptId);

  if (error) {
    if (msgEl) {
      msgEl.textContent = `Error: ${error.message}`;
      msgEl.className = "text-xs font-semibold px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200";
    }
    return;
  }

  await logAudit("appointment", apptId, "UPDATE", `Doctor set appointment #${apptId} to ${newStatus}`);
  if (msgEl) {
    msgEl.textContent = newStatus === "Confirmed" ? `✅ Appointment #${apptId} Accepted` : `❌ Appointment #${apptId} Cancelled`;
    msgEl.className = newStatus === "Confirmed"
      ? "text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200"
      : "text-xs font-semibold px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200";
  }
  await loadDoctorPortal();
};

document.getElementById("docSaveFeeBtn")?.addEventListener("click", async () => {
  if (!sb || !activeDoctorId) return;
  const feeVal = Number(document.getElementById("docNewFeeInput").value);
  if (Number.isNaN(feeVal) || feeVal < 0) return;

  const { error } = await sb
    .from("doctor")
    .update({ consultation_fee: feeVal })
    .eq("doctor_id", activeDoctorId);

  if (!error) {
    await logAudit("doctor", activeDoctorId, "UPDATE", `Updated consultation fee to PKR ${feeVal}`);
    document.getElementById("docPortalFeeDisplay").textContent = `PKR ${fmtMoney(feeVal)}`;
    const msgEl = document.getElementById("docApptActionMsg");
    if (msgEl) {
      msgEl.textContent = `✅ Fee updated to PKR ${fmtMoney(feeVal)} in PostgreSQL`;
      msgEl.className = "text-xs font-semibold px-3 py-1.5 rounded-lg bg-teal-50 text-teal-700 border border-teal-200";
    }
  }
});


// ================= V4 CINEMATIC TOASTS, PASSWORD CHANGE & HOSPITAL DOCTOR DIRECTORY =================
function showToast(message, tone = "teal") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const tones = {
    teal: "bg-slate-900 text-white border-teal-500/40",
    green: "bg-emerald-900 text-white border-emerald-400/40",
    amber: "bg-amber-900 text-white border-amber-400/40",
    red: "bg-rose-900 text-white border-rose-400/40"
  };
  const el = document.createElement("div");
  el.className = `toast-enter pointer-events-auto px-4 py-3 rounded-2xl border shadow-2xl text-xs font-semibold flex items-center gap-2 ${tones[tone] || tones.teal}`;
  el.innerHTML = `<span>${message}</span>`;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity 0.3s"; setTimeout(() => el.remove(), 320); }, 3200);
}

// --- Password Change Modal ---
const pwdModal = document.getElementById("passwordModal");
const openPwdModal = () => {
  if (!pwdModal) return;
  document.getElementById("changePasswordForm")?.reset();
  const msg = document.getElementById("pwdMsg");
  if (msg) msg.classList.add("hidden");
  pwdModal.classList.remove("hidden");
};
const closePwdModal = () => pwdModal?.classList.add("hidden");

document.getElementById("openPasswordBtn")?.addEventListener("click", openPwdModal);
document.getElementById("closePasswordModal")?.addEventListener("click", closePwdModal);
document.getElementById("cancelPasswordBtn")?.addEventListener("click", closePwdModal);
pwdModal?.addEventListener("click", e => { if (e.target === pwdModal) closePwdModal(); });

document.getElementById("changePasswordForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!sb || !currentUser) return;
  const nw = document.getElementById("pwdNew").value.trim();
  const cnf = document.getElementById("pwdConfirm").value.trim();
  const msg = document.getElementById("pwdMsg");

  if (nw.length < 6) {
    msg.className = "p-3 rounded-xl text-xs bg-rose-50 border border-rose-200 text-rose-700";
    msg.textContent = "New password must be at least 6 characters.";
    msg.classList.remove("hidden");
    return;
  }
  if (nw !== cnf) {
    msg.className = "p-3 rounded-xl text-xs bg-rose-50 border border-rose-200 text-rose-700";
    msg.textContent = "New password and confirmation do not match.";
    msg.classList.remove("hidden");
    return;
  }

  let hashed = nw;
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nw));
    hashed = "sha256:" + Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (_) {}

  const { error } = await sb
    .from("user_account")
    .update({ password_hash: hashed })
    .eq("user_id", currentUser.user_id);

  if (error) {
    msg.className = "p-3 rounded-xl text-xs bg-rose-50 border border-rose-200 text-rose-700";
    msg.textContent = `Could not update password: ${error.message}`;
    msg.classList.remove("hidden");
    return;
  }

  await logAudit("user_account", currentUser.user_id, "UPDATE", `Portal password changed by ${currentUser.username}`);
  closePwdModal();
  showToast("🔐 Password updated live in PostgreSQL & logged to Audit Trail!", "green");
});

// --- Hospital-by-Hospital Doctor Directory with Live Star Ratings ---
let doctorHospitalMap = new Map();
let selectedDocHospitalId = "ALL";
let activeModalDoctor = null;

async function syncDoctorHospitalLinks() {
  doctorHospitalMap = new Map();
  if (!sb) return;
  const { data: assigns } = await sb.from("staff_assignment").select("staff_id, facility_id");
  (assigns || []).forEach(a => {
    if (!doctorHospitalMap.has(a.staff_id)) doctorHospitalMap.set(a.staff_id, new Set());
    doctorHospitalMap.get(a.staff_id).add(Number(a.facility_id));
  });
  (liveCache.schedules || []).forEach(s => {
    if (s.doctor_id && s.facility_id) {
      if (!doctorHospitalMap.has(s.doctor_id)) doctorHospitalMap.set(s.doctor_id, new Set());
      doctorHospitalMap.get(s.doctor_id).add(Number(s.facility_id));
    }
  });
}

function buildDoctorDirectoryControls() {
  const hospitals = (liveCache.facilities || []).filter(f => f.facility_type === "Hospital");
  const sel = document.getElementById("docHospitalSelect");
  const pills = document.getElementById("docHospitalPills");
  if (!sel || !pills) return;

  sel.innerHTML = `<option value="ALL">All Hospitals (${hospitals.length})</option>` +
    hospitals.map(h => `<option value="${h.facility_id}">${h.facility_name}</option>`).join("");
  sel.value = selectedDocHospitalId;

  const allActive = selectedDocHospitalId === "ALL";
  let pillsHtml = `<button type="button" onclick="selectDoctorHospital('ALL')" class="px-3 py-1.5 rounded-full text-xs font-semibold transition ${allActive ? "bg-teal-600 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-teal-50 hover:text-teal-800"}">🌐 All Hospitals</button>`;
  pillsHtml += hospitals.map(h => {
    const active = String(selectedDocHospitalId) === String(h.facility_id);
    const shortName = h.facility_name.length > 26 ? h.facility_name.slice(0, 24) + "…" : h.facility_name;
    return `<button type="button" onclick="selectDoctorHospital('${h.facility_id}')" title="${h.facility_name}"
      class="px-3 py-1.5 rounded-full text-xs font-semibold transition ${active ? "bg-teal-600 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-teal-50 hover:text-teal-800"}">
      🏥 ${shortName}
    </button>`;
  }).join("");
  pills.innerHTML = pillsHtml;
}

window.selectDoctorHospital = function(facId) {
  selectedDocHospitalId = String(facId);
  const sel = document.getElementById("docHospitalSelect");
  if (sel) sel.value = selectedDocHospitalId;
  buildDoctorDirectoryControls();
  renderDoctorCards();
};

function renderDoctorCards() {
  const grid = document.getElementById("docCardsGrid");
  const summary = document.getElementById("docDirectorySummary");
  if (!grid) return;

  const q = (document.getElementById("docSearchInput")?.value || "").trim().toLowerCase();
  const facLookup = new Map((liveCache.facilities || []).map(f => [Number(f.facility_id), f.facility_name]));

  let docs = liveCache.doctors || [];
  if (selectedDocHospitalId !== "ALL") {
    const targetId = Number(selectedDocHospitalId);
    docs = docs.filter(d => {
      const set = doctorHospitalMap.get(d.doctor_id);
      return set && set.has(targetId);
    });
  }
  if (q) {
    docs = docs.filter(d => {
      const p = d.staff && d.staff.person;
      const str = `${p ? p.first_name + " " + (p.last_name || "") : ""} ${d.qualification || ""} ${d.specialty?.specialty_name || ""} ${d.pmdc_registration_no || ""}`.toLowerCase();
      return str.includes(q);
    });
  }

  if (summary) {
    const hospLabel = selectedDocHospitalId === "ALL" ? "all hospitals" : (facLookup.get(Number(selectedDocHospitalId)) || "selected hospital");
    summary.textContent = `Showing ${docs.length} specialist(s) at ${hospLabel} · Click any card for profile & live star rating`;
  }

  grid.innerHTML = docs.map(d => {
    const p = (d.staff && d.staff.person) || {};
    const fullName = `Dr. ${p.first_name || ""} ${p.last_name || ""}`.trim();
    const initials = `${(p.first_name || "D")[0]}${(p.last_name || "R")[0]}`.toUpperCase();
    const ratingVal = Number(d.rating || 4.7).toFixed(1);
    const revCount = d.review_count != null ? d.review_count : 32;
    const facIds = Array.from(doctorHospitalMap.get(d.doctor_id) || []);
    const facBadges = facIds.slice(0, 2).map(id => {
      const n = facLookup.get(id) || "";
      return n ? `<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-medium truncate max-w-[160px]">${n}</span>` : "";
    }).join("") + (facIds.length > 2 ? `<span class="px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 text-[10px] font-semibold">+${facIds.length - 2} more</span>` : "");

    return `<div onclick="openDoctorModal(${d.doctor_id})" class="glass-card float-card rounded-2xl p-4 cursor-pointer flex flex-col justify-between gap-3">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-slate-900 to-teal-700 text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-sm">${initials}</div>
          <div class="min-w-0">
            <h4 class="font-bold text-slate-900 text-sm truncate">${fullName}</h4>
            <p class="text-[11px] font-semibold text-teal-700 truncate">${d.specialty?.specialty_name || "Specialist"}</p>
            <p class="text-[11px] text-slate-500 truncate">${d.qualification || "MBBS"} · ${d.doctor_grade || "Consultant"}</p>
          </div>
        </div>
        <div class="text-right shrink-0">
          <div class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold">
            ★ ${ratingVal}
          </div>
          <div class="text-[10px] text-slate-400 mt-0.5">${revCount} reviews</div>
        </div>
      </div>
      <div class="flex flex-wrap gap-1.5">${facBadges || `<span class="text-[10px] text-slate-400">Hospital roster active</span>`}</div>
      <div class="flex items-center justify-between pt-2.5 border-t border-slate-100 text-xs">
        <span class="font-bold text-slate-800">PKR ${fmtMoney(d.consultation_fee)} <span class="text-[10px] font-normal text-slate-400">/ visit</span></span>
        <span class="text-teal-700 font-semibold text-[11px]">Profile &amp; Rate ★ →</span>
      </div>
    </div>`;
  }).join("") || `<div class="col-span-full text-center text-xs text-slate-400 py-10 border border-dashed border-slate-200 rounded-2xl">No doctors assigned to this hospital filter yet. Run the v4 Scale-Up SQL script in Supabase to populate hospital rosters!</div>`;
}

window.openDoctorModal = function(doctorId) {
  const doc = (liveCache.doctors || []).find(d => d.doctor_id === doctorId);
  if (!doc) return;
  activeModalDoctor = doc;
  const p = (doc.staff && doc.staff.person) || {};
  const fullName = `Dr. ${p.first_name || ""} ${p.last_name || ""}`.trim();
  const initials = `${(p.first_name || "D")[0]}${(p.last_name || "R")[0]}`.toUpperCase();
  const ratingVal = Number(doc.rating || 4.7).toFixed(1);
  const revCount = doc.review_count != null ? doc.review_count : 32;
  const facLookup = new Map((liveCache.facilities || []).map(f => [Number(f.facility_id), f.facility_name]));
  const facIds = Array.from(doctorHospitalMap.get(doc.doctor_id) || []);

  document.getElementById("dmAvatar").textContent = initials;
  document.getElementById("dmName").textContent = fullName;
  document.getElementById("dmQualSpec").textContent = `${doc.qualification || "MBBS"} · ${doc.specialty?.specialty_name || "Specialist"}`;
  document.getElementById("dmRatingBadge").textContent = `★ ${ratingVal} (${revCount} reviews)`;
  document.getElementById("dmGrade").textContent = doc.doctor_grade || "Consultant";
  document.getElementById("dmPmdc").textContent = doc.pmdc_registration_no || "—";
  document.getElementById("dmFee").textContent = `PKR ${fmtMoney(doc.consultation_fee)}`;
  document.getElementById("dmHospitals").innerHTML = facIds.length
    ? facIds.map(id => `<span class="px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-semibold">🏥 ${facLookup.get(id) || "Hospital"}</span>`).join("")
    : `<span class="text-slate-400">No hospitals assigned yet</span>`;
  document.getElementById("dmStarHint").textContent = "Tap a star to submit rating";
  document.querySelectorAll("#dmStarRow .star-btn").forEach(b => b.classList.replace("text-amber-400", "text-slate-300"));
  document.getElementById("doctorDetailModal").classList.remove("hidden");
};

const docModal = document.getElementById("doctorDetailModal");
document.getElementById("closeDoctorModal")?.addEventListener("click", () => docModal?.classList.add("hidden"));
docModal?.addEventListener("click", e => { if (e.target === docModal) docModal.classList.add("hidden"); });

document.querySelectorAll("#dmStarRow .star-btn").forEach(btn => {
  btn.addEventListener("click", async () => {
    if (!sb || !activeModalDoctor) return;
    const stars = Number(btn.dataset.star);
    const oldRating = Number(activeModalDoctor.rating || 4.7);
    const oldCount = Number(activeModalDoctor.review_count || 32);
    const newCount = oldCount + 1;
    const newRating = Number((((oldRating * oldCount) + stars) / newCount).toFixed(1));

    document.querySelectorAll("#dmStarRow .star-btn").forEach(b => {
      const n = Number(b.dataset.star);
      b.classList.toggle("text-amber-400", n <= stars);
      b.classList.toggle("text-slate-300", n > stars);
    });

    const { error } = await sb
      .from("doctor")
      .update({ rating: newRating, review_count: newCount })
      .eq("doctor_id", activeModalDoctor.doctor_id);

    if (error) {
      document.getElementById("dmStarHint").textContent = `Run the v4 SQL script first (${error.message})`;
      return;
    }

    activeModalDoctor.rating = newRating;
    activeModalDoctor.review_count = newCount;
    document.getElementById("dmRatingBadge").textContent = `★ ${newRating.toFixed(1)} (${newCount} reviews)`;
    document.getElementById("dmStarHint").textContent = `Saved ${stars}★ rating live in PostgreSQL!`;
    await logAudit("doctor", activeModalDoctor.doctor_id, "UPDATE", `Rated doctor ${stars}/5 (new avg ${newRating})`);
    renderDoctorCards();
    showToast(`⭐ Saved ${stars}-star rating (Avg: ${newRating})`, "amber");
  });
});

document.getElementById("docHospitalSelect")?.addEventListener("change", e => selectDoctorHospital(e.target.value));
document.getElementById("docSearchInput")?.addEventListener("input", renderDoctorCards);

renderDoctors = async function() {
  await syncDoctorHospitalLinks();
  buildDoctorDirectoryControls();
  renderDoctorCards();
};


// ================= 15-CITY DROPDOWN & LIVE "PRESENT TODAY" DOCTOR TRACKING =================
let filterPresentTodayOnly = false;

function populate15CityDropdown() {
  const sel = document.getElementById("cityDropdownFilter");
  if (!sel) return;
  const cityCounts = new Map();
  (liveCache.facilities || []).forEach(f => {
    const cn = (f.city && f.city.city_name) || "Other";
    cityCounts.set(cn, (cityCounts.get(cn) || 0) + 1);
  });
  const sortedCities = Array.from(cityCounts.keys()).sort();
  sel.innerHTML = `<option value="All">All ${sortedCities.length} Cities (${(liveCache.facilities || []).length})</option>` +
    sortedCities.map(c => `<option value="${c}">📍 ${c} (${cityCounts.get(c)})</option>`).join("");
  if ([...sel.options].some(o => o.value === selectedCity)) {
    sel.value = selectedCity;
  }
}

document.getElementById("cityDropdownFilter")?.addEventListener("change", e => {
  const chosen = e.target.value;
  document.querySelectorAll(".city-btn").forEach(b => {
    const match = b.dataset.city === chosen;
    b.classList.toggle("bg-teal-600", match);
    b.classList.toggle("text-white", match);
    b.classList.toggle("shadow-sm", match);
    b.classList.toggle("bg-slate-100", !match);
    b.classList.toggle("text-slate-700", !match);
  });
  renderCityFacilities(chosen);
  if (typeof populateBedHospitalDropdown === "function") {
    populateBedHospitalDropdown(chosen);
    renderFilteredBedGrid();
  }
});

// Hook renderCityFacilities to keep the 15-city dropdown populated & synced
const _origRenderCityFacilities = renderCityFacilities;
renderCityFacilities = function(cityName) {
  _origRenderCityFacilities(cityName);
  populate15CityDropdown();
  const sel = document.getElementById("cityDropdownFilter");
  if (sel && [...sel.options].some(o => o.value === cityName)) sel.value = cityName;
};

// Toggle "Present Today Only" filter
document.getElementById("docPresentTodayBtn")?.addEventListener("click", () => {
  filterPresentTodayOnly = !filterPresentTodayOnly;
  const btn = document.getElementById("docPresentTodayBtn");
  if (btn) {
    btn.className = filterPresentTodayOnly
      ? "px-3 py-2 text-xs font-semibold rounded-xl border border-emerald-600 bg-emerald-600 text-white shadow-sm transition"
      : "px-3 py-2 text-xs font-semibold rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white transition";
  }
  renderDoctorCards();
});

function dutyBadgeHtml(status, shift) {
  const s = status || "On Duty";
  const sh = shift ? ` · ${shift}` : "";
  if (s === "On Duty")  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>Present Today${sh}</span>`;
  if (s === "On Call")  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">🟡 On Call${sh}</span>`;
  if (s === "On Leave") return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">🔴 On Leave</span>`;
  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">⚪ Off Duty</span>`;
}

// Enhance renderDoctorCards to show Live Today's Presence Banner + exact hospital today on every doctor card
renderDoctorCards = function() {
  const grid = document.getElementById("docCardsGrid");
  const summary = document.getElementById("docDirectorySummary");
  if (!grid) return;

  const allDocs = liveCache.doctors || [];
  const facLookup = new Map((liveCache.facilities || []).map(f => [Number(f.facility_id), f.facility_name]));

  // Update Today's Presence Banner
  const onDutyCnt = allDocs.filter(d => (d.duty_status || "On Duty") === "On Duty").length;
  const onCallCnt = allDocs.filter(d => d.duty_status === "On Call").length;
  const onLeaveCnt = allDocs.filter(d => d.duty_status === "On Leave").length;
  const todayStr = new Date().toLocaleDateString("en-PK", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const titleEl = document.getElementById("todayPresenceTitle");
  const statsEl = document.getElementById("todayPresenceStats");
  if (titleEl) titleEl.textContent = `Live Doctor Presence · ${todayStr}`;
  if (statsEl) {
    statsEl.innerHTML = `
      <span class="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 font-semibold">🟢 ${onDutyCnt} Present On Duty</span>
      <span class="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-200 font-semibold">🟡 ${onCallCnt} On Call</span>
      <span class="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/30 text-rose-200 font-semibold">🔴 ${onLeaveCnt} On Leave</span>
    `;
  }

  const q = (document.getElementById("docSearchInput")?.value || "").trim().toLowerCase();
  let docs = allDocs;

  if (selectedDocHospitalId !== "ALL") {
    const targetId = Number(selectedDocHospitalId);
    docs = docs.filter(d => {
      const set = doctorHospitalMap.get(d.doctor_id);
      return (set && set.has(targetId)) || Number(d.current_hospital_id) === targetId;
    });
  }
  if (filterPresentTodayOnly) {
    docs = docs.filter(d => {
      const isPresent = (d.duty_status || "On Duty") === "On Duty" || d.duty_status === "On Call";
      if (!isPresent) return false;
      if (selectedDocHospitalId !== "ALL") {
        return Number(d.current_hospital_id) === Number(selectedDocHospitalId);
      }
      return true;
    });
  }
  if (q) {
    docs = docs.filter(d => {
      const p = d.staff && d.staff.person;
      const todayHosp = facLookup.get(Number(d.current_hospital_id)) || "";
      const str = `${p ? p.first_name + " " + (p.last_name || "") : ""} ${d.qualification || ""} ${d.specialty?.specialty_name || ""} ${todayHosp}`.toLowerCase();
      return str.includes(q);
    });
  }

  if (summary) {
    const hospLabel = selectedDocHospitalId === "ALL" ? "all hospitals" : (facLookup.get(Number(selectedDocHospitalId)) || "selected hospital");
    summary.textContent = `Showing ${docs.length} specialist(s) at ${hospLabel}${filterPresentTodayOnly ? " (Present Today)" : ""} · Click any card for profile, duty status & rating`;
  }

  grid.innerHTML = docs.map(d => {
    const p = (d.staff && d.staff.person) || {};
    const fullName = `Dr. ${p.first_name || ""} ${p.last_name || ""}`.trim();
    const initials = `${(p.first_name || "D")[0]}${(p.last_name || "R")[0]}`.toUpperCase();
    const ratingVal = Number(d.rating || 4.7).toFixed(1);
    const revCount = d.review_count != null ? d.review_count : 32;
    const todayHospName = facLookup.get(Number(d.current_hospital_id)) || "PIMS Islamabad";
    const status = d.duty_status || "On Duty";
    const shift = d.duty_shift || "Morning";

    return `<div onclick="openDoctorModal(${d.doctor_id})" class="glass-card float-card rounded-2xl p-4 cursor-pointer flex flex-col justify-between gap-3">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-slate-900 to-teal-700 text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-sm">${initials}</div>
          <div class="min-w-0">
            <h4 class="font-bold text-slate-900 text-sm truncate">${fullName}</h4>
            <p class="text-[11px] font-semibold text-teal-700 truncate">${d.specialty?.specialty_name || "Specialist"}</p>
            <p class="text-[11px] text-slate-500 truncate">${d.qualification || "MBBS"} · ${d.doctor_grade || "Consultant"}</p>
          </div>
        </div>
        <div class="text-right shrink-0">
          <div class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold">★ ${ratingVal}</div>
          <div class="text-[10px] text-slate-400 mt-0.5">${revCount} reviews</div>
        </div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
        <div>${dutyBadgeHtml(status, shift)}</div>
        <div class="text-[11px] text-slate-700 font-medium truncate">📍 Today: <strong>${status === "On Leave" ? "Not in hospital (Leave)" : todayHospName}</strong></div>
      </div>
      <div class="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
        <span class="font-bold text-slate-800">PKR ${fmtMoney(d.consultation_fee)} <span class="text-[10px] font-normal text-slate-400">/ visit</span></span>
        <span class="text-teal-700 font-semibold text-[11px]">Profile &amp; Rate ★ →</span>
      </div>
    </div>`;
  }).join("") || `<div class="col-span-full text-center text-xs text-slate-400 py-10 border border-dashed border-slate-200 rounded-2xl">No doctors match this hospital / presence filter.</div>`;
};

// Enhance openDoctorModal to display & update Today's Duty Location & Status
const _origOpenDoctorModal = window.openDoctorModal;
window.openDoctorModal = function(doctorId) {
  _origOpenDoctorModal(doctorId);
  const doc = (liveCache.doctors || []).find(d => d.doctor_id === doctorId);
  if (!doc) return;
  const facLookup = new Map((liveCache.facilities || []).map(f => [Number(f.facility_id), f.facility_name]));
  const todayHosp = facLookup.get(Number(doc.current_hospital_id)) || "Assigned Primary Hospital";
  const shift = doc.duty_shift || "Morning";
  const status = doc.duty_status || "On Duty";
  const locEl = document.getElementById("dmTodayLocation");
  const selEl = document.getElementById("dmDutyStatusSelect");
  if (locEl) locEl.textContent = status === "On Leave" ? "On Leave Today" : `${todayHosp} (${shift} Shift)`;
  if (selEl) selEl.value = status;
};

document.getElementById("dmDutyStatusSelect")?.addEventListener("change", async e => {
  if (!sb || !activeModalDoctor) return;
  const newStatus = e.target.value;
  const { error } = await sb
    .from("doctor")
    .update({ duty_status: newStatus })
    .eq("doctor_id", activeModalDoctor.doctor_id);
  if (error) {
    showToast(`Run the 15-Cities & Duty SQL script first (${error.message})`, "red");
    return;
  }
  activeModalDoctor.duty_status = newStatus;
  await logAudit("doctor", activeModalDoctor.doctor_id, "UPDATE", `Updated doctor duty status to ${newStatus}`);
  renderDoctorCards();
  showToast(`🩺 Duty status updated to ${newStatus} live in PostgreSQL!`, "green");
});

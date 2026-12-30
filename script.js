// URL WEB APP GOOGLE APPS SCRIPT (Fuel Logs + Users + Monthly Plans)
const APPS_SCRIPT_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbwKBJcQVjAcymgLI5jOyTLD6vua-xy177WT_t3tlo3AUJSu4dq6ttta3uwcW6Y8jZcO/exec";

const SITES = ['SSB', 'KBB', 'IWACO', 'KDC', 'LIM'];
const SESSION_KEY = 'bni_fuel_session_v1';
const THEME_KEY = 'bni_fuel_theme_mode_v1';
const SECTION_LABELS = {
    dashboard: 'Dashboard',
    monthly: 'Input Monthly stok',
    topunit: 'Top Unit boros',
    topuser: 'Top input user'
};

let allLogs = [];
let currentlyFilteredLogs = [];
let monthlyPlans = [];
let currentPage = 1;
let rowsPerPage = 30;
let isSidebarOpen = false;
let currentUserProfile = null;
let isAppInitialized = false;

const byId = (id) => document.getElementById(id);
const fmtLiter = (val) => `${(Number(val) || 0).toLocaleString('id-ID')} L`;
const normTx = (val) => (val || '').toString().trim().toUpperCase();
const cleanSpaces = (val) => (val || '').toString().trim().replace(/\s+/g, ' ');
const isMocoUser = () => {
    const role = (currentUserProfile?.role || '').toString().toLowerCase();
    return role === 'moco' || role === 'admin' || role === 'ho';
};
const getAssignedSite = () => (!isMocoUser() ? (currentUserProfile?.site_name || null) : null);

// Helper Request ke Google Apps Script
async function gasGet(params = {}) {
    const url = new URL(APPS_SCRIPT_WEB_APP_URL);
    Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    });
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
}

async function gasPost(payload = {}) {
    const res = await fetch(APPS_SCRIPT_WEB_APP_URL, {
        method: 'POST',
        body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
}

// Helper Waktu Shift Tambang: Day 07:00-18:59, Night 19:00-06:59
// Transaksi 00:00-06:59 tetap masuk tanggal produksi hari sebelumnya (H-1)
function getOperationalShiftInfo(dateInput) {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return null;

    const hour = d.getHours();
    const isNight = hour >= 19 || hour < 7;
    const shift = isNight ? 'Night' : 'Day';

    const opDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (hour < 7) {
        opDate.setDate(opDate.getDate() - 1);
    }

    const year = opDate.getFullYear();
    const month = opDate.getMonth() + 1;
    const day = opDate.getDate();
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    return {
        shift,
        opDate,
        dateKey,
        year,
        month,
        originalDate: d
    };
}

// ==========================================
// 0. AUTHENTICATION, SESSION & ROLE PERMISSIONS
// ==========================================
function toggleLoginPasswordVisibility() {
    const input = byId('loginPassword');
    const btn = byId('togglePasswordBtn');
    if (!input) return;

    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    if (btn) btn.textContent = isHidden ? 'Hide' : 'Show';
}

function setLoginError(msg) {
    const el = byId('loginErrorMsg');
    if (!el) return;
    if (msg) {
        el.textContent = msg;
        el.classList.remove('hidden');
    } else {
        el.textContent = '';
        el.classList.add('hidden');
    }
}

function applyRolePermissions() {
    const moco = isMocoUser();
    const assignedSite = getAssignedSite();

    const navMonthly = byId('nav-monthly');
    if (navMonthly) navMonthly.classList.toggle('hidden', !moco);

    if (!moco && !byId('view-monthly')?.classList.contains('hidden')) {
        switchSection('dashboard');
    }

    const filterSiteEl = byId('filterSite');
    if (filterSiteEl) {
        const sitePillBox = filterSiteEl.closest('.ice-pill-control');
        if (moco) {
            filterSiteEl.disabled = false;
            if (sitePillBox) sitePillBox.classList.remove('hidden');
        } else {
            if (assignedSite) filterSiteEl.value = assignedSite;
            filterSiteEl.disabled = true;
            if (sitePillBox) sitePillBox.classList.add('hidden');
        }
    }

    const monthlyForm = byId('monthlyStockForm');
    if (monthlyForm) {
        monthlyForm.querySelectorAll('input, select, button').forEach((el) => {
            el.disabled = !moco;
        });
    }
}

function showLoginScreen() {
    currentUserProfile = null;
    allLogs = [];
    currentlyFilteredLogs = [];
    monthlyPlans = [];

    const filterSiteEl = byId('filterSite');
    if (filterSiteEl) {
        const sitePillBox = filterSiteEl.closest('.ice-pill-control');
        if (sitePillBox) sitePillBox.classList.remove('hidden');
        filterSiteEl.disabled = false;
        filterSiteEl.value = 'ALL';
    }

    setSidebarVisibility(false);
    byId('appShell')?.classList.add('hidden');
    byId('loginScreen')?.classList.remove('hidden');
}

function showAppShell(profile) {
    currentUserProfile = profile;
    byId('loginScreen')?.classList.add('hidden');
    byId('appShell')?.classList.remove('hidden');

    const infoEl = byId('sidebarSessionInfo');
    if (infoEl && profile) {
        infoEl.textContent = isMocoUser()
            ? `${profile.username} • HO / All Site`
            : `${profile.username} • Site ${profile.site_name || '-'}`;
    }

    if (!isAppInitialized) {
        setDefaultDate();
        isAppInitialized = true;
    }

    applyRolePermissions();
    fetchLogs();
    fetchMonthlyPlans();
}

async function handleLoginSubmit(event) {
    event.preventDefault();
    setLoginError('');

    const rawUsername = (byId('loginUsername')?.value || '').trim();
    const passwordInput = byId('loginPassword')?.value || '';
    const btn = byId('loginSubmitBtn');

    if (!rawUsername || !passwordInput) {
        setLoginError('Username dan password wajib diisi.');
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const res = await gasPost({
            action: 'login',
            username: rawUsername,
            password: passwordInput
        });

        if (res.status !== 'success' || !res.user) {
            setLoginError(res.message || 'Login gagal. Periksa kembali username dan password Anda.');
            return;
        }

        const profile = {
            username: (res.user.username || rawUsername).toUpperCase(),
            role: (res.user.role || 'site').toLowerCase(),
            site_name: res.user.site_name || res.user.site || null
        };

        localStorage.setItem(SESSION_KEY, JSON.stringify(profile));
        if (byId('loginPassword')) byId('loginPassword').value = '';
        showAppShell(profile);
    } catch (err) {
        setLoginError('Gagal terhubung ke server Apps Script.');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function handleLogoutAction() {
    localStorage.removeItem(SESSION_KEY);
    showLoginScreen();
}

function initAuthSession() {
    try {
        const saved = localStorage.getItem(SESSION_KEY);
        if (saved) {
            const profile = JSON.parse(saved);
            if (profile?.username) {
                showAppShell(profile);
                return;
            }
        }
    } catch (_) {}
    showLoginScreen();
}

// ==========================================
// 1. SIDEBAR, NAVIGASI & THEME
// ==========================================
function setSidebarVisibility(open) {
    isSidebarOpen = Boolean(open);
    byId('mainSidebar')?.classList.toggle('-translate-x-[120%]', !isSidebarOpen);
    byId('sidebarBackdrop')?.classList.toggle('hidden', !isSidebarOpen);
}

function toggleSidebar(forceState) {
    setSidebarVisibility(typeof forceState === 'boolean' ? forceState : !isSidebarOpen);
}

function switchSection(sectionName) {
    const target = SECTION_LABELS[sectionName] ? sectionName : 'dashboard';
    if (target === 'monthly' && !isMocoUser()) {
        return switchSection('dashboard');
    }

    Object.keys(SECTION_LABELS).forEach((key) => {
        byId(`view-${key}`)?.classList.toggle('hidden', key !== target);
        byId(`nav-${key}`)?.classList.toggle('is-active', key === target);
    });

    const badge = byId('currentViewBadge');
    if (badge) badge.textContent = SECTION_LABELS[target];

    if (target === 'topunit') refreshTopUnits();
    else if (target === 'topuser') refreshTopUsers();
    else if (target === 'monthly') renderMonthlyPlansTable();

    setSidebarVisibility(false);
}

function applyTheme(isDark) {
    document.body.classList.toggle('dark-mode', isDark);
    const label = byId('themeLabel');
    const icon = byId('themeIcon');
    if (label) label.textContent = isDark ? 'Mode: Dark' : 'Mode: Light';
    if (icon) icon.innerHTML = isDark ? '&#9728;' : '&#9790;';
}

function toggleDarkMode() {
    const nextDark = !document.body.classList.contains('dark-mode');
    applyTheme(nextDark);
    try { localStorage.setItem(THEME_KEY, nextDark ? 'dark' : 'light'); } catch (_) {}
}

// ==========================================
// 2. MONTHLY FUEL PLAN (GOOGLE SHEETS + ROLLOVER JAN-DES)
// ==========================================
function getActiveYearAndMonth() {
    const startVal = byId('startDate')?.value;
    const baseDate = startVal ? new Date(`${startVal}T00:00:00`) : new Date();
    const safeDate = isNaN(baseDate.getTime()) ? new Date() : baseDate;
    return { year: safeDate.getFullYear(), month: safeDate.getMonth() + 1 };
}

function getIssuedForSiteMonth(site, year, month) {
    return allLogs.reduce((sum, row) => {
        if (normTx(row.receipt_issued) !== 'ISSUED') return sum;
        if (row.site_name !== site || !row.created_at) return sum;
        const op = getOperationalShiftInfo(row.created_at);
        if (!op) return sum;
        return (op.year === year && op.month === month)
            ? sum + (parseFloat(row.fuel_amount) || 0)
            : sum;
    }, 0);
}

function getBasePlan(site, year, month) {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const found = monthlyPlans.find(
        (p) => p.site_name === site && String(p.plan_month || '').startsWith(prefix)
    );
    return found ? (parseFloat(found.base_plan_liter) || 0) : 0;
}

function calcSiteMonthlyCycle(site, year, targetMonth) {
    let carryover = 0;
    let basePlan = 0;
    let effectivePlan = 0;
    let remaining = 0;

    for (let m = 1; m <= targetMonth; m++) {
        basePlan = getBasePlan(site, year, m);
        effectivePlan = basePlan + carryover;
        remaining = effectivePlan - getIssuedForSiteMonth(site, year, m);
        carryover = remaining;
    }

    return {
        carryover: effectivePlan - basePlan,
        effectivePlan,
        remaining
    };
}

function updateMonthlyPlanCard() {
    const remEl = byId('monthlyPlanRemaining');
    if (!remEl) return;

    const selectedSite = getAssignedSite() || byId('filterSite')?.value || 'ALL';
    const { year, month } = getActiveYearAndMonth();
    const targetSites = selectedSite === 'ALL' ? SITES : [selectedSite];

    const total = targetSites.reduce((acc, site) => {
        const res = calcSiteMonthlyCycle(site, year, month);
        acc.carryover += res.carryover;
        acc.effectivePlan += res.effectivePlan;
        acc.remaining += res.remaining;
        return acc;
    }, { carryover: 0, effectivePlan: 0, remaining: 0 });

    const isOver = total.remaining < 0;
    remEl.textContent = fmtLiter(total.remaining);
    remEl.className = `text-xl sm:text-2xl font-extrabold tabular-nums truncate ${isOver ? 'text-rose-600' : 'text-[#0f172a]'}`;

    const effEl = byId('monthlyPlanEffectiveText');
    const rollEl = byId('monthlyPlanRolloverText');
    const badgeEl = byId('monthlyPlanBadge');

    if (effEl) effEl.textContent = `Efektif: ${fmtLiter(total.effectivePlan)}`;
    if (rollEl) {
        const sign = total.carryover > 0 ? '+' : '';
        rollEl.textContent = `Roll: ${sign}${fmtLiter(total.carryover)}`;
    }
    if (badgeEl) {
        badgeEl.textContent = isOver ? 'OVER PLAN' : `${String(month).padStart(2, '0')}/${year}`;
        badgeEl.className = isOver
            ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 flex-shrink-0'
            : 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/90 text-[#0f172a] border border-slate-200/80 flex-shrink-0';
    }
}

function renderMonthlyPlansTable() {
    const tbody = byId('monthlyTableBody');
    const badge = byId('monthlyCountBadge');
    if (!tbody) return;

    if (badge) badge.textContent = `${monthlyPlans.length} Data`;

    if (!monthlyPlans.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data monthly plan di Google Sheets.</td></tr>';
        return;
    }

    tbody.innerHTML = monthlyPlans.map((row) => `
        <tr>
            <td class="p-3 font-semibold">${String(row.plan_month || '').slice(0, 7)}</td>
            <td class="p-3 font-bold">${row.site_name}</td>
            <td class="p-3 font-bold">${fmtLiter(row.base_plan_liter)}</td>
            <td class="p-3 text-slate-600">${row.notes || '-'}</td>
            <td class="p-3 text-center">
                ${isMocoUser()
                    ? `<button type="button" onclick="deleteMonthlyPlanRow('${row.id}')" class="btn-pill-anim px-3 py-1 bg-rose-50 text-rose-700 border border-rose-200 font-semibold">Hapus</button>`
                    : '<span class="text-[11px] text-slate-400">Read-only</span>'}
            </td>
        </tr>
    `).join('');
}

async function fetchMonthlyPlans() {
    try {
        const res = await gasGet({ action: 'getMonthlyPlans' });
        if (res.status === 'success') {
            monthlyPlans = res.data || [];
            renderMonthlyPlansTable();
            updateMonthlyPlanCard();
        }
    } catch (error) {
        console.warn('Monthly plans belum tersedia di Code.gs:', error.message);
    }
}

async function handleMonthlyStockSubmit(event) {
    event.preventDefault();
    if (!isMocoUser()) {
        alert('Hanya akun BIMA-MOCO / HO yang dapat mengubah Monthly Plan.');
        return;
    }

    const period = byId('monthlyPeriod')?.value;
    const siteName = byId('monthlySite')?.value;
    const basePlan = parseFloat(byId('monthlyVolume')?.value || '0');
    const notes = (byId('monthlyNotes')?.value || '').trim() || '-';

    if (!period || !siteName || isNaN(basePlan)) return;

    try {
        const res = await gasPost({
            action: 'upsertMonthlyPlan',
            payload: {
                site_name: siteName,
                plan_month: `${period}-01`,
                base_plan_liter: basePlan,
                notes
            }
        });
        if (res.status !== 'success') {
            alert('Gagal menyimpan monthly plan: ' + (res.message || 'Error'));
            return;
        }

        const noteEl = byId('monthlyStatusNote');
        if (noteEl) {
            noteEl.textContent = `Tersimpan: ${siteName} (${period}) = ${fmtLiter(basePlan)}.`;
        }

        event.target.reset();
        const periodEl = byId('monthlyPeriod');
        if (periodEl) periodEl.value = period;
        await fetchMonthlyPlans();
    } catch (err) {
        alert('Gagal terhubung ke server: ' + err.message);
    }
}

async function deleteMonthlyPlanRow(id) {
    if (!id || !isMocoUser()) return;
    try {
        const res = await gasPost({ action: 'deleteMonthlyPlan', id });
        if (res.status !== 'success') {
            alert('Gagal menghapus monthly plan: ' + (res.message || 'Error'));
            return;
        }
        await fetchMonthlyPlans();
    } catch (err) {
        alert('Gagal menghapus data: ' + err.message);
    }
}

// ==========================================
// 3. DATA UTAMA DASHBOARD (GOOGLE SHEETS)
// ==========================================
function getLocalDateInputValue(dateObj = new Date()) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function setDefaultDate() {
    const opNow = getOperationalShiftInfo(new Date());
    const today = opNow ? opNow.dateKey : getLocalDateInputValue(new Date());
    if (byId('startDate')) byId('startDate').value = today;
    if (byId('endDate')) byId('endDate').value = today;
    if (byId('monthlyPeriod')) byId('monthlyPeriod').value = today.slice(0, 7);
}

async function fetchLogs() {
    try {
        const assignedSite = getAssignedSite();
        const res = await gasGet({
            action: 'getLogs',
            site: assignedSite || 'ALL',
            limit: 1000
        });
        if (res.status === 'success') {
            allLogs = (res.data || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            renderTable();
        } else {
            console.error('Error fetchLogs:', res.message);
        }
    } catch (error) {
        console.error('Error fetching logs:', error);
    }
}

function resetDateFilter() {
    if (byId('startDate')) byId('startDate').value = '';
    if (byId('endDate')) byId('endDate').value = '';
    currentPage = 1;
    renderTable();
}

function renderTable() {
    const assignedSite = getAssignedSite();
    const filterSiteVal = assignedSite || byId('filterSite')?.value || 'ALL';
    if (assignedSite && byId('filterSite')) {
        byId('filterSite').value = assignedSite;
    }

    const filterShiftVal = byId('filterShift').value;
    const filterTxVal = byId('filterTx').value;
    const startDateVal = byId('startDate').value;
    const endDateVal = byId('endDate').value;
    const tbody = byId('logsTableBody');

    byId('statActiveSite').innerText = filterSiteVal === 'ALL' ? 'ALL SITE' : filterSiteVal;

    currentlyFilteredLogs = allLogs.filter((item) => {
        const matchSite = filterSiteVal === 'ALL' || item.site_name === filterSiteVal;
        const op = item.created_at ? getOperationalShiftInfo(item.created_at) : null;
        const itemShift = (op ? op.shift : (item.shift || '')).toString().trim();
        const matchShift = filterShiftVal === 'ALL' || itemShift.toLowerCase() === filterShiftVal.toLowerCase();
        const txType = normTx(item.receipt_issued);
        const matchTx = filterTxVal === 'ALL' || txType === filterTxVal;

        let matchDate = true;
        if (startDateVal || endDateVal) {
            if (!op) {
                matchDate = false;
            } else {
                if (startDateVal && op.dateKey < startDateVal) matchDate = false;
                if (endDateVal && op.dateKey > endDateVal) matchDate = false;
            }
        }
        return matchSite && matchShift && matchTx && matchDate;
    });

    byId('statCount').innerText = currentlyFilteredLogs.length;

    const txLabel = byId('statTxLabel');
    const txAmount = byId('statTxAmount');
    const filteredByTx = filterTxVal === 'ALL'
        ? currentlyFilteredLogs
        : currentlyFilteredLogs.filter((i) => normTx(i.receipt_issued) === filterTxVal);
    const totalVolume = filteredByTx.reduce((acc, curr) => acc + (parseFloat(curr.fuel_amount) || 0), 0);

    if (txLabel) {
        txLabel.innerText = filterTxVal === 'ISSUED' ? 'Total Solar Issued'
            : filterTxVal === 'RECEIPT' ? 'Total Solar Receipt'
            : filterTxVal.includes('TRANSFER') ? `Total ${filterTxVal}`
            : 'Total Volume Solar';
    }
    if (txAmount) txAmount.innerText = fmtLiter(totalVolume);

    const siteLogs = allLogs.filter((i) => filterSiteVal === 'ALL' || i.site_name === filterSiteVal);
    const totalReceipt = siteLogs
        .filter((i) => normTx(i.receipt_issued) === 'RECEIPT')
        .reduce((acc, c) => acc + (parseFloat(c.fuel_amount) || 0), 0);
    const totalOut = siteLogs
        .filter((i) => ['ISSUED', 'TRANSFER INTERN', 'TRANSFER SITE'].includes(normTx(i.receipt_issued)))
        .reduce((acc, c) => acc + (parseFloat(c.fuel_amount) || 0), 0);
    const remainingFuel = Math.max(0, totalReceipt - totalOut);

    byId('tankVolume').innerText = fmtLiter(remainingFuel);
    const visualHeight = totalReceipt > 0
        ? Math.min(100, Math.max(10, Math.round((remainingFuel / totalReceipt) * 100)))
        : (remainingFuel > 0 ? 50 : 0);
    byId('tankFluid').style.height = `${visualHeight}%`;

    updateMonthlyPlanCard();

    const totalItems = currentlyFilteredLogs.length;
    const totalPages = Math.ceil(totalItems / rowsPerPage) || 1;
    currentPage = Math.min(Math.max(1, currentPage), totalPages);

    const startIndex = (currentPage - 1) * rowsPerPage;
    const endIndex = Math.min(startIndex + rowsPerPage, totalItems);
    const paginatedLogs = currentlyFilteredLogs.slice(startIndex, endIndex);

    byId('paginationInfo').innerText = totalItems > 0
        ? `Menampilkan ${startIndex + 1} - ${endIndex} dari ${totalItems} data`
        : 'Menampilkan 0 data';
    byId('pageIndicator').innerText = `Halaman ${currentPage} dari ${totalPages}`;
    byId('prevBtn').disabled = currentPage === 1;
    byId('nextBtn').disabled = currentPage === totalPages || totalItems === 0;

    if (!paginatedLogs.length) {
        tbody.innerHTML = '<tr><td colspan="14" class="p-8 text-center text-slate-400">Tidak ada data transaksi yang sesuai filter.</td></tr>';
    } else {
        tbody.innerHTML = paginatedLogs.map((log) => {
            const op = log.created_at ? getOperationalShiftInfo(log.created_at) : null;
            const timeStr = op
                ? op.originalDate.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
                : '-';
            const tx = normTx(log.receipt_issued);
            const badgeStyle = tx === 'ISSUED' ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : tx === 'RECEIPT' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : tx.includes('TRANSFER') ? 'bg-sky-50 text-sky-700 border border-sky-200'
                : 'bg-slate-100 text-slate-600';

            const shiftVal = op ? op.shift : (log.shift || '-');
            const shiftStyle = shiftVal.toLowerCase() === 'day' ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : shiftVal.toLowerCase() === 'night' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                : 'bg-slate-100 text-slate-600';

            return `
                <tr class="hover:bg-slate-50/80 transition">
                    <td class="p-3 text-slate-500 whitespace-nowrap">${timeStr}</td>
                    <td class="p-3 font-semibold text-slate-900">${log.site_name || '-'}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-medium ${shiftStyle}">${shiftVal}</span></td>
                    <td class="p-3 text-slate-600">${log.fuel_storage || '-'}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-semibold ${badgeStyle}">${tx || '-'}</span></td>
                    <td class="p-3 font-medium text-slate-800">${log.no_unit || '-'}</td>
                    <td class="p-3 text-slate-600 italic">${log.unit_remark || '-'}</td>
                    <td class="p-3 text-slate-600">${log.material_type || '-'}</td>
                    <td class="p-3 font-semibold text-slate-900">${log.fuel_amount || 0} L</td>
                    <td class="p-3 text-slate-600 font-mono text-[11px]">${log.hm_fuel_unit || '-'}</td>
                    <td class="p-3 text-slate-500">${log.no_voucher || '-'}</td>
                    <td class="p-3 text-slate-700">${log.pic_name || '-'}</td>
                    <td class="p-3 text-center">
                        <button onclick="openModal('${log.evidence_hm_url}', '${log.evidence_liter_url}')" class="text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 text-[11px] font-medium px-2.5 py-1 rounded transition border border-slate-200">Lihat Foto</button>
                    </td>
                    <td class="p-3 text-center">
                        <button onclick="openEditModal('${log.id}')" class="text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 text-[11px] font-medium px-2.5 py-1 rounded transition border border-blue-200">Edit</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    if (!byId('view-topunit')?.classList.contains('hidden')) refreshTopUnits();
    if (!byId('view-topuser')?.classList.contains('hidden')) refreshTopUsers();
}

function changeRowsPerPage() {
    rowsPerPage = parseInt(byId('rowsPerPageSelect').value, 10);
    currentPage = 1;
    renderTable();
}

function prevPage() {
    if (currentPage > 1) { currentPage--; renderTable(); }
}

function nextPage() {
    const totalPages = Math.ceil(currentlyFilteredLogs.length / rowsPerPage) || 1;
    if (currentPage < totalPages) { currentPage++; renderTable(); }
}

// ==========================================
// 4. TOP UNIT BOROS & TOP INPUT USER (KHUSUS BULAN BERJALAN)
// ==========================================
function getCurrentMonthLogs() {
    const opNow = getOperationalShiftInfo(new Date());
    const curYear = opNow ? opNow.year : new Date().getFullYear();
    const curMonth = opNow ? (opNow.month - 1) : new Date().getMonth();
    const selectedSite = getAssignedSite() || byId('filterSite')?.value || 'ALL';

    const labelDate = opNow ? opNow.opDate : new Date();
    const monthLabel = labelDate.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    const periodText = `${monthLabel} (${selectedSite === 'ALL' ? 'All Site' : selectedSite})`;
    if (byId('topUnitPeriodBadge')) byId('topUnitPeriodBadge').textContent = periodText;
    if (byId('topUserPeriodBadge')) byId('topUserPeriodBadge').textContent = periodText;

    return allLogs.filter((row) => {
        if (!row.created_at) return false;
        const op = getOperationalShiftInfo(row.created_at);
        if (!op) return false;
        const sameMonth = op.year === curYear && (op.month - 1) === curMonth;
        const sameSite = selectedSite === 'ALL' || row.site_name === selectedSite;
        return sameMonth && sameSite;
    });
}

function buildRanking(rows, getLabel, compareFn) {
    const map = new Map();
    rows.forEach((row) => {
        const label = getLabel(row);
        if (!label) return;
        const site = cleanSpaces(row.site_name) || '-';
        const key = `${label}__${site}`;
        const prev = map.get(key) || { label, site, count: 0, totalLiter: 0 };
        prev.count += 1;
        prev.totalLiter += parseFloat(row.fuel_amount) || 0;
        map.set(key, prev);
    });
    return Array.from(map.values()).sort(compareFn).slice(0, 10);
}

function refreshTopUnits() {
    const targetBody = byId('topUnitTableBody');
    if (!targetBody) return;

    const monthLogs = getCurrentMonthLogs();
    const issuedLogs = monthLogs.filter((r) => normTx(r.receipt_issued) === 'ISSUED');

    const ranked = buildRanking(
        issuedLogs,
        (r) => {
            const unit = cleanSpaces(r.no_unit);
            return unit && unit !== '-' ? unit : null;
        },
        (a, b) => b.totalLiter - a.totalLiter
    );

    targetBody.innerHTML = ranked.length
        ? ranked.map((u, i) => `
            <tr>
                <td class="p-3 font-extrabold">#${i + 1}</td>
                <td class="p-3 font-bold">${u.label}</td>
                <td class="p-3">${u.site}</td>
                <td class="p-3">${u.count}x</td>
                <td class="p-3 font-extrabold text-[#0f172a]">${fmtLiter(u.totalLiter)}</td>
            </tr>
        `).join('')
        : '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data ISSUED unit pada bulan berjalan.</td></tr>';
}

function refreshTopUsers() {
    const targetBody = byId('topUserTableBody');
    if (!targetBody) return;

    const monthLogs = getCurrentMonthLogs();
    const ranked = buildRanking(
        monthLogs,
        (r) => {
            const pic = cleanSpaces(r.pic_name);
            return pic && pic !== '-' ? pic : 'Tanpa PIC';
        },
        (a, b) => b.count - a.count || b.totalLiter - a.totalLiter
    );

    targetBody.innerHTML = ranked.length
        ? ranked.map((u, i) => `
            <tr>
                <td class="p-3 font-extrabold">#${i + 1}</td>
                <td class="p-3 font-bold">${u.label}</td>
                <td class="p-3">${u.site}</td>
                <td class="p-3 font-extrabold text-[#0f172a]">${u.count} input</td>
                <td class="p-3 font-semibold">${fmtLiter(u.totalLiter)}</td>
            </tr>
        `).join('')
        : '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data input user pada bulan berjalan.</td></tr>';
}

// ==========================================
// 5. MODAL EVIDENCE, EDIT & EXPORT EXCEL
// ==========================================
function openModal(urlHM, urlLiter) {
    const convertDriveLink = (url) => {
        if (!url || url === 'null' || url === 'undefined') return '';
        const match = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || url.match(/id=([a-zA-Z0-9_-]+)/);
        return match?.[1] ? `https://drive.google.com/thumbnail?id=${match[1]}&sz=w1000` : url;
    };

    byId('modalImgHM').src = convertDriveLink(urlHM);
    byId('modalImgLiter').src = convertDriveLink(urlLiter);
    byId('imageModal').classList.remove('hidden');
}

function closeModal() {
    byId('imageModal').classList.add('hidden');
}

function openEditModal(id) {
    const log = allLogs.find((item) => item.id == id);
    if (!log) return;

    byId('editId').value = log.id;
    byId('editSiteName').value = log.site_name || 'SSB';
    byId('editShift').value = log.shift || 'Day';
    byId('editFuelStorage').value = log.fuel_storage || '';
    byId('editReceiptIssued').value = log.receipt_issued || 'ISSUED';
    byId('editNoUnit').value = log.no_unit || '';
    byId('editKeteranganUnit').value = log.unit_remark || '';
    byId('editMaterialType').value = log.material_type || '';
    byId('editFuelAmount').value = log.fuel_amount || 0;
    byId('editHmFuelTruck').value = log.hm_fuel_unit || '';
    byId('editNoVoucher').value = log.no_voucher || '';
    byId('editPicName').value = log.pic_name || '';

    byId('editModal').classList.remove('hidden');
}

function closeEditModal() {
    byId('editModal').classList.add('hidden');
}

async function handleUpdate(e) {
    e.preventDefault();
    const id = byId('editId').value;
    const updatedData = {
        site_name: byId('editSiteName').value,
        shift: byId('editShift').value,
        fuel_storage: byId('editFuelStorage').value,
        receipt_issued: byId('editReceiptIssued').value,
        no_unit: byId('editNoUnit').value,
        unit_remark: byId('editKeteranganUnit').value,
        material_type: byId('editMaterialType').value,
        fuel_amount: parseFloat(byId('editFuelAmount').value) || 0,
        hm_fuel_unit: byId('editHmFuelTruck').value,
        no_voucher: byId('editNoVoucher').value,
        pic_name: byId('editPicName').value
    };

    try {
        const res = await gasPost({
            action: 'updateLog',
            id,
            payload: updatedData
        });
        if (res.status !== 'success') {
            alert("Gagal memperbarui data: " + (res.message || "Error"));
            return;
        }
        alert("Data berhasil diperbarui!");
        closeEditModal();
        fetchLogs();
    } catch (err) {
        alert("Gagal terhubung ke server: " + err.message);
    }
}

function exportToExcel() {
    const startDateVal = byId('startDate')?.value || '';
    const endDateVal = byId('endDate')?.value || '';
    const siteFilter = getAssignedSite() || byId('filterSite')?.value || 'ALL';
    const shiftFilter = byId('filterShift')?.value || 'ALL';
    const txFilter = byId('filterTx')?.value || 'ALL';

    const rowsToExport = (!startDateVal && !endDateVal && siteFilter === 'ALL' && shiftFilter === 'ALL' && txFilter === 'ALL')
        ? allLogs
        : currentlyFilteredLogs;

    if (!rowsToExport.length) {
        alert("Tidak ada data untuk diexport!");
        return;
    }

    const excelData = rowsToExport.map((log) => {
        let tglStr = '-';
        let jamStr = '-';
        let shiftStr = log.shift || '-';

        if (log.created_at) {
            const op = getOperationalShiftInfo(log.created_at);
            if (op) {
                shiftStr = op.shift;
                tglStr = op.opDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/\./g, '-');
                jamStr = op.originalDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
            }
        }

        return {
            "Site": log.site_name || '-',
            "Transaksi": normTx(log.receipt_issued) || '-',
            "Tanggal": tglStr,
            "Jam": jamStr,
            "Shift": shiftStr,
            "Unit": log.no_unit || '-',
            "HM/KM": log.hm_fuel_unit || '-',
            "Liter": log.fuel_amount || 0,
            "Fuel Storage": log.fuel_storage || '-',
            "Supply": "",
            "Workgroup": log.material_type || '-'
        };
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Fuel Logs");

    XLSX.writeFile(workbook, `Fuel_Logs_${siteFilter}_${getLocalDateInputValue(new Date())}.xlsx`);
}

// ==========================================
// 6. EVENT LISTENERS & INITIAL LOAD
// ==========================================
['filterSite', 'filterShift', 'filterTx', 'startDate', 'endDate'].forEach((id) => {
    byId(id)?.addEventListener('change', () => {
        currentPage = 1;
        renderTable();
    });
});

try {
    if (localStorage.getItem(THEME_KEY) === 'dark') applyTheme(true);
} catch (_) {}

initAuthSession();

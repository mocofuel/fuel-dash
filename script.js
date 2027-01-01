// URL WEB APP GOOGLE APPS SCRIPT (Fuel Logs + Users + Monthly Plans)
const APPS_SCRIPT_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbwKBJcQVjAcymgLI5jOyTLD6vua-xy177WT_t3tlo3AUJSu4dq6ttta3uwcW6Y8jZcO/exec";
const SITES = ['SSB', 'KBB', 'IWACO', 'KDC', 'LIM'];
const SESSION_KEY = 'bni_fuel_session_v1';
const THEME_KEY = 'bni_fuel_theme_mode_v1';
const SECTION_LABELS = { dashboard: 'Dashboard', monthly: 'Input Monthly stok', topunit: 'Top Unit boros', topuser: 'Top input user' };

let allLogs = [], currentlyFilteredLogs = [], monthlyPlans = [];
let currentPage = 1, rowsPerPage = 30, isSidebarOpen = false, currentUserProfile = null, isAppInitialized = false;

const byId = (id) => document.getElementById(id);
const fmtLiter = (val) => `${(Number(val) || 0).toLocaleString('id-ID')} L`;
const normTx = (val) => (val || '').toString().trim().toUpperCase();
const cleanSpaces = (val) => (val || '').toString().trim().replace(/\s+/g, ' ');
const isMocoUser = () => ['moco', 'admin', 'ho'].includes((currentUserProfile?.role || '').toLowerCase());
const getAssignedSite = () => (!isMocoUser() ? (currentUserProfile?.site_name || null) : null);
const getLocalDateInputValue = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function gasGet(params = {}) {
    const url = new URL(APPS_SCRIPT_WEB_APP_URL);
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v); });
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

async function gasPost(payload = {}) {
    const res = await fetch(APPS_SCRIPT_WEB_APP_URL, { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

// Shift tambang: Day 07:00-18:59, Night 19:00-06:59 (00:00-06:59 masuk H-1)
function getOperationalShiftInfo(dateInput) {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return null;
    const hour = d.getHours();
    const opDate = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (hour < 7 ? 1 : 0));
    const year = opDate.getFullYear(), month = opDate.getMonth() + 1, day = opDate.getDate();
    return {
        shift: (hour >= 19 || hour < 7) ? 'Night' : 'Day',
        opDate,
        dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
        originalDate: d
    };
}

// 0. AUTHENTICATION, SESSION & ROLE PERMISSIONS
function toggleLoginPasswordVisibility() {
    const input = byId('loginPassword'), btn = byId('togglePasswordBtn');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    if (btn) btn.textContent = show ? 'Hide' : 'Show';
}

function setLoginError(msg) {
    const el = byId('loginErrorMsg');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
}

function applyRolePermissions() {
    const moco = isMocoUser(), assignedSite = getAssignedSite();
    byId('nav-monthly')?.classList.toggle('hidden', !moco);
    if (!moco && !byId('view-monthly')?.classList.contains('hidden')) switchSection('dashboard');

    const filterSiteEl = byId('filterSite');
    if (filterSiteEl) {
        if (!moco && assignedSite) filterSiteEl.value = assignedSite;
        filterSiteEl.disabled = !moco;
        filterSiteEl.closest('.ice-pill-control')?.classList.toggle('hidden', !moco);
    }
    byId('monthlyStockForm')?.querySelectorAll('input, select, button').forEach((el) => { el.disabled = !moco; });
}

function showLoginScreen() {
    currentUserProfile = null; allLogs = []; currentlyFilteredLogs = []; monthlyPlans = [];
    const filterSiteEl = byId('filterSite');
    if (filterSiteEl) {
        filterSiteEl.closest('.ice-pill-control')?.classList.remove('hidden');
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
    if (byId('sidebarSessionInfo') && profile) {
        byId('sidebarSessionInfo').textContent = isMocoUser() ? `${profile.username} • HO / All Site` : `${profile.username} • Site ${profile.site_name || '-'}`;
    }
    if (!isAppInitialized) { setDefaultDate(); isAppInitialized = true; }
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
    if (!rawUsername || !passwordInput) return setLoginError('Username dan password wajib diisi.');

    if (btn) btn.disabled = true;
    try {
        const res = await gasPost({ action: 'login', username: rawUsername, password: passwordInput });
        if (res.status !== 'success' || !res.user) return setLoginError(res.message || 'Login gagal. Periksa kembali username dan password Anda.');
        const profile = { username: (res.user.username || rawUsername).toUpperCase(), role: (res.user.role || 'site').toLowerCase(), site_name: res.user.site_name || res.user.site || null };
        localStorage.setItem(SESSION_KEY, JSON.stringify(profile));
        if (byId('loginPassword')) byId('loginPassword').value = '';
        showAppShell(profile);
    } catch (_) {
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
        const profile = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
        if (profile?.username) return showAppShell(profile);
    } catch (_) {}
    showLoginScreen();
}

// 1. SIDEBAR, NAVIGASI & THEME
function setSidebarVisibility(open) {
    isSidebarOpen = Boolean(open);
    byId('mainSidebar')?.classList.toggle('-translate-x-[120%]', !isSidebarOpen);
    byId('sidebarBackdrop')?.classList.toggle('hidden', !isSidebarOpen);
}
const toggleSidebar = (force) => setSidebarVisibility(typeof force === 'boolean' ? force : !isSidebarOpen);

function switchSection(sectionName) {
    const target = SECTION_LABELS[sectionName] ? sectionName : 'dashboard';
    if (target === 'monthly' && !isMocoUser()) return switchSection('dashboard');
    Object.keys(SECTION_LABELS).forEach((k) => {
        byId(`view-${k}`)?.classList.toggle('hidden', k !== target);
        byId(`nav-${k}`)?.classList.toggle('is-active', k === target);
    });
    if (byId('currentViewBadge')) byId('currentViewBadge').textContent = SECTION_LABELS[target];
    if (target === 'topunit') refreshTopUnits();
    else if (target === 'topuser') refreshTopUsers();
    else if (target === 'monthly') renderMonthlyPlansTable();
    setSidebarVisibility(false);
}

function applyTheme(isDark) {
    document.body.classList.toggle('dark-mode', isDark);
    if (byId('themeLabel')) byId('themeLabel').textContent = isDark ? 'Mode: Dark' : 'Mode: Light';
    if (byId('themeIcon')) byId('themeIcon').innerHTML = isDark ? '&#9728;' : '&#9790;';
}

function toggleDarkMode() {
    const nextDark = !document.body.classList.contains('dark-mode');
    applyTheme(nextDark);
    try { localStorage.setItem(THEME_KEY, nextDark ? 'dark' : 'light'); } catch (_) {}
}

// 2. MONTHLY FUEL PLAN (BUDGET OWNER - RECEIPT, TANPA ROLLOVER)
function getActiveYearAndMonth() {
    const startVal = byId('startDate')?.value;
    const d = startVal ? new Date(`${startVal}T00:00:00`) : new Date();
    const safe = isNaN(d.getTime()) ? new Date() : d;
    return { year: safe.getFullYear(), month: safe.getMonth() + 1 };
}

function getVolumeForSiteMonth(site, year, month, txType) {
    return allLogs.reduce((sum, row) => {
        if (normTx(row.receipt_issued) !== txType || row.site_name !== site || !row.created_at) return sum;
        const op = getOperationalShiftInfo(row.created_at);
        return (op && op.year === year && op.month === month) ? sum + (parseFloat(row.fuel_amount) || 0) : sum;
    }, 0);
}

function getBasePlan(site, year, month) {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const found = monthlyPlans.find((p) => p.site_name === site && String(p.plan_month || '').startsWith(prefix));
    return found ? (parseFloat(found.base_plan_liter) || 0) : 0;
}

function updateMonthlyPlanCard() {
    const remEl = byId('monthlyPlanRemaining');
    if (!remEl) return;

    const selectedSite = getAssignedSite() || byId('filterSite')?.value || 'ALL';
    const { year, month } = getActiveYearAndMonth();
    const targetSites = selectedSite === 'ALL' ? SITES : [selectedSite];

    const total = targetSites.reduce((acc, site) => {
        const budget = getBasePlan(site, year, month);
        const receipt = getVolumeForSiteMonth(site, year, month, 'RECEIPT');
        acc.budget += budget;
        acc.receipt += receipt;
        acc.remaining += (budget - receipt);
        return acc;
    }, { budget: 0, receipt: 0, remaining: 0 });

    const isOver = total.remaining < 0;
    remEl.textContent = fmtLiter(total.remaining);
    remEl.className = `text-xl sm:text-2xl font-extrabold tabular-nums truncate ${isOver ? 'text-rose-600' : 'text-[#0f172a]'}`;

    if (byId('monthlyPlanEffectiveText')) byId('monthlyPlanEffectiveText').textContent = `Budget: ${fmtLiter(total.budget)}`;
    if (byId('monthlyPlanRolloverText')) byId('monthlyPlanRolloverText').textContent = `Receipt: ${fmtLiter(total.receipt)}`;
    const badgeEl = byId('monthlyPlanBadge');
    if (badgeEl) {
        badgeEl.textContent = isOver ? 'OVER BUDGET' : `${String(month).padStart(2, '0')}/${year}`;
        badgeEl.className = isOver
            ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 flex-shrink-0'
            : 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/90 text-[#0f172a] border border-slate-200/80 flex-shrink-0';
    }
}

function renderMonthlyPlansTable() {
    const tbody = byId('monthlyTableBody');
    if (!tbody) return;
    if (byId('monthlyCountBadge')) byId('monthlyCountBadge').textContent = `${monthlyPlans.length} Data`;
    tbody.innerHTML = monthlyPlans.length
        ? monthlyPlans.map((row) => `
            <tr>
                <td class="p-3 font-semibold">${String(row.plan_month || '').slice(0, 7)}</td>
                <td class="p-3 font-bold">${row.site_name}</td>
                <td class="p-3 font-bold">${fmtLiter(row.base_plan_liter)}</td>
                <td class="p-3 text-slate-600">${row.notes || '-'}</td>
                <td class="p-3 text-center">${isMocoUser() ? `<button type="button" onclick="deleteMonthlyPlanRow('${row.id}')" class="btn-pill-anim px-3 py-1 bg-rose-50 text-rose-700 border border-rose-200 font-semibold">Hapus</button>` : '<span class="text-[11px] text-slate-400">Read-only</span>'}</td>
            </tr>`).join('')
        : '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data monthly plan di Google Sheets.</td></tr>';
}

async function fetchMonthlyPlans() {
    try {
        const res = await gasGet({ action: 'getMonthlyPlans' });
        if (res.status === 'success') { monthlyPlans = res.data || []; renderMonthlyPlansTable(); updateMonthlyPlanCard(); }
    } catch (err) { console.warn('Monthly plans belum tersedia di Code.gs:', err.message); }
}

async function handleMonthlyStockSubmit(event) {
    event.preventDefault();
    if (!isMocoUser()) return alert('Hanya akun BIMA-MOCO / HO yang dapat mengubah Monthly Plan.');
    const period = byId('monthlyPeriod')?.value, siteName = byId('monthlySite')?.value;
    const basePlan = parseFloat(byId('monthlyVolume')?.value || '0'), notes = (byId('monthlyNotes')?.value || '').trim() || '-';
    if (!period || !siteName || isNaN(basePlan)) return;

    try {
        const res = await gasPost({ action: 'upsertMonthlyPlan', payload: { site_name: siteName, plan_month: `${period}-01`, base_plan_liter: basePlan, notes } });
        if (res.status !== 'success') return alert('Gagal menyimpan monthly plan: ' + (res.message || 'Error'));
        if (byId('monthlyStatusNote')) byId('monthlyStatusNote').textContent = `Tersimpan: ${siteName} (${period}) = ${fmtLiter(basePlan)}.`;
        event.target.reset();
        if (byId('monthlyPeriod')) byId('monthlyPeriod').value = period;
        await fetchMonthlyPlans();
    } catch (err) { alert('Gagal terhubung ke server: ' + err.message); }
}

async function deleteMonthlyPlanRow(id) {
    if (!id || !isMocoUser()) return;
    try {
        const res = await gasPost({ action: 'deleteMonthlyPlan', id });
        if (res.status !== 'success') return alert('Gagal menghapus monthly plan: ' + (res.message || 'Error'));
        await fetchMonthlyPlans();
    } catch (err) { alert('Gagal menghapus data: ' + err.message); }
}

// 3. DATA UTAMA DASHBOARD (GOOGLE SHEETS)
function setDefaultDate() {
    const today = getOperationalShiftInfo(new Date())?.dateKey || getLocalDateInputValue();
    if (byId('startDate')) byId('startDate').value = today;
    if (byId('endDate')) byId('endDate').value = today;
    if (byId('monthlyPeriod')) byId('monthlyPeriod').value = today.slice(0, 7);
}

async function fetchLogs() {
    try {
        const res = await gasGet({ action: 'getLogs', site: getAssignedSite() || 'ALL', limit: 1000 });
        if (res.status === 'success') {
            allLogs = (res.data || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            renderTable();
        } else console.error('Error fetchLogs:', res.message);
    } catch (err) { console.error('Error fetching logs:', err); }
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
    if (assignedSite && byId('filterSite')) byId('filterSite').value = assignedSite;

    const filterShiftVal = byId('filterShift').value, filterTxVal = byId('filterTx').value;
    const startDateVal = byId('startDate').value, endDateVal = byId('endDate').value;
    const tbody = byId('logsTableBody');

    byId('statActiveSite').innerText = filterSiteVal === 'ALL' ? 'ALL SITE' : filterSiteVal;

    currentlyFilteredLogs = allLogs.filter((item) => {
        const op = item.created_at ? getOperationalShiftInfo(item.created_at) : null;
        const itemShift = (op ? op.shift : (item.shift || '')).toString().trim();
        const txType = normTx(item.receipt_issued);
        const matchDate = (!startDateVal && !endDateVal) || (op && (!startDateVal || op.dateKey >= startDateVal) && (!endDateVal || op.dateKey <= endDateVal));
        return (filterSiteVal === 'ALL' || item.site_name === filterSiteVal)
            && (filterShiftVal === 'ALL' || itemShift.toLowerCase() === filterShiftVal.toLowerCase())
            && (filterTxVal === 'ALL' || txType === filterTxVal)
            && matchDate;
    });

    byId('statCount').innerText = currentlyFilteredLogs.length;

    const totalVolume = currentlyFilteredLogs.reduce((acc, c) => acc + (parseFloat(c.fuel_amount) || 0), 0);
    if (byId('statTxLabel')) {
        byId('statTxLabel').innerText = filterTxVal === 'ISSUED' ? 'Total Solar Issued'
            : filterTxVal === 'RECEIPT' ? 'Total Solar Receipt'
            : filterTxVal.includes('TRANSFER') ? `Total ${filterTxVal}`
            : 'Total Volume Solar';
    }
    if (byId('statTxAmount')) byId('statTxAmount').innerText = fmtLiter(totalVolume);

    const siteLogs = allLogs.filter((i) => filterSiteVal === 'ALL' || i.site_name === filterSiteVal);
    const totalReceipt = siteLogs.filter((i) => normTx(i.receipt_issued) === 'RECEIPT').reduce((a, c) => a + (parseFloat(c.fuel_amount) || 0), 0);
    const totalOut = siteLogs.filter((i) => ['ISSUED', 'TRANSFER INTERN', 'TRANSFER SITE'].includes(normTx(i.receipt_issued))).reduce((a, c) => a + (parseFloat(c.fuel_amount) || 0), 0);
    const remainingFuel = Math.max(0, totalReceipt - totalOut);

    byId('tankVolume').innerText = fmtLiter(remainingFuel);
    byId('tankFluid').style.height = `${totalReceipt > 0 ? Math.min(100, Math.max(10, Math.round((remainingFuel / totalReceipt) * 100))) : (remainingFuel > 0 ? 50 : 0)}%`;

    updateMonthlyPlanCard();

    const totalItems = currentlyFilteredLogs.length;
    const totalPages = Math.ceil(totalItems / rowsPerPage) || 1;
    currentPage = Math.min(Math.max(1, currentPage), totalPages);
    const startIdx = (currentPage - 1) * rowsPerPage, endIdx = Math.min(startIdx + rowsPerPage, totalItems);
    const paginatedLogs = currentlyFilteredLogs.slice(startIdx, endIdx);

    byId('paginationInfo').innerText = totalItems > 0 ? `Menampilkan ${startIdx + 1} - ${endIdx} dari ${totalItems} data` : 'Menampilkan 0 data';
    byId('pageIndicator').innerText = `Halaman ${currentPage} dari ${totalPages}`;
    byId('prevBtn').disabled = currentPage === 1;
    byId('nextBtn').disabled = currentPage === totalPages || totalItems === 0;

    tbody.innerHTML = paginatedLogs.length
        ? paginatedLogs.map((log) => {
            const op = log.created_at ? getOperationalShiftInfo(log.created_at) : null;
            const timeStr = op ? op.originalDate.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-';
            const tx = normTx(log.receipt_issued);
            const badgeStyle = tx === 'ISSUED' ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : tx === 'RECEIPT' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : tx.includes('TRANSFER') ? 'bg-sky-50 text-sky-700 border border-sky-200' : 'bg-slate-100 text-slate-600';
            const shiftVal = op ? op.shift : (log.shift || '-');
            const shiftStyle = shiftVal.toLowerCase() === 'day' ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : shiftVal.toLowerCase() === 'night' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-slate-100 text-slate-600';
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
                    <td class="p-3 text-center"><button onclick="openModal('${log.evidence_hm_url}', '${log.evidence_liter_url}')" class="text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 text-[11px] font-medium px-2.5 py-1 rounded transition border border-slate-200">Lihat Foto</button></td>
                    <td class="p-3 text-center"><button onclick="openEditModal('${log.id}')" class="text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 text-[11px] font-medium px-2.5 py-1 rounded transition border border-blue-200">Edit</button></td>
                </tr>`;
        }).join('')
        : '<tr><td colspan="14" class="p-8 text-center text-slate-400">Tidak ada data transaksi yang sesuai filter.</td></tr>';

    if (!byId('view-topunit')?.classList.contains('hidden')) refreshTopUnits();
    if (!byId('view-topuser')?.classList.contains('hidden')) refreshTopUsers();
}

function changeRowsPerPage() { rowsPerPage = parseInt(byId('rowsPerPageSelect').value, 10); currentPage = 1; renderTable(); }
function prevPage() { if (currentPage > 1) { currentPage--; renderTable(); } }
function nextPage() { if (currentPage < (Math.ceil(currentlyFilteredLogs.length / rowsPerPage) || 1)) { currentPage++; renderTable(); } }

// 4. TOP UNIT BOROS & TOP INPUT USER (BULAN BERJALAN)
function getCurrentMonthLogs() {
    const opNow = getOperationalShiftInfo(new Date());
    const curYear = opNow ? opNow.year : new Date().getFullYear();
    const curMonth = opNow ? (opNow.month - 1) : new Date().getMonth();
    const selectedSite = getAssignedSite() || byId('filterSite')?.value || 'ALL';
    const periodText = `${(opNow ? opNow.opDate : new Date()).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })} (${selectedSite === 'ALL' ? 'All Site' : selectedSite})`;
    if (byId('topUnitPeriodBadge')) byId('topUnitPeriodBadge').textContent = periodText;
    if (byId('topUserPeriodBadge')) byId('topUserPeriodBadge').textContent = periodText;
    return allLogs.filter((row) => {
        const op = row.created_at ? getOperationalShiftInfo(row.created_at) : null;
        return op && op.year === curYear && (op.month - 1) === curMonth && (selectedSite === 'ALL' || row.site_name === selectedSite);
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
    const tbody = byId('topUnitTableBody');
    if (!tbody) return;
    const ranked = buildRanking(getCurrentMonthLogs().filter((r) => normTx(r.receipt_issued) === 'ISSUED'),
        (r) => { const u = cleanSpaces(r.no_unit); return u && u !== '-' ? u : null; },
        (a, b) => b.totalLiter - a.totalLiter);
    tbody.innerHTML = ranked.length
        ? ranked.map((u, i) => `<tr><td class="p-3 font-extrabold">#${i + 1}</td><td class="p-3 font-bold">${u.label}</td><td class="p-3">${u.site}</td><td class="p-3">${u.count}x</td><td class="p-3 font-extrabold text-[#0f172a]">${fmtLiter(u.totalLiter)}</td></tr>`).join('')
        : '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data ISSUED unit pada bulan berjalan.</td></tr>';
}

function refreshTopUsers() {
    const tbody = byId('topUserTableBody');
    if (!tbody) return;
    const ranked = buildRanking(getCurrentMonthLogs(),
        (r) => { const p = cleanSpaces(r.pic_name); return p && p !== '-' ? p : 'Tanpa PIC'; },
        (a, b) => b.count - a.count || b.totalLiter - a.totalLiter);
    tbody.innerHTML = ranked.length
        ? ranked.map((u, i) => `<tr><td class="p-3 font-extrabold">#${i + 1}</td><td class="p-3 font-bold">${u.label}</td><td class="p-3">${u.site}</td><td class="p-3 font-extrabold text-[#0f172a]">${u.count} input</td><td class="p-3 font-semibold">${fmtLiter(u.totalLiter)}</td></tr>`).join('')
        : '<tr><td colspan="5" class="p-6 text-center text-slate-400">Belum ada data input user pada bulan berjalan.</td></tr>';
}

// 5. MODAL EVIDENCE, EDIT & EXPORT EXCEL
function openModal(urlHM, urlLiter) {
    const toThumb = (url) => {
        if (!url || url === 'null' || url === 'undefined') return '';
        const m = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || url.match(/id=([a-zA-Z0-9_-]+)/);
        return m?.[1] ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w1000` : url;
    };
    byId('modalImgHM').src = toThumb(urlHM);
    byId('modalImgLiter').src = toThumb(urlLiter);
    byId('imageModal').classList.remove('hidden');
}
const closeModal = () => byId('imageModal').classList.add('hidden');
const closeEditModal = () => byId('editModal').classList.add('hidden');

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

async function handleUpdate(e) {
    e.preventDefault();
    const payload = {
        site_name: byId('editSiteName').value, shift: byId('editShift').value, fuel_storage: byId('editFuelStorage').value,
        receipt_issued: byId('editReceiptIssued').value, no_unit: byId('editNoUnit').value, unit_remark: byId('editKeteranganUnit').value,
        material_type: byId('editMaterialType').value, fuel_amount: parseFloat(byId('editFuelAmount').value) || 0,
        hm_fuel_unit: byId('editHmFuelTruck').value, no_voucher: byId('editNoVoucher').value, pic_name: byId('editPicName').value
    };
    try {
        const res = await gasPost({ action: 'updateLog', id: byId('editId').value, payload });
        if (res.status !== 'success') return alert("Gagal memperbarui data: " + (res.message || "Error"));
        alert("Data berhasil diperbarui!");
        closeEditModal();
        fetchLogs();
    } catch (err) { alert("Gagal terhubung ke server: " + err.message); }
}

function exportToExcel() {
    const startDateVal = byId('startDate')?.value || '', endDateVal = byId('endDate')?.value || '';
    const siteFilter = getAssignedSite() || byId('filterSite')?.value || 'ALL';
    const shiftFilter = byId('filterShift')?.value || 'ALL', txFilter = byId('filterTx')?.value || 'ALL';
    const rowsToExport = (!startDateVal && !endDateVal && siteFilter === 'ALL' && shiftFilter === 'ALL' && txFilter === 'ALL') ? allLogs : currentlyFilteredLogs;
    if (!rowsToExport.length) return alert("Tidak ada data untuk diexport!");

    const excelData = rowsToExport.map((log) => {
        const op = log.created_at ? getOperationalShiftInfo(log.created_at) : null;
        return {
            "Site": log.site_name || '-',
            "Transaksi": normTx(log.receipt_issued) || '-',
            "Tanggal": op ? op.opDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/\./g, '-') : '-',
            "Jam": op ? op.originalDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false }) : '-',
            "Shift": op ? op.shift : (log.shift || '-'),
            "Unit": log.no_unit || '-',
            "HM/KM": log.hm_fuel_unit || '-',
            "Liter": log.fuel_amount || 0,
            "Fuel Storage": log.fuel_storage || '-',
            "Supply": "",
            "Workgroup": log.material_type || '-'
        };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(excelData), "Fuel Logs");
    XLSX.writeFile(wb, `Fuel_Logs_${siteFilter}_${getLocalDateInputValue()}.xlsx`);
}

// 6. EVENT LISTENERS & INITIAL LOAD
['filterSite', 'filterShift', 'filterTx', 'startDate', 'endDate'].forEach((id) => {
    byId(id)?.addEventListener('change', () => { currentPage = 1; renderTable(); });
});
try { if (localStorage.getItem(THEME_KEY) === 'dark') applyTheme(true); } catch (_) {}
initAuthSession();

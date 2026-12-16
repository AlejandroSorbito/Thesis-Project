// Principal workload reports directory: lists faculty with their workload tier.

document.addEventListener('DOMContentLoaded', () => {
    loadCategoryTable();
});

// People type their own names and departments, so they are escaped.
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

async function loadCategoryTable() {
    const tableBody = document.getElementById('directoryTableBody');
    if (!tableBody) return;

    const colSpan = 6;

    try {
        const result = await window.fetchScopedTeachersForPrincipal();
        if (result.error) {
            tableBody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align:center; padding: 2rem; color: #dc2626; font-weight: 500;">${escapeHtml(result.error)}</td></tr>`;
            const counter = document.getElementById('visibleReportCount');
            if (counter) counter.textContent = '0';
            return;
        }
        const profiles = result.teachers || [];

        tableBody.innerHTML = '';

        const enriched = profiles.map((profile, index) => {
            const wlu = window.calculateWLUDetails(profile);
            const tCode = profile.teacher_code || '—';
            const fullName = `${profile.last_name || ''}, ${profile.first_name || 'Faculty'}`;
            const dept = profile.department || 'General Education';
            return { ...profile, wlu, tCode, fullName, dept };
        });

        if (enriched.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 2.5rem; color: #64748b;">No faculty workload records found for your school.</td></tr>`;
            const counter = document.getElementById('visibleReportCount');
            if (counter) counter.textContent = '0';
            return;
        }

        enriched.forEach(item => {
            const wlu = item.wlu;
            let badgeStyle = 'background: #f0f9ff; color: #0284c7; border: 1px solid #bae6fd;';
            if (wlu.tierKey === 'overload') badgeStyle = 'background: #fef2f2; color: #e11d48; border: 1px solid #fecdd3;';
            else if (wlu.tierKey === 'high') badgeStyle = 'background: #fffbeb; color: #d97706; border: 1px solid #fde68a;';
            else if (wlu.tierKey === 'optimal') badgeStyle = 'background: #f0fdf4; color: #16a34a; border: 1px solid #bbf7d0;';
            else if (wlu.tierKey === 'norecord') badgeStyle = 'background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1;';

            const row = document.createElement('tr');
            row.setAttribute('data-tier', wlu.tierKey);
            row.innerHTML = `
                <td class="cell-name"><strong>${escapeHtml(item.fullName)}</strong></td>
                <td class="cell-code"><code style="font-weight:700; color:#0038A8;">${escapeHtml(item.tCode)}</code></td>
                <td class="cell-dept">${escapeHtml(item.dept)}</td>
                <td>
                    <strong style="color:#0f172a;">${wlu.totalHours} hrs</strong>
                    <span style="font-size:0.78rem; color:#64748b;">(${wlu.totalJDS} WLU)</span>
                </td>
                <td><span style="padding:0.25rem 0.65rem; border-radius:999px; font-size:0.72rem; font-weight:700; text-transform:uppercase; display:inline-block; ${badgeStyle}">${wlu.status}</span></td>
                <td class="text-right" style="text-align:right;">
                    <a href="workload_report.html?id=${encodeURIComponent(item.id)}&code=${encodeURIComponent(item.teacher_code || "")}" class="btn-view-report" style="padding:0.4rem 0.8rem; background:#f1f5f9; color:#0f172a; border-radius:6px; text-decoration:none; font-size:0.82rem; font-weight:600;">
                        <i class="fas fa-file-alt"></i> View Report
                    </a>
                </td>
            `;
            tableBody.appendChild(row);
        });

        initWorkloadDirectoryFilters();
    } catch (err) {
        console.error('Error loading category list:', err);
        tableBody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align:center; padding: 2rem; color: #ef4444;">Error loading live roster data.</td></tr>`;
    }
}

function initWorkloadDirectoryFilters() {
    const searchInput = document.getElementById('directorySearch');
    const statusSelect = document.getElementById('statusFilter');

    // Pre-select ?tier= URL parameter when navigated from Principal Dashboard KPI card
    const urlTier = (new URLSearchParams(window.location.search).get('tier') || '').toLowerCase();
    if (statusSelect && ['overload', 'high', 'optimal', 'underload', 'norecord'].includes(urlTier)) {
        statusSelect.value = urlTier;
    }

    const applyFilter = () => {
        const searchVal = (searchInput?.value || '').toLowerCase().trim();
        const statusVal = statusSelect?.value || 'all';
        const rows = document.querySelectorAll('#directoryTableBody tr');
        let visibleCount = 0;

        rows.forEach(row => {
            const name = row.querySelector('.cell-name')?.textContent.toLowerCase() || '';
            const code = row.querySelector('.cell-code')?.textContent.toLowerCase() || '';
            const dept = row.querySelector('.cell-dept')?.textContent.toLowerCase() || '';
            const tier = row.getAttribute('data-tier') || '';

            const matchesQuery = !searchVal || name.includes(searchVal) || code.includes(searchVal) || dept.includes(searchVal);
            const matchesTier = statusVal === 'all' || tier === statusVal;

            if (matchesQuery && matchesTier) {
                row.style.display = '';
                visibleCount++;
            } else {
                row.style.display = 'none';
            }
        });

        const counter = document.getElementById('visibleReportCount');
        if (counter) counter.textContent = visibleCount;

        const emptyBox = document.getElementById('noDirectoryResults');
        if (emptyBox) emptyBox.style.display = visibleCount === 0 ? 'block' : 'none';
    };

    if (searchInput) searchInput.addEventListener('input', applyFilter);
    if (statusSelect) statusSelect.addEventListener('change', applyFilter);

    applyFilter();
}

// Burnout results at the principal's school, one row per report number. Nothing
// here says which teacher a result belongs to (supabase/anonymous_burnout.sql).

const DIRECTORY_COLUMNS = 7;

document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('refreshBtn')?.addEventListener('click', () => window.location.reload());
    await loadBurnoutDirectory();
    setupFilters();
});

function showDirectoryMessage(text, isError) {
    const cell = document.createElement('td');
    cell.colSpan = DIRECTORY_COLUMNS;
    cell.className = `directory-message${isError ? ' is-error' : ''}`;
    cell.textContent = text;
    const row = document.createElement('tr');
    row.appendChild(cell);
    document.getElementById('burnoutTableBody').replaceChildren(row);
}

function directoryRow(report) {
    const tier = window.riskTierFromIndex(report.risk_index);
    const row = document.createElement('tr');
    row.dataset.report = report.report_no.toLowerCase();
    row.dataset.risk = tier;

    const score = (value, max) => (value == null ? '—' : `${Number(value)} / ${max}`);
    row.innerHTML = `
        <td><code class="code-tag-bold"></code></td>
        <td><span class="score-val">${score(report.ee_score, 54)}</span></td>
        <td><span class="score-val">${score(report.dp_score, 30)}</span></td>
        <td><span class="score-val">${score(report.pa_score, 48)}</span></td>
        <td><span class="badge-risk badge-${tier}-risk">${window.schoolBurnout.TIER_LABEL[tier]}</span> <span class="score-val">${Math.round(Number(report.risk_index))}/100</span></td>
        <td class="directory-term"></td>
        <td class="text-right" style="text-align: right;">
            <a class="btn-view-diagnostic"><i class="fas fa-file-lines"></i> View Report</a>
        </td>`;
    row.querySelector('code').textContent = report.report_no;
    row.querySelector('.directory-term').textContent = window.schoolBurnout.termText(report);
    row.querySelector('a').href = `burnout_report.html?report=${encodeURIComponent(report.report_no)}`;
    return row;
}

async function loadBurnoutDirectory() {
    const tableBody = document.getElementById('burnoutTableBody');
    const countsNote = document.getElementById('burnoutCountsNote');
    if (!tableBody) return;

    const [{ reports, error }, totals] = await Promise.all([
        window.schoolBurnout.reports(),
        window.schoolBurnout.summary()
    ]);

    if (totals.assessed !== null) {
        const total = totals.assessed + totals.notAssessed;
        countsNote.textContent = `${totals.assessed} of ${total} teacher${total === 1 ? '' : 's'} at your school ${totals.assessed === 1 ? 'has' : 'have'} taken the assessment.`;
    }
    if (error || !reports.length) {
        showDirectoryMessage(error || window.schoolBurnout.FEW_RESULTS, Boolean(error));
        return;
    }
    tableBody.replaceChildren(...reports.map(directoryRow));
}

function setupFilters() {
    const searchInput = document.getElementById('burnoutSearch');
    const filterSelect = document.getElementById('burnoutTierFilter');

    // Opened from a card on the dashboard: ?tier=high
    const urlTier = (new URLSearchParams(window.location.search).get('tier') || '').toLowerCase();
    if (filterSelect && ['high', 'moderate', 'low'].includes(urlTier)) filterSelect.value = urlTier;

    const filterRows = () => {
        const query = searchInput?.value.toLowerCase().trim() || '';
        const tier = filterSelect?.value || 'all';
        const rows = [...document.querySelectorAll('#burnoutTableBody tr[data-risk]')];
        let visibleCount = 0;

        rows.forEach((row) => {
            const matches = row.dataset.report.includes(query) && (tier === 'all' || row.dataset.risk === tier);
            row.style.display = matches ? '' : 'none';
            if (matches) visibleCount++;
        });

        const counter = document.getElementById('visibleBurnoutCount');
        if (counter) counter.textContent = visibleCount;
        const emptyBox = document.getElementById('noBurnoutResults');
        if (emptyBox) emptyBox.style.display = rows.length && visibleCount === 0 ? 'block' : 'none';
    };

    searchInput?.addEventListener('input', filterRows);
    filterSelect?.addEventListener('change', filterRows);
    filterRows();
}

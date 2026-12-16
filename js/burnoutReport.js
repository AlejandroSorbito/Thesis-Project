// One burnout result for principals, found by its report number. The page never
// learns whose result it is (supabase/anonymous_burnout.sql).

const RISK_DISPLAY = {
    high: { note: 'Support is recommended', theme: 'danger', box: '' },
    moderate: { note: 'Keep an eye on the school average', theme: 'warning', box: 'tier-moderate' },
    low: { note: 'No immediate concern', theme: 'success', box: 'tier-low' }
};
const SUBSCALE_DISPLAY = {
    high: { card: 'subscale-danger', badge: 'badge-high' },
    moderate: { card: 'subscale-warning', badge: 'badge-mod' },
    low: { card: 'subscale-success', badge: 'badge-optimal' }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnBackDirectory')?.addEventListener('click', () => {
        window.location.href = 'burnout_reports_directory.html';
    });
    document.getElementById('refreshBtn')?.addEventListener('click', () => window.location.reload());
    document.getElementById('btnPrintReport')?.addEventListener('click', () => window.print());
    document.getElementById('downloadPdfBtn')?.addEventListener('click', downloadPdf);

    loadDiagnostic();
});

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function renderSubscale(key, score, max, level) {
    const card = document.getElementById(`card${key}`);
    const badge = document.getElementById(`badge${key}`);
    const scoreEl = document.getElementById(`score${key}`);

    if (score === null) {
        card.className = 'subscale-card';
        badge.className = 'subscale-badge';
        badge.textContent = 'No score';
        scoreEl.innerHTML = `- <span class="subscale-max">/ ${max}</span>`;
        return;
    }
    const style = SUBSCALE_DISPLAY[level.concern];
    card.className = `subscale-card ${style.card}`;
    badge.className = `subscale-badge ${style.badge}`;
    badge.textContent = level.label;
    scoreEl.innerHTML = `${score} <span class="subscale-max">/ ${max}</span>`;
}

// What the school can offer everyone, based on the scores only: the principal
// cannot know which teacher to offer it to.
function supportSuggestions(tier, levels) {
    const items = [];
    if (levels.ee.concern === 'high') {
        items.push('<strong>Rest and recovery:</strong> emotional exhaustion is high. Protect break times for everyone and keep meetings and paperwork outside class hours to a minimum.');
    }
    if (levels.dp.concern === 'high') {
        items.push('<strong>Open support:</strong> depersonalization is high. Remind all teachers who they can talk to in confidence, and offer check-ins that anyone can ask for.');
    }
    if (levels.pa.concern === 'high') {
        items.push('<strong>Recognition and mentoring:</strong> personal accomplishment is low. Acknowledge teachers\' work in meetings, and open LAC sessions or peer mentoring to everyone.');
    }
    if (!items.length) {
        items.push(tier === 'low'
            ? '<strong>No immediate action needed:</strong> keep up the regular assessments.'
            : '<strong>Keep checking:</strong> the overall risk is not low. Compare the school average with the next trimester.');
    }
    return items;
}

// The signed-in principal's own school, for the heading.
async function viewerSchool() {
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session?.user) return null;
    const { data } = await window.supabaseClient
        .from('profiles').select('school, assigned_institution').eq('id', session.user.id).single();
    return data?.school || data?.assigned_institution || null;
}

async function loadDiagnostic() {
    const reportNo = (new URLSearchParams(window.location.search).get('report') || '').trim().toUpperCase();
    const message = document.getElementById('reportLoadMessage');
    const buttons = [document.getElementById('btnPrintReport'), document.getElementById('downloadPdfBtn')];
    buttons.forEach((btn) => { if (btn) btn.disabled = true; });
    const stop = (text) => {
        message.textContent = text;
        message.classList.add('is-error');
    };

    if (!reportNo) return stop('No report selected. Open a report from the Burnout Reports page.');

    const [{ reports, error }, school] = await Promise.all([window.schoolBurnout.reports(), viewerSchool()]);
    if (error) return stop(error);
    if (!reports.length) return stop(window.schoolBurnout.FEW_RESULTS);
    const report = reports.find((r) => r.report_no === reportNo);
    if (!report) return stop(`There is no report ${reportNo} in your school's latest results. Open the Burnout Reports page for the current list.`);

    const number = (value) => (value == null ? null : Number(value));
    const ee = number(report.ee_score);
    const dp = number(report.dp_score);
    const pa = number(report.pa_score);
    const tier = window.riskTierFromIndex(report.risk_index);
    const levels = window.classifyMbiSubscales(ee ?? 0, dp ?? 0, pa ?? 48);
    const risk = RISK_DISPLAY[tier];

    setText('diagnosticSchool', school || 'Kandili Faculty Wellness');
    setText('diagnosticGeneratedDate', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));
    setText('diagnosticReportNo', report.report_no);
    setText('diagnosticTerm', window.schoolBurnout.termText(report));

    const tierEl = document.getElementById('diagnosticRiskTier');
    tierEl.textContent = window.schoolBurnout.TIER_LABEL[tier].toUpperCase();
    tierEl.className = `tier-val text-${risk.theme}`;
    setText('diagnosticRiskSub', `Risk index ${Math.round(Number(report.risk_index))}/100 · ${risk.note}`);
    document.getElementById('diagnosticTierBox').className = `overall-tier-box ${risk.box}`.trim();

    renderSubscale('EE', ee, 54, levels.ee);
    renderSubscale('DP', dp, 30, levels.dp);
    renderSubscale('PA', pa, 48, levels.pa);

    document.getElementById('reliefStrategiesList').innerHTML = supportSuggestions(tier, levels)
        .map((item) => `<li><i class="fas fa-check-circle text-purple"></i><span>${item}</span></li>`)
        .join('');

    document.title = `Burnout Report ${report.report_no} • Kandili Workspace`;
    message.hidden = true;
    document.getElementById('reportDocumentSheet').hidden = false;
    buttons.forEach((btn) => { if (btn) btn.disabled = false; });
}

function downloadPdf() {
    const sheet = document.getElementById('reportDocumentSheet');
    if (!sheet || sheet.hidden) return;
    if (typeof html2pdf === 'undefined') {
        window.print();
        return;
    }
    const reportNo = document.getElementById('diagnosticReportNo').textContent.trim();
    html2pdf().set({
        margin: [10, 10, 10, 10],
        filename: `Burnout_Report_${reportNo.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] }
    }).from(sheet).save();
}

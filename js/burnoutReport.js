// Burnout diagnostic for principals: one teacher's latest MBI-ES assessment,
// identified by teacher code only. Uses the same classification as the
// burnout directory and the teacher's own report.

const RISK_DISPLAY = {
    high: { label: 'HIGH RISK', note: 'Supportive follow-up recommended', theme: 'danger', box: '' },
    moderate: { label: 'MODERATE RISK', note: 'Monitor and check in', theme: 'warning', box: 'tier-moderate' },
    low: { label: 'LOW RISK', note: 'No immediate concern', theme: 'success', box: 'tier-low' },
    unassessed: { label: 'NOT ASSESSED', note: 'No MBI-ES assessment on record', theme: 'muted', box: 'tier-unassessed' }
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

function formatDate(value) {
    return new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function renderSubscale(key, score, max, level) {
    const card = document.getElementById(`card${key}`);
    const badge = document.getElementById(`badge${key}`);
    const scoreEl = document.getElementById(`score${key}`);

    if (score == null) {
        card.className = 'subscale-card';
        badge.className = 'subscale-badge';
        badge.textContent = 'Not assessed';
        scoreEl.innerHTML = `- <span class="subscale-max">/ ${max}</span>`;
        return;
    }
    const style = SUBSCALE_DISPLAY[level.concern];
    card.className = `subscale-card ${style.card}`;
    badge.className = `subscale-badge ${style.badge}`;
    badge.textContent = level.label;
    scoreEl.innerHTML = `${score} <span class="subscale-max">/ ${max}</span>`;
}

// Suggestions follow from the scores and workload; nothing is shown that the
// data doesn't support.
function supportSuggestions(burnout, levels, wlu) {
    if (!burnout.hasAssessment) {
        return ['<strong>Request an assessment:</strong> ask the teacher to complete the MBI-ES check-in so their well-being can be reviewed.'];
    }
    const items = [];
    if (levels.ee.concern === 'high') {
        items.push(`<strong>Review workload:</strong> emotional exhaustion is high. Current workload is ${wlu.totalHours} hrs/week, including ${(wlu.ancillaryHours + wlu.assignmentHours).toFixed(1)} hrs of ancillary duties and assignments; consider redistributing some of these.`);
    } else if (['OVERLOAD', 'MAXIMIZED', 'HIGH'].includes(wlu.status)) {
        items.push(`<strong>Watch workload:</strong> the workload status is ${wlu.status} (${wlu.totalHours} hrs/week), which can raise exhaustion over time.`);
    }
    if (levels.dp.concern === 'high') {
        items.push('<strong>Supportive check-in:</strong> depersonalization is high. Schedule a private conversation focused on support and resources, not performance.');
    }
    if (levels.pa.concern === 'high') {
        items.push('<strong>Recognition and mentoring:</strong> personal accomplishment is low. Acknowledge the teacher\'s work and offer LAC sessions or peer mentoring.');
    }
    if (!items.length && burnout.tier === 'moderate') {
        items.push('<strong>Check in regularly:</strong> overall risk is moderate. Follow up at the next assessment cycle.');
    }
    if (!items.length) {
        items.push('<strong>No immediate action needed:</strong> continue regular wellness check-ins.');
    }
    return items;
}

async function loadDiagnostic() {
    const params = new URLSearchParams(window.location.search);
    const message = document.getElementById('reportLoadMessage');
    const sheet = document.getElementById('reportDocumentSheet');
    const buttons = [document.getElementById('btnPrintReport'), document.getElementById('downloadPdfBtn')];
    buttons.forEach((btn) => { if (btn) btn.disabled = true; });

    const { teacher, schoolYear, error } = await window.fetchTeacherForPrincipal(params.get('id'));
    if (error) {
        message.textContent = error;
        message.classList.add('is-error');
        return;
    }

    const burnout = window.classifyBurnoutStatus(teacher);
    const wlu = window.calculateWLUDetails(teacher);
    const levels = window.classifyMbiSubscales(burnout.ee ?? 0, burnout.dp ?? 0, burnout.pa ?? 48);
    const risk = RISK_DISPLAY[burnout.tier] || RISK_DISPLAY.unassessed;
    const code = teacher.teacher_code || params.get('code') || 'Not assigned';

    setText('diagnosticSchool', teacher.school || 'Kandili Faculty Wellness');
    setText('diagnosticAssessedDate', burnout.latestAssessment ? formatDate(burnout.latestAssessment.created_at) : 'never');
    setText('diagnosticGeneratedDate', formatDate(new Date()));
    setText('diagnosticTeacherCode', code);
    setText('diagnosticDept', teacher.department || 'Not set');

    const hoursEl = document.getElementById('diagnosticHours');
    hoursEl.textContent = `${wlu.totalHours} hrs/week in SY ${schoolYear} (${wlu.status})`;
    hoursEl.className = `info-val ${wlu.statusClass}`;

    const tierEl = document.getElementById('diagnosticRiskTier');
    tierEl.textContent = risk.label;
    tierEl.className = `tier-val text-${risk.theme}`;
    setText('diagnosticRiskSub', burnout.hasAssessment ? `Risk index ${Math.round(burnout.riskIndex)}/100 · ${risk.note}` : risk.note);
    document.getElementById('diagnosticTierBox').className = `overall-tier-box ${risk.box}`.trim();

    renderSubscale('EE', burnout.ee, 54, levels.ee);
    renderSubscale('DP', burnout.dp, 30, levels.dp);
    renderSubscale('PA', burnout.pa, 48, levels.pa);

    document.getElementById('reliefStrategiesList').innerHTML = supportSuggestions(burnout, levels, wlu)
        .map((item) => `<li><i class="fas fa-check-circle text-purple"></i><span>${item}</span></li>`)
        .join('');

    document.title = `Burnout Diagnostic: ${code} • Kandili Workspace`;
    message.hidden = true;
    sheet.hidden = false;
    buttons.forEach((btn) => { if (btn) btn.disabled = false; });
}

function downloadPdf() {
    const sheet = document.getElementById('reportDocumentSheet');
    if (!sheet || sheet.hidden) return;
    if (typeof html2pdf === 'undefined') {
        window.print();
        return;
    }
    const code = document.getElementById('diagnosticTeacherCode')?.textContent.trim() || 'TEACHER';
    html2pdf().set({
        margin: [10, 10, 10, 10],
        filename: `MBI_Burnout_Diagnostic_${code.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] }
    }).from(sheet).save();
}

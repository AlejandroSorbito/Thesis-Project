// Teacher's own MBI-ES results: latest scores, risk index over time, and the
// history of every assessment. Nothing is shown until there is real data.
let trendChartInstance = null;

const TIER_LABELS = { high: 'High Risk', moderate: 'Moderate Risk', low: 'Low Risk' };
const TIER_COLORS = { high: '#be123c', moderate: '#b45309', low: '#15803d' };
// Severity colours for the subscale notes; 'concern' comes from classifyMbiSubscales.
const CONCERN_CLASSES = { high: 'text-crimson', moderate: 'text-amber', low: 'text-green' };

document.addEventListener('DOMContentLoaded', loadTeacherAnalytics);

function show(id, visible = true) {
    const element = document.getElementById(id);
    if (element) element.hidden = !visible;
}

function setText(id, text) {
    const element = document.getElementById(id);
    if (element) element.textContent = text;
}

function formatDate(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
    return new Date(value).toLocaleDateString('en-US', options);
}

// DepEd school years run June to May; an assessment belongs to the year it was taken in.
function schoolYearOf(value) {
    const date = new Date(value);
    const start = date.getMonth() >= 5 ? date.getFullYear() : date.getFullYear() - 1;
    return `${start}-${start + 1}`;
}

async function loadTeacherAnalytics() {
    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        const { data: logs, error } = await window.supabaseClient
            .from('burnout_assessments')
            .select('*')
            .eq('teacher_id', session.user.id)
            .order('created_at', { ascending: false });
        if (error) throw error;

        if (!logs || logs.length === 0) {
            show('analyticsEmpty');
            return;
        }

        updateMetricCards(logs[0], logs[1]);
        renderHistoryTable(logs);
        renderTrajectoryChart(logs.slice().reverse());
        ['analyticsResults', 'analyticsTrend', 'analyticsHistory'].forEach((id) => show(id));
    } catch (err) {
        console.error('Failed to load teacher analytics:', err);
        setText('analyticsError', `Could not load your assessments: ${err.message || err}. Refresh the page to try again.`);
        show('analyticsError');
    }
}

function updateMetricCards(latest, previous) {
    const risk = Number(latest.risk_index);
    const tier = window.riskTierFromIndex(risk);

    const riskValue = document.getElementById('riskValue');
    riskValue.textContent = Math.round(risk);
    riskValue.style.color = TIER_COLORS[tier];
    const badge = document.getElementById('riskBadge');
    badge.textContent = TIER_LABELS[tier];
    badge.className = `badge-subscale-status status-${tier}`;

    const change = document.getElementById('riskChange');
    if (previous) {
        const diff = Math.round(risk - Number(previous.risk_index));
        const icon = document.createElement('i');
        icon.className = `fas fa-${diff > 0 ? 'arrow-up text-crimson' : diff < 0 ? 'arrow-down text-green' : 'minus'}`;
        const amount = document.createElement('strong');
        amount.textContent = diff === 0 ? 'No change' : `${diff > 0 ? '+' : ''}${diff} pts`;
        change.replaceChildren(icon, amount, document.createTextNode(` since ${formatDate(previous.created_at)}`));
    } else {
        change.textContent = `Taken ${formatDate(latest.created_at)}. Your first assessment.`;
    }

    const levels = window.classifyMbiSubscales(Number(latest.ee_score), Number(latest.dp_score), Number(latest.pa_score));
    [['ee', latest.ee_score, 54], ['dp', latest.dp_score, 30], ['pa', latest.pa_score, 48]].forEach(([key, score, max]) => {
        setText(`${key}Value`, score);
        document.getElementById(`${key}Bar`).style.width = `${Math.min(100, Math.round((Number(score) / max) * 100))}%`;
        const note = document.getElementById(`${key}Level`);
        note.textContent = levels[key].label;
        note.className = `metric-footer-note ${CONCERN_CLASSES[levels[key].concern]}`;
    });
}

function renderHistoryTable(logs) {
    setText('historyCount', `${logs.length} assessment${logs.length === 1 ? '' : 's'}`);

    document.getElementById('historyBody').replaceChildren(...logs.map((log) => {
        const tier = window.riskTierFromIndex(log.risk_index);
        const row = document.createElement('tr');
        const cell = (content) => {
            const td = document.createElement('td');
            if (content instanceof Node) td.append(content); else td.textContent = content;
            row.append(td);
            return td;
        };

        const date = document.createElement('strong');
        date.textContent = formatDate(log.created_at);
        cell(date);
        cell(log.term ? `SY ${log.school_year} · Trimester ${log.term}` : `SY ${schoolYearOf(log.created_at)}`);
        cell(`${log.ee_score} / 54`);
        cell(`${log.dp_score} / 30`);
        cell(`${log.pa_score} / 48`);
        const risk = document.createElement('strong');
        risk.textContent = `${Math.round(Number(log.risk_index))} / 100`;
        risk.style.color = TIER_COLORS[tier];
        cell(risk);
        const badge = document.createElement('span');
        badge.className = `status-badge status-${tier}`;
        badge.textContent = TIER_LABELS[tier];
        cell(badge);

        const link = document.createElement('a');
        link.className = 'btn-outline btn-sm';
        link.href = `teacher_report.html?id=${encodeURIComponent(log.id)}`;
        link.innerHTML = '<i class="fas fa-file-alt"></i> View Report';
        cell(link).style.textAlign = 'right';
        return row;
    }));
}

function renderTrajectoryChart(orderedLogs) {
    const canvas = document.getElementById('burnoutTrendChart');
    if (!canvas || typeof Chart === 'undefined') return;
    show('trendNote', orderedLogs.length < 2);

    if (trendChartInstance) trendChartInstance.destroy();
    trendChartInstance = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
            labels: orderedLogs.map((log) => formatDate(log.created_at)),
            datasets: [{
                label: 'Risk Index',
                data: orderedLogs.map((log) => Number(log.risk_index)),
                borderColor: '#e11d48',
                backgroundColor: 'rgba(225, 29, 72, 0.1)',
                borderWidth: 3,
                pointRadius: 5,
                pointBackgroundColor: '#e11d48',
                fill: true,
                tension: 0.3
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { min: 0, max: 100, title: { display: true, text: 'Risk Index (0-100)' } },
                x: { grid: { display: false } }
            }
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('mbiForm');
    if (form) {
        form.addEventListener('submit', handleAssessmentSubmit);
        setUpParts(form);
        showAssessmentStatus();
    }
});

// The 22 questions show one part at a time, so nobody scrolls through them all.
let currentPart = 1;
const LAST_PART = 3;

const partRows = (part) => [...document.querySelectorAll(`[data-part="${part}"] .question-row`)];
const isAnswered = (row) => Boolean(row.querySelector('input:checked'));

function setUpParts(form) {
    form.addEventListener('change', (event) => {
        event.target.closest('.question-row')?.classList.remove('is-missing');
        document.getElementById('assessmentMissing').textContent = '';
        updatePartCounts();
    });
    document.querySelectorAll('[data-step]').forEach(button => {
        button.addEventListener('click', () => goToPart(Number(button.dataset.step)));
    });
    document.getElementById('assessmentNextBtn').addEventListener('click', () => goToPart(currentPart + 1));
    document.getElementById('assessmentBackBtn').addEventListener('click', () => goToPart(currentPart - 1));
    document.getElementById('resetAssessmentBtn').addEventListener('click', async () => {
        const confirmed = await window.askConfirm('Clear your answers in all three parts?', { confirmLabel: 'Clear answers', danger: true });
        if (!confirmed) return;
        form.reset();
        document.querySelectorAll('.question-row.is-missing').forEach(row => row.classList.remove('is-missing'));
        updatePartCounts();
        showPart(1);
    });
    const nav = document.querySelector('.theme-nav');
    if (nav) form.style.setProperty('--assessment-nav-height', `${nav.offsetHeight}px`);
    updatePartCounts();
}

function updatePartCounts() {
    document.querySelectorAll('[data-step]').forEach(button => {
        const rows = partRows(button.dataset.step);
        const answered = rows.filter(isAnswered).length;
        button.querySelector('[data-answered]').textContent = answered;
        button.classList.toggle('is-done', answered === rows.length);
    });
}

// Going back is always allowed; going forward needs every earlier part answered.
function goToPart(part) {
    if (partsCompleteBefore(part)) showPart(part);
}

function showPart(part) {
    currentPart = part;
    document.querySelectorAll('[data-part]').forEach(section => {
        section.hidden = Number(section.dataset.part) !== part;
    });
    document.querySelectorAll('[data-step]').forEach(button => {
        if (Number(button.dataset.step) === part) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
    });
    document.getElementById('assessmentBackBtn').hidden = part === 1;
    document.getElementById('assessmentNextBtn').hidden = part === LAST_PART;
    document.getElementById('submitAssessmentBtn').hidden = part !== LAST_PART;
    document.getElementById('assessmentMissing').textContent = '';
    document.getElementById(`partTitle${part}`).focus({ preventScroll: true });
    document.querySelector('.app-main-content')?.scrollTo?.({ top: 0 });
}

// Shows the first part with a blank answer and marks what is missing.
function partsCompleteBefore(part) {
    for (let earlier = 1; earlier < part; earlier++) {
        const missing = partRows(earlier).filter(row => !isAnswered(row));
        if (!missing.length) continue;
        if (earlier !== currentPart) showPart(earlier);
        missing.forEach(row => row.classList.add('is-missing'));
        document.getElementById('assessmentMissing').textContent =
            `${missing.length} ${missing.length === 1 ? 'question still needs' : 'questions still need'} an answer.`;
        missing[0].querySelector('input').focus({ preventScroll: true });
        missing[0].scrollIntoView?.({ block: 'nearest' });
        return false;
    }
    return true;
}

// Whether the admin has this trimester's assessment open
// (supabase/assessment_terms.sql). The database also refuses a submission
// while it is closed. Before that file is run, the form always shows.
async function showAssessmentStatus() {
    const { data: status, error } = await window.supabaseClient.rpc('my_assessment_status');
    if (error || !status?.term) return;
    const note = document.getElementById('assessmentTermNote');
    const period = `Trimester ${status.term}, SY ${status.school_year}`;
    const takenOn = status.taken_at
        ? new Date(status.taken_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
        : '';
    note.hidden = false;
    note.classList.toggle('is-closed', !status.open);
    document.getElementById('mbiForm').hidden = !status.open;
    if (!status.open) {
        note.textContent = `The assessment is closed for ${period}.${takenOn ? ` You took it on ${takenOn}.` : ''} It will open here when your administrator turns it on.`;
    } else {
        note.textContent = takenOn
            ? `You already took the ${period} assessment on ${takenOn}. Submitting again adds a new result, and the newest one counts.`
            : `This is your assessment for ${period}.`;
    }
}

async function handleAssessmentSubmit(event) {
    event.preventDefault();

    // Pressing Enter in an earlier part submits the form; treat it as Next.
    if (currentPart < LAST_PART) {
        goToPart(currentPart + 1);
        return;
    }
    if (!partsCompleteBefore(LAST_PART + 1)) return;

    const submitBtn = document.getElementById('submitAssessmentBtn');
    const resultDiv = document.getElementById('result');

    const formData = new FormData(event.target);

    // MBI-ES Subscale Sums
    let eeScore = 0; // Q1 to Q9 (Max 54)
    let dpScore = 0; // Q10 to Q14 (Max 30)
    let paScore = 0; // Q15 to Q22 (Max 48)

    for (let i = 1; i <= 9; i++) {
        eeScore += parseInt(formData.get(`q${i}`) || 0, 10);
    }
    for (let i = 10; i <= 14; i++) {
        dpScore += parseInt(formData.get(`q${i}`) || 0, 10);
    }
    for (let i = 15; i <= 22; i++) {
        paScore += parseInt(formData.get(`q${i}`) || 0, 10);
    }

    // Standardized Formula Calculation (Weighted composite)
    const eeNorm = eeScore / 54;
    const dpNorm = dpScore / 30;
    const paInverseNorm = 1 - (paScore / 48);

    const rawRiskIndex = (0.50 * eeNorm + 0.30 * dpNorm + 0.20 * paInverseNorm) * 100;
    const riskIndex = parseFloat(rawRiskIndex.toFixed(2)); // Rounded to 2 decimal places for DECIMAL(5,2)

    if (submitBtn) {
        submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Submitting...`;
        submitBtn.disabled = true;
    }

    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) {
            await window.showMessage("Session expired. Please log in again.");
            window.location.href = "../general/login.html";
            return;
        }

        // Insert into Supabase
        const { error } = await window.supabaseClient
            .from('burnout_assessments')
            .insert({
                teacher_id: session.user.id,
                ee_score: eeScore,
                dp_score: dpScore,
                pa_score: paScore,
                risk_index: riskIndex
            });

        if (error) throw error;
        await window.logActivity?.('assessment.submit', 'MBI-ES well-being check-in');

        // Older versions remembered "assessed" in the browser for every account.
        localStorage.removeItem('kandili_trimester_assessed');
        sessionStorage.removeItem('kandili_trimester_assessed');

        if (resultDiv) {
            resultDiv.style.display = 'block';
            resultDiv.innerHTML = `
                <div style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 1rem; border-radius: 8px; margin-top: 1rem;">
                    <strong style="color: #166534; font-size: 1.1rem;"><i class="fas fa-check-circle"></i> Assessment Recorded!</strong>
                    <p style="margin-top: 0.5rem; color: #15803d;">
                        Calculated Risk Index: <strong>${riskIndex}/100</strong> (EE: ${eeScore}/54 | DP: ${dpScore}/30 | PA: ${paScore}/48)
                    </p>
                </div>
            `;
        }

        await window.showMessage(`Assessment submitted successfully! Calculated Risk Score: ${riskIndex}`);
        
        // Redirect to Analytics Page
        setTimeout(() => {
            window.location.href = 'teacher_analytics.html';
        }, 1200);

    } catch (err) {
        console.error("Failed to record assessment:", err);
        await window.showMessage("Submission failed: " + (err.message || err));
    } finally {
        if (submitBtn) {
            submitBtn.innerHTML = `<i class="fas fa-paper-plane"></i> Submit Assessment`;
            submitBtn.disabled = false;
        }
    }
}
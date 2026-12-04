// Faculty workload report for principals: one teacher's teaching load,
// ancillary duties and Magna Carta check, from the same data and
// calculation as the workload directory.

const TEACHING_LIMIT_HOURS = 30;
const COMBINED_LIMIT_HOURS = 40;

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnBackDirectory')?.addEventListener('click', () => {
        window.location.href = 'workload_reports_directory.html';
    });
    document.getElementById('refreshBtn')?.addEventListener('click', () => window.location.reload());
    document.getElementById('btnPrintReport')?.addEventListener('click', () => window.print());
    document.getElementById('downloadPdfBtn')?.addEventListener('click', downloadPdf);

    loadReport();
});

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function fullName(profile) {
    return [profile?.first_name, profile?.last_name].filter(Boolean).join(' ');
}

function hours(value) {
    return `${(Math.round(value * 10) / 10).toFixed(1)} hrs`;
}

async function loadReport() {
    const params = new URLSearchParams(window.location.search);
    const message = document.getElementById('reportLoadMessage');
    const sheet = document.getElementById('reportDocumentSheet');
    const buttons = [document.getElementById('btnPrintReport'), document.getElementById('downloadPdfBtn')];
    buttons.forEach((btn) => { if (btn) btn.disabled = true; });

    const { teacher, viewer, error } = await window.fetchTeacherForPrincipal(params.get('id'));
    if (error) {
        message.textContent = error;
        message.classList.add('is-error');
        return;
    }

    const wlu = window.calculateWLUDetails(teacher);
    const teachingLoads = teacher.teaching_loads || [];
    const duties = teacher.ancillary_duties || [];
    const name = fullName(teacher) || 'Unnamed teacher';
    const code = teacher.teacher_code || params.get('code') || 'Not assigned';

    setText('reportSchoolName', teacher.school || 'Department of Education');
    const years = [...new Set([...teachingLoads, ...duties].map((row) => row.school_year).filter(Boolean))].sort();
    setText('reportSchoolYears', years.join(', ') || teacher.class_program?.schoolYear || 'Not set');
    setText('reportGeneratedDate', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));

    setText('reportFacultyName', name);
    setText('reportTeacherCode', code);
    setText('reportDepartment', teacher.department || 'Not set');
    setText('reportAdvisory', teacher.advisory_class || 'None');

    const tierEl = document.getElementById('reportStatusTier');
    tierEl.textContent = wlu.status;
    tierEl.className = `tier-val ${wlu.statusClass}`;
    document.getElementById('tierBoxContainer').className = `overall-tier-box tier-${wlu.tierKey}`;
    setText('reportTotalHours', `${hours(wlu.totalHours)} / week (${wlu.totalJDS} WLU)`);

    // Teaching load. Without workload rows, the hours come from the uploaded
    // class program, the same fallback the directory uses.
    const teachingBody = document.getElementById('teachingLoadBody');
    if (teachingLoads.length) {
        teachingBody.innerHTML = teachingLoads.map((load) => `
            <tr>
                <td>${escapeHtml(load.subject_category)}</td>
                <td>${escapeHtml(load.grade_level || '-')}</td>
                <td>${escapeHtml(load.school_year || '-')}</td>
                <td class="text-right">${Number(load.minutes_per_week) || 0}</td>
                <td class="text-right font-bold">${hours((Number(load.minutes_per_week) || 0) / 60)}</td>
            </tr>`).join('');
    } else if (wlu.teachingHours > 0) {
        teachingBody.innerHTML = `
            <tr>
                <td colspan="4">From the uploaded class program timetable (no subject breakdown saved)</td>
                <td class="text-right font-bold">${hours(wlu.teachingHours)}</td>
            </tr>`;
    } else {
        teachingBody.innerHTML = '<tr><td colspan="5" class="empty-row">No teaching load recorded.</td></tr>';
    }
    setText('subtotalTeachingLoad', `${hours(wlu.teachingHours)}/wk`);

    const ancillaryBody = document.getElementById('ancillaryLoadBody');
    ancillaryBody.innerHTML = duties.length
        ? duties.map((duty) => `
            <tr>
                <td>${escapeHtml(window.dutyTitle(duty))}</td>
                <td>${window.isSpecialAssignment(duty) ? 'Special assignment' : 'Ancillary duty'}</td>
                <td>${escapeHtml(duty.school_year || '-')}</td>
                <td class="text-right font-bold">${hours(parseFloat(duty.hours_per_week || duty.hours || 0))}</td>
            </tr>`).join('')
        : '<tr><td colspan="4" class="empty-row">No ancillary duties recorded.</td></tr>';
    setText('subtotalAncillaryLoad', `${hours(wlu.ancillaryHours + wlu.assignmentHours)}/wk`);

    const findings = [];
    if (wlu.teachingHours > TEACHING_LIMIT_HOURS) {
        findings.push({ ok: false, text: `Teaching load is ${hours(wlu.teachingHours - TEACHING_LIMIT_HOURS)} over the 30-hour weekly limit.` });
    } else {
        findings.push({ ok: true, text: `Teaching load (${hours(wlu.teachingHours)}) is within the 30-hour weekly limit.` });
    }
    if (wlu.totalHours > COMBINED_LIMIT_HOURS) {
        findings.push({ ok: false, text: `Combined workload is ${hours(wlu.totalHours - COMBINED_LIMIT_HOURS)} over the 40-hour weekly limit. Consider redistributing ancillary duties.` });
    } else {
        findings.push({ ok: true, text: `Combined workload (${hours(wlu.totalHours)}) is within the 40-hour weekly limit.` });
    }
    if (!teachingLoads.length && !duties.length && wlu.totalHours === 0) {
        findings.push({ ok: false, text: 'No workload has been recorded for this teacher yet.' });
    }
    document.getElementById('evaluationList').innerHTML = findings.map((finding) => `
        <li class="${finding.ok ? 'text-success' : 'text-danger'}">
            <i class="fas ${finding.ok ? 'fa-check-circle' : 'fa-triangle-exclamation'}"></i> ${escapeHtml(finding.text)}
        </li>`).join('');

    setText('signatureTeacher', name);
    setText('signaturePrincipal', fullName(viewer));

    document.title = `Workload Report: ${name} • Kandili Workspace`;
    message.hidden = true;
    sheet.hidden = false;
    buttons.forEach((btn) => { if (btn) btn.disabled = false; });
}

function downloadPdf() {
    const element = document.getElementById('reportDocumentSheet');
    if (!element || element.hidden) return;
    if (typeof html2pdf === 'undefined') {
        window.print();
        return;
    }
    const name = document.getElementById('reportFacultyName')?.textContent.trim() || 'Teacher';
    html2pdf().set({
        margin: [10, 10, 10, 10],
        filename: `Workload_Report_${name.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] }
    }).from(element).save();
}

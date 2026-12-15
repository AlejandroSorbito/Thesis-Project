// Class program page: the signed-in teacher's saved class program, or, when a
// principal opens ?teacherId=, that teacher's (same school only).

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const TEACHING_LIMIT_HOURS = 30;

document.addEventListener('DOMContentLoaded', loadClassProgramPage);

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

function showMessage(html, isError = false) {
    const message = document.getElementById('programMessage');
    message.innerHTML = html;
    message.classList.toggle('is-error', isError);
    message.hidden = false;
}

async function loadTeacher(userId, teacherId) {
    if (teacherId && teacherId !== userId) {
        const { teacher, error } = await window.fetchTeacherForPrincipal(teacherId, null);
        return { teacher, error, isOwn: false };
    }
    const { data: teacher, error } = await window.supabaseClient
        .from('profiles')
        .select('*, teaching_loads ( * ), ancillary_duties ( * )')
        .eq('id', userId)
        .single();
    if (teacher && !teacher.class_program) {
        // Programs saved before they were stored on the profile live only in this browser.
        const cached = localStorage.getItem(`kandili_extracted_class_program_${userId}`);
        if (cached) teacher.class_program = JSON.parse(cached);
    }
    return { teacher, error: error?.message, isOwn: true };
}

// The school's principal, unless the uploaded file named one. Teachers can't
// read other profiles, so the name comes from my_school_principal_name()
// (supabase/security_fixes.sql); principals can also look it up directly.
async function principalNameFor(teacher, program) {
    if (program.principalName) return program.principalName;
    const { data: name, error } = await window.supabaseClient.rpc('my_school_principal_name');
    if (!error && name) return name;
    if (!teacher.school) return '';
    const { data } = await window.supabaseClient
        .from('profiles')
        .select('first_name, last_name')
        .eq('role', 'principal')
        .eq('school', teacher.school)
        .limit(1);
    return fullName(data?.[0]);
}

function isNonTeaching(text) {
    const lower = String(text || '').toLowerCase();
    return window.NON_TEACHING_KEYWORDS.some((keyword) => lower.includes(keyword));
}

function renderTimetable(program) {
    const rows = program.scheduleMatrix;
    const teaches = window.taughtSubjectFilter(program);
    const notTaught = (cell) => window.isTeachingSubject(cell) && !teaches(cell);
    const cellAttrs = (cell) => (isNonTeaching(cell) ? ' class="break-cell"'
        : notTaught(cell) ? ' class="not-taught-cell" title="Taught by another teacher"' : '');
    let anyNotTaught = false;
    document.getElementById('matrix-body').innerHTML = rows.map((row) => {
        const cells = DAY_KEYS.map((day) => String(row[day] || '').trim());
        if (cells.some(notTaught)) anyNotTaught = true;
        const time = `<td class="time-col">${escapeHtml(row.time)}</td>`;
        // The same entry every day (e.g. Recess) is shown once across the week.
        if (cells[0] && cells.every((cell) => cell === cells[0])) {
            const rowClass = isNonTeaching(cells[0]) ? ' class="break-row"' : '';
            return `<tr${rowClass}>${time}<td colspan="5"${rowClass ? '' : cellAttrs(cells[0])}>${escapeHtml(cells[0])}</td></tr>`;
        }
        return `<tr>${time}${cells.map((cell) => `<td${cellAttrs(cell)}>${escapeHtml(cell)}</td>`).join('')}</tr>`;
    }).join('');
    const legend = document.getElementById('timetableLegend');
    if (legend) legend.hidden = !anyNotTaught;
}

async function loadClassProgramPage() {
    const printBtn = document.getElementById('printProgramBtn');
    if (printBtn) printBtn.disabled = true;

    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session?.user) {
        showMessage('No active session found.', true);
        return;
    }

    const teacherId = new URLSearchParams(window.location.search).get('teacherId');
    const { teacher, error, isOwn } = await loadTeacher(session.user.id, teacherId);
    if (error || !teacher) {
        showMessage(escapeHtml(error || 'Teacher not found.'), true);
        return;
    }

    const name = fullName(teacher) || 'Unnamed teacher';
    const program = teacher.class_program;
    if (!program?.scheduleMatrix?.length) {
        showMessage(isOwn
            ? 'You haven\'t uploaded a class program yet. Upload it from your <a href="teacherdashboard.html">dashboard</a>.'
            : `${escapeHtml(name)} hasn't uploaded a class program yet.`);
        return;
    }

    const schoolYear = window.normaliseSchoolYear(program.schoolYear) || window.currentSchoolYear();
    const wlu = window.calculateWLUDetails(window.forSchoolYear(teacher, schoolYear));
    const duties = window.forSchoolYear(teacher, schoolYear).ancillary_duties;

    setText('programTitle', `Class Program • SY ${schoolYear}`);
    setText('programTeacher', teacher.teacher_code ? `${name} (${teacher.teacher_code})` : name);
    setText('programSchool', teacher.school || 'Not set');

    const section = program.section || '';
    const gradeTag = document.getElementById('programGradeTag');
    gradeTag.hidden = !section;
    setText('programGradeText', section.match(/Grade\s+\d+/i)?.[0] || section);

    setText('statSection', section || 'Not set');
    const room = program.room || '';
    setText('statRoom', room ? (/^r(oo)?m/i.test(room) ? room : `Room ${room}`) : 'Room not set');

    const male = Number(program.male) || 0;
    const female = Number(program.female) || 0;
    setText('statLearners', male + female ? `${male + female} learners` : 'Not recorded');
    setText('statLearnersSplit', male + female ? `Boys ${male} • Girls ${female}` : 'Add them when you next upload');

    setText('statTeachingHours', `${wlu.teachingHours.toFixed(1)} hrs/week`);
    const teachingNote = document.getElementById('statTeachingNote');
    const over = wlu.teachingHours - TEACHING_LIMIT_HOURS;
    teachingNote.textContent = over > 0 ? `${over.toFixed(1)} hrs over the 30-hour limit` : 'Within the 30-hour limit';
    teachingNote.className = over > 0 ? 'stat-note stat-note--bad' : 'stat-note stat-note--good';

    setText('statAncillaryHours', `${(wlu.ancillaryHours + wlu.assignmentHours).toFixed(1)} hrs/week`);
    const noDutiesNote = program.ancillaryAnswer?.hasDuties === false ? 'None (confirmed by the teacher)' : 'None recorded';
    setText('statAncillaryNote', duties.map(window.dutyTitle).filter(Boolean).join(', ') || noDutiesNote);

    setText('programSchoolYear', schoolYear);
    renderTimetable(program);

    setText('signatureTeacher', name);
    setText('signaturePrincipal', await principalNameFor(teacher, program));

    document.title = `Class Program: ${name} • Kandili Workspace`;
    document.getElementById('programMessage').hidden = true;
    document.getElementById('programContent').hidden = false;
    if (printBtn) printBtn.disabled = false;
}

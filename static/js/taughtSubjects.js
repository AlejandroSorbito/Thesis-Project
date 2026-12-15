// "Subjects I teach" on the teacher's profile page. The class program lists
// every subject the class takes; the teacher ticks the ones they teach
// themselves, and only those count as teaching load. The choice is saved as
// class_program.taughtSubjects and as this school year's teaching_loads rows,
// so it locks with the class program (supabase/school_terms.sql).

document.addEventListener('DOMContentLoaded', async () => {
    const card = document.getElementById('taughtSubjectsCard');
    if (!card || !window.supabaseClient) return;
    const byId = (id) => document.getElementById(id);
    const list = byId('taughtSubjectsList');
    const totalEl = byId('taughtSubjectsTotal');
    const statusEl = byId('taughtSubjectsStatus');
    const saveBtn = byId('saveTaughtSubjectsBtn');
    const db = window.supabaseClient;

    const { data: { session } } = await db.auth.getSession();
    if (!session?.user) return;
    const userId = session.user.id;

    const { data: profile, error } = await db.from('profiles').select('role, class_program').eq('id', userId).single();
    if (error || profile?.role !== 'teacher') return;
    card.hidden = false;

    let program = profile.class_program || null;
    const subjects = window.deriveTeachingLoads(program?.scheduleMatrix, '');
    if (!subjects.length) {
        list.innerHTML = '<li class="taught-empty">Upload your class program on the dashboard first. Its subjects will be listed here.</li>';
        saveBtn.hidden = true;
        return;
    }

    const { data: termStatus } = await db.rpc('my_class_program_status').then((r) => r, () => ({ data: null }));
    const schoolYear = window.normaliseSchoolYear(program.schoolYear) || termStatus?.school_year || window.currentSchoolYear();
    byId('taughtSubjectsPeriod').textContent = termStatus?.term
        ? `Trimester ${termStatus.term} · SY ${termStatus.school_year}`
        : `SY ${schoolYear}`;
    const locked = Boolean(termStatus?.locked);

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const hours = (minutes) => `${(minutes / 60).toFixed(1)} hrs/week`;

    let saved = window.taughtSubjectFilter(program);
    list.innerHTML = subjects.map((load, index) => `
        <li>
            <label>
                <input type="checkbox" data-index="${index}"${saved(load.subject_category) ? ' checked' : ''}${locked ? ' disabled' : ''}>
                <span>${escapeHtml(load.subject_category)}</span>
            </label>
            <span class="taught-hours">${hours(load.minutes_per_week)}</span>
        </li>`).join('');
    const boxes = [...list.querySelectorAll('input[type="checkbox"]')];
    const ticked = () => subjects.filter((_, index) => boxes[index].checked);

    function showStatus(message, kind = '') {
        statusEl.textContent = message;
        statusEl.className = `taught-status${kind ? ` is-${kind}` : ''}`;
    }

    function refresh() {
        const chosen = ticked();
        const minutes = chosen.reduce((sum, load) => sum + load.minutes_per_week, 0);
        totalEl.textContent = `${chosen.length} of ${subjects.length} subjects · ${hours(minutes)} of teaching`;
        boxes.forEach((box) => box.closest('li').classList.toggle('is-not-taught', !box.checked));
        const changed = subjects.some((load, index) => boxes[index].checked !== saved(load.subject_category));
        saveBtn.disabled = locked || !changed || !chosen.length;
        if (!locked) {
            showStatus(!chosen.length ? 'Tick at least one subject you teach.' : changed ? 'You have unsaved changes.' : '',
                !chosen.length ? 'problem' : '');
        }
    }

    if (locked) {
        saveBtn.hidden = true;
        showStatus('Your class program for this trimester is locked, so these can\'t be changed now. To change them, ask your principal to reopen it from your dashboard.', 'locked');
    }
    list.addEventListener('change', refresh);
    refresh();

    saveBtn.addEventListener('click', async () => {
        const chosen = ticked();
        if (!chosen.length) return;
        const taughtSubjects = chosen.length === subjects.length ? null : chosen.map((load) => load.subject_category);
        const teachingMinutes = chosen.reduce((sum, load) => sum + load.minutes_per_week, 0);
        const round = (value) => Math.round(value * 10) / 10;
        const coreHours = round(teachingMinutes / 60);
        const updatedProgram = {
            ...program,
            taughtSubjects,
            coreHours,
            totalLogged: round(coreHours + (Number(program.ancillaryHours) || 0))
        };

        saveBtn.disabled = true;
        showStatus('Saving...');
        let programChanged = false;
        try {
            // Backup first, so the change can be undone from Previous uploads.
            const previous = await window.saveClassProgramSnapshot(userId, schoolYear, 'replaced');
            const previousLoads = previous?.teachingLoads || [];
            const gradeLevel = previousLoads.find((load) => load.grade_level)?.grade_level
                || String(program.section || '').match(/Grade\s+\d+/i)?.[0] || program.section || '';

            const { error: profileError } = await db.from('profiles').update({ class_program: updatedProgram }).eq('id', userId);
            if (profileError) throw profileError;
            programChanged = true;

            const scope = { teacher_id: userId, school_year: schoolYear };
            const loads = window.deriveTeachingLoads(program.scheduleMatrix, gradeLevel, taughtSubjects)
                .map((load) => ({ ...load, ...scope }));
            const { error: deleteError } = await db.from('teaching_loads').delete().match(scope);
            if (deleteError) throw deleteError;
            const { error: insertError } = await db.from('teaching_loads').insert(loads);
            if (insertError) {
                const restore = previousLoads.map(({ id, created_at, updated_at, ...rest }) => ({ ...rest, ...scope }));
                if (restore.length) await db.from('teaching_loads').insert(restore);
                throw insertError;
            }

            program = updatedProgram;
            saved = window.taughtSubjectFilter(program);
            localStorage.setItem(`kandili_extracted_class_program_${userId}`, JSON.stringify(program));
            await window.logActivity?.('class_program.subjects', `SY ${schoolYear} · ${chosen.length} of ${subjects.length} subjects`);
            refresh();
            showStatus(`Saved. Your workload now counts ${hours(teachingMinutes)} of teaching.`, 'saved');
        } catch (err) {
            console.error('Could not save the subjects you teach:', err);
            if (programChanged) {
                await db.from('profiles').update({ class_program: program }).eq('id', userId);
            }
            refresh();
            showStatus(`Could not save: ${err.message || err}`, 'problem');
        }
    });
});

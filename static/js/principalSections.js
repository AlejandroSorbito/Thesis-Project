// Class Sections card on the principal dashboard: the principal adds and
// removes the sections of their own school (static/js/classSections.js).

document.addEventListener('DOMContentLoaded', async () => {
    const card = document.getElementById('section-class-sections');
    if (!card || !window.ClassSections || !window.supabaseClient) return;

    const normalise = (value) => String(value || '').trim().toLowerCase();
    const note = document.getElementById('principalSectionsNote');
    let school = null;

    const manager = window.ClassSections.mount({
        form: document.getElementById('createSectionForm'),
        gradeSelect: document.getElementById('secGrade'),
        nameInput: document.getElementById('secName'),
        yearInput: document.getElementById('secSchoolYear'),
        tableBody: document.getElementById('sectionsTableBody'),
        getSchool: () => school,
        noSchoolText: 'Sections can be added once your school is in the school list.',
        onChange: (sections, error) => {
            const count = document.getElementById('principalSectionsCount');
            if (count) count.textContent = error ? '' : `${sections.length} section${sections.length === 1 ? '' : 's'}`;
        }
    });

    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session) return;
    const [{ data: profile }, registry] = await Promise.all([
        window.supabaseClient.from('profiles').select('school, assigned_institution').eq('id', session.user.id).single(),
        window.fetchSchools()
    ]);
    const mySchool = profile?.school || profile?.assigned_institution || '';
    const match = (registry.schools || []).find((s) => normalise(s.school_name) === normalise(mySchool));

    if (match) {
        school = { schoolId: match.school_id, label: match.school_name };
        if (note) note.textContent = `${match.school_name} · School ID ${match.school_id}`;
    } else if (note) {
        note.textContent = mySchool
            ? `Your school (${mySchool}) is not in the school list yet, so sections cannot be added. Ask the administrator to add it.`
            : 'Your profile has no school set. Ask the administrator to assign one.';
        note.classList.add('is-warning');
    }
    manager.reload();
});

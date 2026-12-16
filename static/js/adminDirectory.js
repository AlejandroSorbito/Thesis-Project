// Admin faculty directory: every teacher and principal, with this school year's
// workload, search and filters, and an editor for their profile details.
// Admins may read and update any profile (supabase/security_fixes.sql).

const DIRECTORY_COLUMNS = `
    id, role, first_name, last_name, teacher_code, school, assigned_institution,
    department, grade_level, advisory_class, deped_employee_id, plantilla_item_no,
    prc_license_no, employment_status, years_in_service, year_started, educational_attainment,
    class_program, teaching_loads ( * ), ancillary_duties ( * )`;

// Form field id -> profiles column, for the fields saved as text.
const EDIT_TEXT_FIELDS = {
    editFirstName: 'first_name',
    editLastName: 'last_name',
    editEmployeeId: 'deped_employee_id',
    editPlantillaItem: 'plantilla_item_no',
    editPrcLicense: 'prc_license_no',
    editEmploymentStatus: 'employment_status',
    editAssignedInstitution: 'assigned_institution',
    editGradeLevel: 'grade_level',
    editDepartment: 'department',
    editAdvisoryClass: 'advisory_class',
    editHighestEducation: 'educational_attainment'
};

const STATUS_BADGES = {
    OVERLOAD: 'badge-red',
    MAXIMIZED: 'badge-orange',
    HIGH: 'badge-orange',
    OPTIMAL: 'badge-green',
    UNDERLOAD: 'badge-sky',
    'NO RECORD': 'badge-muted'
};

let directoryPeople = [];
let registeredSchools = [];
let editingId = null;

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function byId(id) {
    return document.getElementById(id);
}

function schoolOf(person) {
    return (person.school || person.assigned_institution || '').trim();
}

function displayName(person) {
    const name = [person.last_name, person.first_name].filter(Boolean).join(', ');
    return name || 'Unnamed';
}

function roleLabel(role) {
    return role === 'principal' ? 'Principal' : 'Teacher';
}

// Adds this school year's workload to a profile row.
function describePerson(profile) {
    const person = { ...profile };
    if (profile.role === 'teacher') {
        const wlu = window.calculateWLUDetails(window.forSchoolYear(profile, window.currentSchoolYear()));
        person.weeklyHours = wlu.totalHours;
        person.status = wlu.status;
    } else {
        person.weeklyHours = null;
        person.status = null;
    }
    person.searchText = [
        displayName(profile), profile.first_name, profile.teacher_code, schoolOf(profile),
        profile.department, profile.grade_level, profile.advisory_class, roleLabel(profile.role)
    ].filter(Boolean).join(' ').toLowerCase();
    return person;
}

function setTableMessage(text, isError = false) {
    byId('directoryTableBody').innerHTML =
        `<tr><td colspan="7" class="directory-message${isError ? ' is-error' : ''}">${escapeHtml(text)}</td></tr>`;
}

async function loadDirectory() {
    setTableMessage('Loading faculty...');
    byId('directoryCount').textContent = '';

    const readPeople = (columns) => window.supabaseClient
        .from('profiles')
        .select(columns)
        .in('role', ['teacher', 'principal'])
        .order('last_name', { ascending: true });
    const [firstRead, schoolResult] = await Promise.all([
        readPeople(`account_status, ${DIRECTORY_COLUMNS}`),
        window.fetchSchools()
    ]);
    // account_status comes from supabase/principal_approval.sql
    const { data, error } = firstRead.error?.code === '42703' ? await readPeople(DIRECTORY_COLUMNS) : firstRead;
    if (error) {
        console.error('Could not load the faculty directory:', error);
        setTableMessage(`Could not load the faculty directory: ${error.message}`, true);
        return;
    }

    registeredSchools = schoolResult.schools || [];
    directoryPeople = (data || []).map(describePerson);
    fillFilterOptions();
    renderDirectory();
}

function fillSelect(select, firstLabel, values) {
    const previous = select.value;
    select.replaceChildren(new Option(firstLabel, ''));
    values.forEach((value) => select.add(new Option(value, value)));
    select.value = values.includes(previous) ? previous : '';
}

function fillFilterOptions() {
    const distinct = (pick) => [...new Set(directoryPeople.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    fillSelect(byId('schoolFilter'), 'All Schools', distinct(schoolOf));
    fillSelect(byId('departmentFilter'), 'All Departments', distinct((person) => (person.department || '').trim()));
}

function renderDirectory() {
    const query = byId('directorySearchInput').value.trim().toLowerCase();
    const school = byId('schoolFilter').value;
    const department = byId('departmentFilter').value;
    const status = byId('statusFilter').value;

    const shown = directoryPeople.filter((person) =>
        (!query || person.searchText.includes(query)) &&
        (!school || schoolOf(person) === school) &&
        (!department || (person.department || '').trim() === department) &&
        (!status || person.status === status)
    );

    byId('directoryCount').textContent = directoryPeople.length
        ? `Showing ${shown.length} of ${directoryPeople.length} faculty members. Workload is for SY ${window.currentSchoolYear()}.`
        : '';

    if (!directoryPeople.length) {
        setTableMessage('No teachers or principals have registered yet.');
        return;
    }
    if (!shown.length) {
        setTableMessage('No faculty members match your search and filters.');
        return;
    }

    byId('directoryTableBody').innerHTML = shown.map((person) => {
        const assignment = [roleLabel(person.role), person.grade_level, person.advisory_class && `Adviser, ${person.advisory_class}`]
            .filter(Boolean).join(' · ');
        const load = person.weeklyHours == null ? '—' : `${person.weeklyHours.toFixed(1)} hrs`;
        const badge = window.isUnapprovedPrincipal(person)
            ? `<span class="table-badge badge-orange">${person.account_status === 'pending' ? 'Waiting for approval' : 'No access'}</span>`
            : person.status
            ? `<span class="table-badge ${STATUS_BADGES[person.status] || 'badge-sky'}">${escapeHtml(person.status)}</span>`
            : '<span class="sub-text">Not tracked</span>';
        return `
            <tr data-id="${escapeHtml(person.id)}">
                <td class="cell-id">${escapeHtml(person.teacher_code || '—')}</td>
                <td class="cell-name">
                    <strong>${escapeHtml(displayName(person))}</strong>
                    <span class="sub-text">${escapeHtml(schoolOf(person) || 'No school set')}</span>
                </td>
                <td>${escapeHtml(person.department || 'Not set')}</td>
                <td>${escapeHtml(assignment)}</td>
                <td><strong class="text-blue-dark">${load}</strong></td>
                <td>${badge}</td>
                <td>
                    <button class="btn-edit-profile" type="button" data-id="${escapeHtml(person.id)}">
                        <i class="fas fa-user-edit"></i> Edit Profile
                    </button>
                </td>
            </tr>`;
    }).join('');
}

// School choices: the registry, plus the person's current school if it isn't
// in the registry, so opening and saving never changes it by accident.
function fillSchoolChoices(current) {
    const select = byId('editSchool');
    const names = registeredSchools.map((school) => school.school_name);
    select.replaceChildren(new Option('Select a school...', ''));
    if (current && !names.includes(current)) {
        select.add(new Option(`${current} (not in the school list)`, current));
    }
    registeredSchools.forEach((school) => select.add(new Option(`${school.school_name} (${school.short_code})`, school.school_name)));
    select.value = current || '';
}

// Teachers type their employment status and attainment freely, so a saved value
// may not be one of the list's choices. It is added as its own choice, so that
// opening and saving never clears it.
function setFieldValue(field, value) {
    if (field.tagName === 'SELECT') {
        field.querySelectorAll('[data-saved-value]').forEach((option) => option.remove());
        if (value && ![...field.options].some((option) => option.value === value)) {
            const option = new Option(value, value);
            option.dataset.savedValue = '';
            field.add(option);
        }
    }
    field.value = value;
}

function openEditor(id) {
    const person = directoryPeople.find((item) => item.id === id);
    if (!person) return false;
    editingId = id;

    Object.entries(EDIT_TEXT_FIELDS).forEach(([fieldId, column]) => {
        const field = byId(fieldId);
        if (field) setFieldValue(field, person[column] ?? '');
    });
    byId('editYearStarted').value = window.yearStartedInputValue(person);
    byId('editTeacherCode').value = person.teacher_code || 'Not assigned';
    byId('editRole').value = roleLabel(person.role);
    fillSchoolChoices(person.school || '');

    byId('editProfileModal').classList.add('active');
    byId('editFirstName').focus();
    return true;
}

function closeEditor() {
    editingId = null;
    byId('editProfileModal').classList.remove('active');
}

async function saveEditor() {
    const person = directoryPeople.find((item) => item.id === editingId);
    if (!person) return;

    const updates = {};
    Object.entries(EDIT_TEXT_FIELDS).forEach(([fieldId, column]) => {
        updates[column] = byId(fieldId).value.trim() || null;
    });
    updates.school = byId('editSchool').value || null;

    const yearStarted = window.readYearStarted(byId('editYearStarted'));
    if (yearStarted.error) {
        await window.showMessage(yearStarted.error);
        byId('editYearStarted').focus();
        return;
    }
    updates.year_started = yearStarted.year;
    updates.years_in_service = yearStarted.year === null ? null : window.yearsInServiceFrom(yearStarted.year);

    if (!updates.first_name || !updates.last_name) {
        await window.showMessage('First and last name are required.');
        return;
    }
    if (!updates.school) {
        await window.showMessage('Select the school this person belongs to.');
        return;
    }
    const currentSchool = person.school || '';
    if (updates.school !== currentSchool && !await window.askConfirm(
        `Move ${displayName(person)} from ${currentSchool || 'no school'} to ${updates.school}? ` +
        'They will then appear to that school\'s principal instead.'
    )) {
        return;
    }

    // Send only what was changed here, so newer details the teacher saved in the
    // meantime are kept.
    const shownYear = window.yearStartedInputValue(person);
    const yearChanged = String(yearStarted.year ?? '') !== String(shownYear ?? '');
    Object.keys(updates).forEach((column) => {
        const changed = ['year_started', 'years_in_service'].includes(column)
            ? yearChanged
            : (updates[column] || '') !== String(person[column] ?? '').trim();
        if (!changed) delete updates[column];
    });
    if (!Object.keys(updates).length) {
        closeEditor();
        await window.showMessage('Nothing was changed.');
        return;
    }

    const saveBtn = byId('saveProfileBtn');
    saveBtn.disabled = true;
    try {
        const { data, error } = await window.supabaseClient
            .from('profiles')
            .update(updates)
            .eq('id', person.id)
            .select(DIRECTORY_COLUMNS);
        if (error) throw error;
        if (!data?.length) {
            await window.showMessage('The profile was not saved: you may not have permission to edit it, or it no longer exists.');
            return;
        }

        const index = directoryPeople.findIndex((item) => item.id === person.id);
        directoryPeople[index] = describePerson({ account_status: person.account_status, ...data[0] });
        window.logActivity?.('account.edit', `${displayName(data[0])}${data[0].teacher_code ? ` (${data[0].teacher_code})` : ''}`);
        fillFilterOptions();
        renderDirectory();
        closeEditor();
        await window.showMessage(`${displayName(data[0])}'s profile was updated.`);
    } catch (err) {
        console.error('Could not save the profile:', err);
        await window.showMessage(`The profile was not saved: ${err.message || 'network error'}`);
    } finally {
        saveBtn.disabled = false;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    byId('directorySearchInput').addEventListener('input', renderDirectory);
    ['schoolFilter', 'departmentFilter', 'statusFilter'].forEach((id) => byId(id).addEventListener('change', renderDirectory));

    byId('directoryTableBody').addEventListener('click', (event) => {
        const button = event.target.closest('.btn-edit-profile');
        if (button) openEditor(button.dataset.id);
    });

    const modal = byId('editProfileModal');
    byId('closeEditProfileModal').addEventListener('click', closeEditor);
    byId('cancelEditProfileBtn').addEventListener('click', closeEditor);
    byId('saveProfileBtn').addEventListener('click', saveEditor);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeEditor();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && modal.classList.contains('active')) closeEditor();
    });
    byId('navRefreshBtn')?.addEventListener('click', loadDirectory);

    // ?search= fills the search box; ?id= opens that person's editor (the
    // admin dashboard links here this way).
    const params = new URLSearchParams(window.location.search);
    if (params.get('search')) byId('directorySearchInput').value = params.get('search');

    await loadDirectory();

    const openId = params.get('id');
    if (openId && openEditor(openId)) {
        const row = [...document.querySelectorAll('#directoryTableBody tr[data-id]')].find(r => r.dataset.id === openId);
        row?.classList.add('is-focused');
        row?.scrollIntoView({ block: 'center' });
    }
});

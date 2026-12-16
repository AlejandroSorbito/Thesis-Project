// School registry for the admin dashboard, stored in Supabase (supabase/schools.sql).

// Older versions kept the registry in this browser only.
const LEGACY_SCHOOL_STORAGE_KEY = 'kandili_master_schools';

let registrySchools = [];
let registryState = 'loading'; // 'loading' | 'ready' | 'error'
let registryError = '';

function getStoredSchools() {
    return registrySchools;
}

// Schools added on this browser before the registry moved to Supabase are
// uploaded once, then the browser copy is cleared.
async function migrateLegacySchools(remoteSchools) {
    const stored = localStorage.getItem(LEGACY_SCHOOL_STORAGE_KEY);
    if (stored === null) return false;
    let local;
    try {
        local = JSON.parse(stored);
    } catch (error) {
        local = null;
    }
    if (!Array.isArray(local)) {
        localStorage.removeItem(LEGACY_SCHOOL_STORAGE_KEY);
        return false;
    }
    const missing = local.filter(school =>
        school && /^\d{6}$/.test(school.school_id) && /^[A-Z0-9]{2,12}$/.test(school.short_code) &&
        school.school_name && school.district && school.division &&
        !remoteSchools.some(remote => remote.school_id === school.school_id || remote.short_code === school.short_code)
    ).map(({ school_id, school_name, short_code, district, division }) => ({ school_id, school_name, short_code, district, division }));

    if (missing.length) {
        const { error } = await window.supabaseClient.from('schools').insert(missing);
        if (error) {
            console.warn('Could not upload schools saved in this browser:', error.message);
            return false;
        }
    }
    localStorage.removeItem(LEGACY_SCHOOL_STORAGE_KEY);
    return missing.length > 0;
}

let registryRefresh = null;

// Overlapping calls share one refresh, so browser-saved schools upload once.
function refreshSchoolRegistry() {
    if (!registryRefresh) {
        registryRefresh = loadSchoolRegistry().finally(() => { registryRefresh = null; });
    }
    return registryRefresh;
}

async function loadSchoolRegistry() {
    let result = await window.fetchSchools();
    if (!result.error && await migrateLegacySchools(result.schools)) {
        result = await window.fetchSchools();
    }
    if (result.error) {
        registryState = 'error';
        registryError = result.error;
        registrySchools = [];
    } else {
        registryState = 'ready';
        registryError = '';
        registrySchools = result.schools;
    }
    renderAdminSchoolNodes();
    window.dispatchEvent(new CustomEvent('kandili:schools-updated'));
}

function renderRegistryMessage(text) {
    const schoolsTable = document.getElementById('adminSchoolsTableBody');
    if (!schoolsTable) return;
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.className = 'text-center';
    cell.textContent = text;
    row.appendChild(cell);
    schoolsTable.replaceChildren(row);
}

function syncSchoolProfiles(schools) {
    const registeredCodes = new Set(schools.map(school => school.short_code));

    Object.keys(schoolData).forEach(code => {
        if (!registeredCodes.has(code)) delete schoolData[code];
    });

    schools.forEach(school => {
        const location = `${school.district}, ${school.division}`;
        if (schoolData[school.short_code]) {
            Object.assign(schoolData[school.short_code], {
                code: school.short_code,
                schoolName: school.school_name,
                fullName: `${school.school_name} (${school.short_code})`,
                schoolId: school.school_id,
                district: school.district,
                division: school.division,
                location
            });
        } else {
            schoolData[school.short_code] = {
                code: school.short_code,
                schoolName: school.school_name,
                fullName: `${school.school_name} (${school.short_code})`,
                schoolId: school.school_id,
                district: school.district,
                division: school.division,
                location,
                principal: 'Not assigned',
                learners: '0',
                facultyCount: '0',
                primarySec: '0',
                intermediateSec: '0',
                sections: [],
                faculty: []
            };
        }
    });
}

function renderAdminSchoolNodes() {
    if (registryState === 'loading') {
        renderRegistryMessage('Loading schools...');
        return;
    }
    if (registryState === 'error') {
        renderRegistryMessage(`Could not load the school list: ${registryError}`);
        return;
    }

    const schoolFilter = document.getElementById('adminSchoolFilter');
    const schoolsTable = document.getElementById('adminSchoolsTableBody');
    const schools = getStoredSchools();
    syncSchoolProfiles(schools);

    if (schoolFilter) {
        const previousSelection = schoolFilter.value;
        schoolFilter.replaceChildren();

        const allOption = document.createElement('option');
        allOption.value = 'all';
        allOption.textContent = 'All District Schools (Consolidated)';
        schoolFilter.appendChild(allOption);

        schools.forEach(school => {
            const option = document.createElement('option');
            option.value = school.short_code;
            option.textContent = `${school.school_name} (${school.school_id})`;
            schoolFilter.appendChild(option);
        });

        if (schools.some(school => school.short_code === previousSelection)) {
            schoolFilter.value = previousSelection;
        } else if (schools.some(school => school.short_code === currentSelectedSchool)) {
            schoolFilter.value = currentSelectedSchool;
        } else {
            schoolFilter.value = schools.length ? schools[0].short_code : 'all';
        }
        schoolFilter.disabled = schools.length === 0;
    }

    if (!schoolsTable) return;
    schoolsTable.replaceChildren();

    if (schools.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 6;
        cell.className = 'text-center';
        cell.textContent = 'No school nodes registered. Click "+ Add New School Node" to begin.';
        row.appendChild(cell);
        schoolsTable.appendChild(row);
        renderEmptySchoolDashboard();
        return;
    }

    schools.forEach(school => {
        const row = document.createElement('tr');
        [
            school.school_name,
            school.school_id,
            school.short_code,
            school.district,
            school.division
        ].forEach(value => {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.appendChild(cell);
        });

        row.dataset.search = `${school.school_name} ${school.school_id} ${school.short_code} ${school.district} ${school.division}`.toLowerCase();
        const actionCell = document.createElement('td');
        actionCell.className = 'school-node-actions';
        const viewButton = document.createElement('button');
        viewButton.type = 'button';
        viewButton.className = 'school-node-view';
        viewButton.textContent = 'View';
        viewButton.setAttribute('aria-label', `View ${school.school_name}`);
        viewButton.addEventListener('click', () => {
            const filter = document.getElementById('adminSchoolFilter');
            if (filter) {
                filter.value = school.short_code;
                filter.dispatchEvent(new Event('change'));
            }
            document.getElementById('demographicsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        actionCell.appendChild(viewButton);
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'school-node-view';
        editButton.textContent = 'Edit';
        editButton.setAttribute('aria-label', `Edit ${school.school_name}`);
        editButton.addEventListener('click', () => openSchoolModal(school));
        actionCell.appendChild(editButton);
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'school-node-delete';
        removeButton.textContent = 'Remove';
        removeButton.setAttribute('aria-label', `Remove ${school.school_name}`);
        removeButton.addEventListener('click', () => deleteSchoolNode(school.school_id));
        actionCell.appendChild(removeButton);
        row.appendChild(actionCell);
        schoolsTable.appendChild(row);
    });

    if (!schoolData[currentSelectedSchool]) {
        currentSelectedSchool = schools[0].short_code;
    }
    if (typeof loadSchoolData === 'function') {
        loadSchoolData(currentSelectedSchool);
    }
}

function renderEmptySchoolDashboard() {
    const title = document.getElementById('currentSchoolTitle');
    const location = document.getElementById('currentSchoolLocation');
    const principal = document.getElementById('currentSchoolPrincipal');
    if (title) title.textContent = 'No school node selected';
    if (location) location.textContent = 'Add a school node to view its campus details.';
    if (principal) principal.textContent = '—';
    setPrincipalNote('');

    ['demoLearners', 'demoFaculty', 'demoPrimarySec', 'demoIntermediateSec'].forEach(id => {
        const metric = document.getElementById(id);
        if (metric) metric.textContent = '0';
    });

    const sectionsTable = document.getElementById('sectionsTableBody');
    const facultyTable = document.getElementById('schoolFacultyTableBody');
    if (sectionsTable) sectionsTable.replaceChildren();
    if (facultyTable) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 5;
        cell.className = 'text-center';
        cell.textContent = 'No faculty registered for this school node.';
        row.appendChild(cell);
        facultyTable.replaceChildren(row);
    }
}

let editingSchool = null; // the school in the modal, or null when adding one

function openSchoolModal(school = null) {
    const modal = document.getElementById('addSchoolModal');
    if (!modal) return;
    if (school || editingSchool) document.getElementById('addSchoolForm').reset();
    editingSchool = school;

    const idInput = document.getElementById('newSchoolId');
    idInput.readOnly = Boolean(school); // sections are linked to the School ID
    document.getElementById('addSchoolModalTitle').textContent = school ? 'Edit School' : 'Add New School Node';
    document.getElementById('addSchoolModalText').textContent = school
        ? 'The School ID cannot change. If you rename the school, its accounts and requests are updated too.'
        : 'Register a DepEd school for this district workspace.';
    document.getElementById('saveSchoolBtn').textContent = school ? 'Save changes' : 'Add school';
    if (school) {
        idInput.value = school.school_id;
        document.getElementById('newSchoolName').value = school.school_name;
        document.getElementById('newShortCode').value = school.short_code;
        document.getElementById('newDistrict').value = school.district;
        const division = document.getElementById('newDivision');
        if (![...division.options].some((option) => option.value === school.division)) {
            division.add(new Option(school.division, school.division));
        }
        division.value = school.division;
    }
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.getElementById(school ? 'newSchoolName' : 'newSchoolId').focus();
}

function closeSchoolModal() {
    const modal = document.getElementById('addSchoolModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.getElementById('openAddSchoolModalBtn')?.focus();
}

function setSchoolCodeUppercase(input) {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function saveNewSchool(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const saveButton = document.getElementById('saveSchoolBtn');
    const school = {
        school_id: document.getElementById('newSchoolId').value.trim(),
        school_name: document.getElementById('newSchoolName').value.trim(),
        short_code: document.getElementById('newShortCode').value.trim().toUpperCase(),
        district: document.getElementById('newDistrict').value.trim(),
        division: document.getElementById('newDivision').value
    };

    if (!/^\d{6}$/.test(school.school_id)) {
        await window.showMessage('Enter a valid 6-digit Official DepEd School ID.');
        return;
    }
    if (!school.school_name || !school.district || !school.division) {
        await window.showMessage('Complete all required school details before saving.');
        return;
    }
    if (!/^[A-Z0-9]{2,12}$/.test(school.short_code)) {
        await window.showMessage('Enter an uppercase school code using 2 to 12 letters or numbers.');
        return;
    }

    const editing = editingSchool;
    const duplicate = getStoredSchools().filter(existing => existing.school_id !== editing?.school_id).some(existing =>
        existing.school_id === school.school_id ||
        existing.short_code.toUpperCase() === school.short_code ||
        existing.school_name.toLowerCase() === school.school_name.toLowerCase()
    );
    if (duplicate) {
        await window.showMessage('That School ID, name or code is already registered.');
        return;
    }

    if (saveButton) saveButton.disabled = true;
    let error;
    let accountsMoved = 0;
    try {
        if (editing) {
            // supabase/schools_edit.sql: also updates the school name on its accounts.
            ({ data: accountsMoved, error } = await window.supabaseClient.rpc('admin_update_school', {
                p_school_id: editing.school_id,
                p_school_name: school.school_name,
                p_short_code: school.short_code,
                p_district: school.district,
                p_division: school.division
            }));
        } else {
            ({ error } = await window.supabaseClient.from('schools').insert([school]));
        }
    } catch (err) {
        error = err;
    } finally {
        if (saveButton) saveButton.disabled = false;
    }
    if (error) {
        console.error('Could not save school:', error);
        if (/admin_update_school/.test(error.message || '')) {
            await window.showMessage('Editing schools is not set up yet. Run supabase/schools_edit.sql in Supabase.');
            return;
        }
        await window.showMessage(error.message
            ? `The school was not saved: ${error.message}`
            : 'The school was not saved. Check your connection and try again.');
        return;
    }

    window.logActivity?.(editing ? 'school.edit' : 'school.create', `${school.school_name} (${school.short_code})`);
    if (editing && editing.short_code !== school.short_code) delete schoolData[editing.short_code];
    if (!editing || currentSelectedSchool === editing.short_code) currentSelectedSchool = school.short_code;
    const schoolFilter = document.getElementById('adminSchoolFilter');
    if (editing && schoolFilter && schoolFilter.value === editing.short_code && editing.short_code !== school.short_code) {
        schoolFilter.add(new Option(school.school_name, school.short_code));
        schoolFilter.value = school.short_code;
    }
    form.reset();
    closeSchoolModal();
    await refreshSchoolRegistry();
    await window.showMessage(!editing
        ? `${school.school_name} was added. It now appears in the school list for everyone.`
        : accountsMoved
            ? `${school.school_name} was saved. ${accountsMoved} account${accountsMoved === 1 ? ' now shows' : 's now show'} the new school name.`
            : `${school.school_name} was saved.`);
}

async function deleteSchoolNode(schoolId) {
    const school = getStoredSchools().find(item => item.school_id === String(schoolId));
    if (!school) return;
    // Deleting a school also deletes its sections (supabase/class_sections.sql).
    const { data: sections, error: sectionsError } = await window.supabaseClient
        .from('class_sections').select('id').eq('school_id', school.school_id);
    const sectionsNote = sectionsError ? 'Any sections recorded for it, from every school year, will be permanently deleted too.'
        : sections?.length ? `Its ${sections.length} section${sections.length === 1 ? '' : 's'}, from every school year, will be permanently deleted too.`
        : 'It has no sections recorded.';
    if (!await window.askConfirm(`Remove ${school.school_name} (${school.short_code}) from the school list? ${sectionsNote} Existing accounts at this school are not changed.`, { confirmLabel: 'Remove', danger: true })) return;

    const { error } = await window.supabaseClient.from('schools').delete().eq('school_id', school.school_id);
    if (error) {
        console.error('Could not remove school:', error);
        await window.showMessage(`The school was not removed: ${error.message}`);
        return;
    }

    window.logActivity?.('school.remove', `${school.school_name} (${school.short_code})`);
    delete schoolData[school.short_code];
    if (currentSelectedSchool === school.short_code) currentSelectedSchool = '';
    await refreshSchoolRegistry();
}

window.deleteSchoolNode = deleteSchoolNode;

document.addEventListener('DOMContentLoaded', () => {
    const modal = document.getElementById('addSchoolModal');
    const form = document.getElementById('addSchoolForm');
    const codeInput = document.getElementById('newShortCode');

    document.getElementById('openAddSchoolModalBtn')?.addEventListener('click', () => openSchoolModal());
    document.getElementById('cancelAddSchoolBtn')?.addEventListener('click', closeSchoolModal);
    document.getElementById('closeAddSchoolModalBtn')?.addEventListener('click', closeSchoolModal);
    modal?.addEventListener('click', event => {
        if (event.target === modal) closeSchoolModal();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && modal?.classList.contains('is-open')) closeSchoolModal();
    });
    codeInput?.addEventListener('input', () => setSchoolCodeUppercase(codeInput));
    form?.addEventListener('submit', saveNewSchool);

    refreshSchoolRegistry();
});

// Search box above the schools table: hides rows that do not match.
document.addEventListener('DOMContentLoaded', () => {
    const search = document.getElementById('adminSchoolSearch');
    if (!search) return;
    const apply = () => {
        const query = search.value.trim().toLowerCase();
        let shown = 0;
        document.querySelectorAll('#adminSchoolsTableBody tr[data-search]').forEach((row) => {
            const match = !query || row.dataset.search.includes(query);
            row.hidden = !match;
            if (match) shown += 1;
        });
        const count = document.getElementById('adminSchoolSearchCount');
        if (count) count.textContent = query ? `${shown} matching` : '';
    };
    search.addEventListener('input', apply);
    window.addEventListener('kandili:schools-updated', apply);
});

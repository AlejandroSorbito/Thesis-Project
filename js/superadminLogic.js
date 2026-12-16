// Admin dashboard: school switcher, demographics and faculty list.

// School Node Profiles (metadata; sections, principal and faculty are loaded live from Supabase)
const schoolData = {
    ROVCMS: {
        code: 'ROVCMS',
        schoolName: 'Raul O.V. Causing Memorial School',
        fullName: 'Raul O.V. Causing Memorial School (ROVCMS)',
        schoolId: '115204',
        district: 'District II',
        division: 'Division of Iloilo Province',
        location: 'District II, Division of Iloilo Province',
        principal: 'Not assigned',
        learners: '0',
        facultyCount: '0',
        sections: [],
        faculty: []
    },
    LJES: {
        code: 'LJES',
        schoolName: 'Lopez Jaena Elementary School',
        fullName: 'Lopez Jaena Elementary School (LJES)',
        schoolId: '115208',
        district: 'District I',
        division: 'Division of Iloilo Province',
        location: 'District I, Division of Iloilo Province',
        principal: 'Not assigned',
        learners: '0',
        facultyCount: '0',
        sections: [],
        faculty: []
    },
    SMES: {
        code: 'SMES',
        schoolName: 'San Miguel Elementary School',
        fullName: 'San Miguel Elementary School (SMES)',
        schoolId: '115215',
        district: 'District III',
        division: 'Division of Iloilo Province',
        location: 'District III, Division of Iloilo Province',
        principal: 'Not assigned',
        learners: '0',
        facultyCount: '0',
        sections: [],
        faculty: []
    }
};

let currentSelectedSchool = 'ROVCMS';
let currentLiveFaculty = [];
let facultyLoadFailed = false;
let schoolLoadId = 0; // counts school switches, so a slow answer for an earlier school is ignored

// Names, grades and school details are typed by people, so they are escaped.
const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function setPrincipalNote(text, missing = false) {
    const note = document.getElementById('currentSchoolPrincipalNote');
    if (!note) return;
    note.textContent = text;
    note.classList.toggle('is-missing', missing);
}

function matchesSchoolNode(profile, schoolObj) {
    const pSchool = (profile.school || profile.assigned_institution || '').trim().toLowerCase();
    if (!pSchool) return false;
    const cleanName = (schoolObj.schoolName || schoolObj.fullName.replace(/\s*\([^)]*\)\s*$/, '')).trim().toLowerCase();
    const fullName = (schoolObj.fullName || '').trim().toLowerCase();
    const code = (schoolObj.code || '').trim().toLowerCase();
    if (pSchool === cleanName || pSchool === fullName || pSchool === code) return true;
    // Handle Raul / Raoul spelling variation for Causing Memorial School
    if (code === 'rovcms' && pSchool.includes('causing memorial school')) return true;
    return false;
}

document.addEventListener('DOMContentLoaded', () => {
    // Lock active user role to admin
    sessionStorage.setItem('kandili_user_role', 'admin');

    // Setup Topbar & Actions
    initAdminHeader();

    // Initialize the school node filter and registry
    initSchoolFilter();
    renderManagedSchools();

    // Initialize Forms & Search
    initSectionManager();
    initFacultySearch();

    // Initial Render
    loadSchoolData(currentSelectedSchool);
});

// Setup date, refresh, and logout
function initAdminHeader() {
    const dateElem = document.getElementById('adminDateDisplay');
    if (dateElem) {
        const now = new Date();
        const options = { year: 'numeric', month: 'long', day: 'numeric' };
        dateElem.innerHTML = `<i class="far fa-calendar-alt"></i> ${now.toLocaleDateString('en-US', options)}`;
    }

    document.getElementById('navRefreshBtn')?.addEventListener('click', () => {
        window.location.reload();
    });
}

// School node filter and registry
function initSchoolFilter() {
    const schoolFilter = document.getElementById('adminSchoolFilter');
    schoolFilter?.addEventListener('change', () => {
        const schoolKey = schoolFilter.value;
        if (schoolKey === 'all') {
            viewingAllSchools = true;
            loadAllSchoolsConsolidated();
            return;
        }
        if (!schoolData[schoolKey]) return;
        viewingAllSchools = false;

        currentSelectedSchool = schoolKey;
        loadSchoolData(schoolKey);
    });
}

function renderManagedSchools() {
    if (typeof renderAdminSchoolNodes === 'function') {
        renderAdminSchoolNodes();
        return;
    }

    const schoolsTable = document.getElementById('adminSchoolsTableBody');
    if (!schoolsTable) return;

    schoolsTable.innerHTML = Object.values(schoolData).map(school => `
        <tr>
            <td><strong>${safe(school.code)}</strong> — ${safe(school.fullName)}</td>
            <td>${safe(school.schoolId)}</td>
            <td>${safe(school.location.split(',')[0])}</td>
            <td><span class="badge-status-active">Managed</span></td>
        </tr>
    `).join('');
}

// Load School Profile, Demographics, Sections & Live Supabase Faculty
async function loadSchoolData(schoolKey) {
    const data = schoolData[schoolKey];
    if (!data) return;
    const loadId = ++schoolLoadId;
    currentSelectedSchool = schoolKey;
    viewingAllSchools = false;

    const schoolFilter = document.getElementById('adminSchoolFilter');
    if (schoolFilter && schoolFilter.value !== 'all') schoolFilter.value = schoolKey;

    // Header Demographics
    const titleEl = document.getElementById('currentSchoolTitle');
    const locEl = document.getElementById('currentSchoolLocation');
    const princEl = document.getElementById('currentSchoolPrincipal');

    if (titleEl) titleEl.textContent = data.fullName;
    if (locEl) {
        const icon = document.createElement('i');
        icon.className = 'fas fa-location-dot';
        const schoolId = document.createElement('strong');
        schoolId.textContent = data.schoolId;
        locEl.replaceChildren(
            icon,
            document.createTextNode(` ${data.location} • School ID: `),
            schoolId
        );
    }

    const learnersEl = document.getElementById('demoLearners');
    const facultyEl = document.getElementById('demoFaculty');
    const priSecEl = document.getElementById('demoPrimarySec');
    const intSecEl = document.getElementById('demoIntermediateSec');

    // No learners table exists -> always display 0
    if (learnersEl) learnersEl.textContent = '0';
    if (facultyEl) facultyEl.textContent = '…';
    if (princEl) princEl.textContent = 'Loading...';
    setPrincipalNote('');

    // Section counts are filled in by the section manager once the sections load.
    if (priSecEl) priSecEl.textContent = '…';
    if (intSecEl) intSecEl.textContent = '…';

    // Update labels in forms and sections
    document.querySelectorAll('.activeSchoolCodeLabel').forEach(el => {
        el.textContent = data.code;
    });

    // Sections of this school (supabase/class_sections.sql)
    sectionManager?.reload();

    // Fetch live faculty count, roster, and assigned principal from Supabase
    let liveFaculty = [];
    let assignedPrincipal = '';
    let failed = false;
    if (window.supabaseClient) {
        try {
            const columns = 'id, first_name, last_name, role, school, assigned_institution, teacher_code, grade_level, department, advisory_class';
            const read = (list) => window.supabaseClient.from('profiles').select(list).in('role', ['teacher', 'principal']);
            let { data: profiles, error } = await read(`${columns}, account_status`);
            // account_status comes from supabase/principal_approval.sql
            if (error?.code === '42703') ({ data: profiles, error } = await read(columns));

            if (error) throw error;
            if (Array.isArray(profiles)) {
                const schoolTeachers = profiles.filter(p => (p.role || '').toLowerCase() === 'teacher'
                    && !window.isUnapprovedAccount(p) && matchesSchoolNode(p, data));
                const schoolPrincipal = profiles.find(p => (p.role || '').toLowerCase() === 'principal'
                    && !window.isUnapprovedAccount(p) && matchesSchoolNode(p, data));

                if (schoolPrincipal) {
                    assignedPrincipal = [schoolPrincipal.first_name, schoolPrincipal.last_name].filter(Boolean).join(' ').trim() || 'Unnamed account';
                }

                liveFaculty = schoolTeachers.map((t, idx) => {
                    const grade = t.advisory_class || t.grade_level || t.department || 'Unassigned';
                    const isPrimary = /Grade\s*[1-3]/i.test(grade);
                    return {
                        code: t.teacher_code || '—',
                        name: [t.first_name, t.last_name].filter(Boolean).join(' ').trim() || 'Faculty Member',
                        grade,
                        model: isPrimary ? 'Self-Contained' : 'Departmentalized'
                    };
                });
            }
        } catch (err) {
            console.error('Error loading live school node stats:', err);
            failed = true;
        }
    }
    if (loadId !== schoolLoadId) return;

    currentLiveFaculty = liveFaculty;
    facultyLoadFailed = failed;
    if (facultyEl) facultyEl.textContent = failed ? '—' : String(liveFaculty.length);
    if (princEl) princEl.textContent = failed ? 'Could not load' : assignedPrincipal || 'Not assigned';
    setPrincipalNote(failed ? '' : assignedPrincipal ? 'Approved principal account' : 'No approved principal yet', !failed && !assignedPrincipal);

    // Populate Faculty Roster Table
    renderFacultyTable(liveFaculty);
}

// Consolidated View for "All District Schools"
async function loadAllSchoolsConsolidated() {
    const loadId = ++schoolLoadId;
    const titleEl = document.getElementById('currentSchoolTitle');
    const locEl = document.getElementById('currentSchoolLocation');
    const princEl = document.getElementById('currentSchoolPrincipal');
    const learnersEl = document.getElementById('demoLearners');
    const facultyEl = document.getElementById('demoFaculty');
    const priSecEl = document.getElementById('demoPrimarySec');
    const intSecEl = document.getElementById('demoIntermediateSec');

    if (titleEl) titleEl.textContent = 'All District Schools (Consolidated)';
    if (locEl) locEl.innerHTML = `<i class="fas fa-location-dot"></i> DepEd Division Cluster &bull; ${Object.keys(schoolData).length} Registered School Nodes`;
    if (princEl) princEl.textContent = 'Division Wide';
    setPrincipalNote('');
    if (facultyEl) facultyEl.textContent = '…';
    if (learnersEl) learnersEl.textContent = '0';

    // Section counts across all schools for the school year in the section form.
    if (priSecEl) priSecEl.textContent = '…';
    if (intSecEl) intSecEl.textContent = '…';
    sectionManager?.reload();
    countAllSections().then(({ primary, intermediate }) => {
        if (loadId !== schoolLoadId) return;
        if (priSecEl) priSecEl.textContent = primary;
        if (intSecEl) intSecEl.textContent = intermediate;
    });

    document.querySelectorAll('.activeSchoolCodeLabel').forEach(el => {
        el.textContent = 'ALL';
    });

    let liveFaculty = [];
    let failed = false;
    if (window.supabaseClient) {
        try {
            const { data: teachers, error } = await window.supabaseClient
                .from('profiles')
                .select('id, first_name, last_name, role, school, teacher_code, grade_level, department, advisory_class')
                .eq('role', 'teacher')
                .eq('account_status', 'active');

            if (error) throw error;
            if (Array.isArray(teachers)) {
                liveFaculty = teachers.map((t, idx) => {
                    const grade = t.advisory_class || t.grade_level || t.department || 'Unassigned';
                    const isPrimary = /Grade\s*[1-3]/i.test(grade);
                    return {
                        code: t.teacher_code || '—',
                        name: [t.first_name, t.last_name].filter(Boolean).join(' ').trim() || 'Faculty Member',
                        grade,
                        model: isPrimary ? 'Self-Contained' : 'Departmentalized'
                    };
                });
            }
        } catch (err) {
            console.error('Error loading consolidated faculty:', err);
            failed = true;
        }
    }
    if (loadId !== schoolLoadId) return;

    currentLiveFaculty = liveFaculty;
    facultyLoadFailed = failed;
    if (facultyEl) facultyEl.textContent = failed ? '—' : String(liveFaculty.length);
    renderFacultyTable(liveFaculty);
}

function renderFacultyTable(facultyList) {
    const facTable = document.getElementById('schoolFacultyTableBody');
    if (!facTable) return;

    if (!facultyList || facultyList.length === 0) {
        const message = facultyLoadFailed ? 'Could not load the teachers. Check your connection and click Refresh.'
            : currentLiveFaculty.length ? 'No teachers match your search.'
            : 'No faculty registered for this school node.';
        facTable.innerHTML = `<tr><td colspan="5" style="text-align:center; color:${facultyLoadFailed ? '#b91c1c' : '#94a3b8'}; padding: 1.5rem;">${message}</td></tr>`;
        return;
    }

    facTable.innerHTML = facultyList.map(f => `
        <tr>
            <td><strong>${safe(f.code)}</strong></td>
            <td>${safe(f.name)}</td>
            <td>${safe(f.grade)}</td>
            <td>${f.model}</td>
            <td><span class="badge-status-active">Active</span></td>
        </tr>
    `).join('');
}

// Sections of the selected school (static/js/classSections.js). With "All
// District Schools" selected there is no single school, so the form waits.
let sectionManager = null;
let viewingAllSchools = false;

function initSectionManager() {
    if (!window.ClassSections) return;
    sectionManager = window.ClassSections.mount({
        form: document.getElementById('createSectionForm'),
        gradeSelect: document.getElementById('secGrade'),
        nameInput: document.getElementById('secName'),
        yearInput: document.getElementById('secSchoolYear'),
        modelInput: document.getElementById('secModel'),
        tableBody: document.getElementById('sectionsTableBody'),
        getSchool: () => {
            if (viewingAllSchools) return null;
            const school = schoolData[currentSelectedSchool];
            return school ? { schoolId: school.schoolId, label: school.schoolName || school.code } : null;
        },
        onChange: (sections, error) => {
            if (viewingAllSchools) return;
            const priSecEl = document.getElementById('demoPrimarySec');
            const intSecEl = document.getElementById('demoIntermediateSec');
            if (priSecEl) priSecEl.textContent = error ? '—' : String(sections.filter(s => s.grade_level <= 3).length);
            if (intSecEl) intSecEl.textContent = error ? '—' : String(sections.filter(s => s.grade_level >= 4).length);
        }
    });
}

async function countAllSections() {
    const year = window.normaliseSchoolYear(document.getElementById('secSchoolYear')?.value) || window.currentSchoolYear();
    const { data, error } = await window.supabaseClient
        .from('class_sections')
        .select('grade_level')
        .eq('school_year', year);
    if (error) return { primary: '—', intermediate: '—' };
    return {
        primary: String((data || []).filter(s => s.grade_level <= 3).length),
        intermediate: String((data || []).filter(s => s.grade_level >= 4).length)
    };
}

// Faculty Filter Search
function initFacultySearch() {
    const input = document.getElementById('facultySearchInput');
    input?.addEventListener('input', () => {
        const query = (input.value || '').toLowerCase().trim();
        const allFaculty = currentLiveFaculty || [];
        
        const filtered = allFaculty.filter(f => 
            f.name.toLowerCase().includes(query) || 
            f.code.toLowerCase().includes(query) ||
            f.grade.toLowerCase().includes(query)
        );

        renderFacultyTable(filtered);
    });
}

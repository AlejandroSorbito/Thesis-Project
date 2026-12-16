// The school list comes from Supabase. If it can't be loaded, the options
// already in register.html stay.
async function renderRegisteredSchoolOptions() {
    const schoolSelect = document.getElementById('school');
    if (!schoolSelect || typeof window.fetchSchools !== 'function') return;

    const { schools, error } = await window.fetchSchools();
    if (error || !schools.length) return;

    const previous = schoolSelect.value;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.textContent = 'Select School...';
    schoolSelect.replaceChildren(placeholder);

    // Grouped by district / municipality so a long list stays easy to scan.
    const groups = new Map();
    schools.forEach(school => {
        const division = String(school.division || '').replace(/^Division of /i, '');
        const label = [school.district, division].filter(Boolean).join(' · ') || 'Other schools';
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(school);
    });
    [...groups.keys()].sort((a, b) => a.localeCompare(b)).forEach(label => {
        const group = document.createElement('optgroup');
        group.label = label;
        groups.get(label).forEach(school => {
            const option = document.createElement('option');
            option.value = school.school_name;
            option.textContent = `${school.school_name} (School ID ${school.school_id})`;
            group.appendChild(option);
        });
        schoolSelect.appendChild(group);
    });
    schoolSelect.value = schools.some(school => school.school_name === previous) ? previous : '';
}

document.addEventListener('DOMContentLoaded', renderRegisteredSchoolOptions);

const registerForm = document.getElementById('registerForm');

// Principals give their Employee ID so an admin can check who they are.
document.getElementById('role')?.addEventListener('change', (event) => {
    const isPrincipal = event.target.value === 'Principal';
    document.getElementById('employeeIdGroup').hidden = !isPrincipal;
    document.getElementById('employeeId').required = isPrincipal;
});

registerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const firstName = document.getElementById('firstName').value;
    const middleName = document.getElementById('middleName')?.value || '';
    const lastName = document.getElementById('lastName').value;
    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    const confirmPassword = document.getElementById('confirmPassword').value;
    const role = document.getElementById('role').value;
    const school = document.getElementById('school')?.value || '';

    if (password !== confirmPassword) {
        await window.showMessage('Passwords do not match. Please verify before submitting.');
        return;
    }

    // Keep registration values aligned with the role values used by existing auth routing.
    const formRoleToEnum = {
        'Teacher': 'teacher',
        'Principal': 'principal'
    };
    const normalizedRole = formRoleToEnum[role];

    if (role === 'Super Admin') {
        await window.showMessage('Super Admin accounts are invitation-only. Please contact an administrator.');
        return;
    }

    if (!normalizedRole) {
        console.error(`No enum mapping for role "${role}" — check register.html dropdown values.`);
        await window.showMessage('Something went wrong with the selected role. Please contact an administrator.');
        return;
    }

    // Pass all profile data as secure registration metadata to the Auth signup
    const { data, error } = await window.supabaseClient.auth.signUp({
        email: email,
        password: password,
        options: {
            data: {
                first_name: firstName,
                middle_name: middleName,
                last_name: lastName,
                role: normalizedRole,
                deped_employee_id: normalizedRole === 'principal' ? document.getElementById('employeeId').value.trim() : '',
                plantilla_item_no: '',
                prc_license_no: '',
                employment_status: '',
                years_in_service: null,
                division: '',
                assigned_institution: school,
                department: '',
                advisory_class: '',
                educational_attainment: '',
                contact_number: '',
                grade_level: '',
                school: school
            }
        }
    });

    if (error) {
        console.error("Registration failed:", error.message);
        await window.showMessage("Registration Error: " + error.message);
        return;
    }

    if (data.user?.id && normalizedRole !== 'admin') {
        localStorage.setItem('kandili_profile_completion_pending', data.user.id);
    } else if (!data.user?.id) {
        console.error('Registration succeeded without a user ID; the profile completion prompt cannot be scheduled.');
    }
    await window.showMessage(normalizedRole === 'principal'
        ? "Account created. An administrator needs to confirm that you are the principal of this school before you can see its records. Log in any time to check the status."
        : "Account created. The principal of your school needs to approve it before you can use Kandili. Let them know you signed up. Log in any time to check the status.");

    window.location.href = "login.html";
});
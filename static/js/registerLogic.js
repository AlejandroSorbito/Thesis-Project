// static/registerLogic.js

function renderRegisteredSchoolOptions() {
    const schoolSelect = document.getElementById('school');
    const stored = localStorage.getItem('kandili_master_schools');
    if (!schoolSelect || stored === null) return;

    let schools;
    try {
        schools = JSON.parse(stored);
    } catch (error) {
        console.error('Unable to read the registered school list:', error);
        return;
    }

    if (!Array.isArray(schools)) {
        console.error('The registered school list must be a JSON array.');
        return;
    }

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.selected = true;
    placeholder.textContent = 'Select School...';
    schoolSelect.replaceChildren(placeholder);

    schools.forEach(school => {
        if (typeof school.school_name !== 'string' || !school.school_name.trim()) return;
        const option = document.createElement('option');
        option.value = school.school_name;
        option.textContent = school.short_code
            ? `${school.school_name} (${school.short_code})`
            : school.school_name;
        schoolSelect.appendChild(option);
    });
}

document.addEventListener('DOMContentLoaded', () => {
    renderRegisteredSchoolOptions();
    window.addEventListener('storage', event => {
        if (event.key === 'kandili_master_schools') renderRegisteredSchoolOptions();
    });
    window.addEventListener('kandili:schools-updated', renderRegisteredSchoolOptions);
});

const registerForm = document.getElementById('registerForm');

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
        alert('Passwords do not match. Please verify before submitting.');
        return;
    }

    // Keep registration values aligned with the role values used by existing auth routing.
    const formRoleToEnum = {
        'Teacher': 'teacher',
        'Principal': 'principal'
    };
    const normalizedRole = formRoleToEnum[role];

    if (role === 'Super Admin') {
        alert('Super Admin accounts are invitation-only. Please contact an administrator.');
        return;
    }

    if (!normalizedRole) {
        console.error(`No enum mapping for role "${role}" — check register.html dropdown values.`);
        alert('Something went wrong with the selected role. Please contact an administrator.');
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
                deped_employee_id: '',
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
        alert("Registration Error: " + error.message);
        return;
    }

    console.log("Registration successful! Backend trigger handling profile creation.", data);
    if (data.user?.id && normalizedRole !== 'admin') {
        localStorage.setItem('kandili_profile_completion_pending', data.user.id);
    } else if (!data.user?.id) {
        console.error('Registration succeeded without a user ID; the profile completion prompt cannot be scheduled.');
    }
    alert("Success! Account successfully created. You may now log in.");

    window.location.href = "login.html";
});
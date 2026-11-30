/**
 * Principal Profile Controller
 * Kandili Workspace - Profile Management Engine
 */

document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    initLogoutHandler();
    initPhotoPicker();
    initEditProfileModal();
});

/* ==========================================================================
   1. Navigation & Role-Aware Routing
   ========================================================================== */
function initNavigation() {
    // Refresh button
    document.getElementById('refreshBtn')?.addEventListener('click', () => {
        window.location.reload();
    });

    // Back button
    document.getElementById('navBackBtn')?.addEventListener('click', () => {
        if (document.referrer && document.referrer.toLowerCase().includes('principaldashboard')) {
            window.location.href = 'principaldashboard.html';
        } else if (window.history.length > 1) {
            window.history.back();
        } else {
            window.location.href = 'principaldashboard.html';
        }
    });

    // Activity Log Review Button
    document.getElementById('btnReviewActivityLog')?.addEventListener('click', () => {
        window.location.href = '../general/history.html?origin=principal';
    });
}

/* ==========================================================================
   2. Authentication & Logout Handler
   ========================================================================== */
function initLogoutHandler() {
    document.getElementById('sidebarLogoutBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof kandiliLogout === 'function') {
            kandiliLogout();
        } else if (confirm("Are you sure you want to log out?")) {
            window.location.href = "../login.html";
        }
    });
}

/* ==========================================================================
   3. Photo Upload Operations
   ========================================================================== */
function initPhotoPicker() {
    const photoInput = document.getElementById('avatarFileInput');
    const openPhotoBtn = document.getElementById('updatePhotoBtn');
    const badgePhotoBtn = document.getElementById('avatarBadgeBtn');
    const imageDisplay = document.getElementById('profileImageDisplay');

    const triggerPhotoPicker = () => photoInput?.click();
    openPhotoBtn?.addEventListener('click', triggerPhotoPicker);
    badgePhotoBtn?.addEventListener('click', triggerPhotoPicker);

    photoInput?.addEventListener('change', function () {
        if (this.files && this.files[0]) {
            const reader = new FileReader();
            reader.onload = (e) => {
                if (imageDisplay) {
                    imageDisplay.src = e.target.result;
                }
            };
            reader.readAsDataURL(this.files[0]);
        }
    });
}

/* ==========================================================================
   4. Edit Profile Modal Operations
   ========================================================================== */
async function initEditProfileModal() {
    const editModal = document.getElementById('editProfileModal');
    const openEditBtn = document.getElementById('editProfileBtn');
    const closeEditBtn = document.getElementById('closeEditModalBtn');
    const cancelEditBtn = document.getElementById('cancelEditBtn');
    const editForm = document.getElementById('editProfileForm');
    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();

    if (sessionError) {
        console.error('Unable to verify the principal profile session:', sessionError);
        return;
    }
    if (!session) return;

    let profile = null;

    const loadProfile = async () => {
        const { data, error } = await window.supabaseClient
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .single();

        if (error || !data) {
            console.error('Unable to load the principal profile:', error || 'No profile row found.');
            return false;
        }

        profile = data;
        const setText = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.textContent = value || 'Not set';
        };
        const fullName = [profile.first_name, profile.middle_name || session.user.user_metadata?.middle_name, profile.last_name].filter(Boolean).join(' ');
        setText('displayFullName', fullName || 'New Principal');
        setText('displayRoleTitle', profile.role ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1) : 'Principal');
        setText('displayEmployeeId', profile.deped_employee_id);
        setText('displayPlantilla', profile.plantilla_item_no);
        setText('displayPrcLicense', profile.prc_license_no);
        setText('displayEmploymentStatus', profile.employment_status);
        setText('displayYearsService', profile.years_in_service === null || profile.years_in_service === undefined ? 'Not set' : `${profile.years_in_service} Years`);
        setText('displayInstitution', profile.assigned_institution || profile.school);
        setText('displayDivision', profile.division);
        setText('displayDepartment', profile.department);
        setText('displayAdvisory', profile.advisory_class);
        setText('displayGradeLevel', profile.grade_level);
        setText('displayDegree', profile.educational_attainment);
        setText('displayEmail', session.user.email);
        setText('displayContact', profile.contact_number);

        const verificationStatus = String(profile.verification_status || profile.account_status || profile.status || '').toLowerCase();
        const verificationFlag = String(profile.is_verified || profile.is_approved || profile.verified || '').toLowerCase();
        const isVerified = ['true', '1', 'yes'].includes(verificationFlag) || ['verified', 'approved'].includes(verificationStatus);
        const verificationBadge = document.getElementById('verificationBadge');
        verificationBadge.textContent = isVerified ? 'Verified' : 'Pending Admin Verification';
        verificationBadge.className = `status-badge ${isVerified ? 'status-verified' : 'status-pending-verification'}`;

        const requiredHrFields = [
            profile.deped_employee_id,
            profile.plantilla_item_no,
            profile.prc_license_no,
            profile.employment_status,
            profile.years_in_service,
            profile.educational_attainment,
            profile.contact_number
        ];
        document.getElementById('profileCompletionReminder').hidden = requiredHrFields.every(value => value !== null && value !== undefined && String(value).trim() !== '');
        return true;
    };

    const toggleModal = (show) => {
        if (!editModal) return;
        if (show) {
            if (!profile) return;
            document.getElementById('editFirstName').value = profile.first_name || '';
            document.getElementById('editMiddleName').value = profile.middle_name || session.user.user_metadata?.middle_name || '';
            document.getElementById('editLastName').value = profile.last_name || '';
            document.getElementById('editDepedEmployeeId').value = profile.deped_employee_id || '';
            document.getElementById('editPlantillaItemNo').value = profile.plantilla_item_no || '';
            document.getElementById('editPrcLicenseNo').value = profile.prc_license_no || '';
            document.getElementById('editEmploymentStatus').value = profile.employment_status || '';
            document.getElementById('editYearsInService').value = profile.years_in_service ?? '';
            document.getElementById('editInstitution').value = profile.assigned_institution || profile.school || '';
            document.getElementById('editDivision').value = profile.division || '';
            document.getElementById('editDepartment').value = profile.department || '';
            document.getElementById('editAdvisory').value = profile.advisory_class || '';
            document.getElementById('editGradeLevel').value = profile.grade_level || '';
            document.getElementById('editDegree').value = profile.educational_attainment || '';
            document.getElementById('editContact').value = profile.contact_number || '';
            
            editModal.classList.add('active');
            document.body.style.overflow = 'hidden';
        } else {
            editModal.classList.remove('active');
            document.body.style.overflow = '';
        }
    };

    openEditBtn?.addEventListener('click', () => toggleModal(true));
    document.getElementById('completeProfileFromBanner')?.addEventListener('click', () => toggleModal(true));
    closeEditBtn?.addEventListener('click', () => toggleModal(false));
    cancelEditBtn?.addEventListener('click', () => toggleModal(false));

    editModal?.addEventListener('click', (e) => {
        if (e.target === editModal) toggleModal(false);
    });

    editForm?.addEventListener('submit', async (e) => {
        e.preventDefault();

        const institution = document.getElementById('editInstitution').value;
        const years = document.getElementById('editYearsInService').value;
        const updatedData = {
            first_name: document.getElementById('editFirstName').value,
            last_name: document.getElementById('editLastName').value,
            deped_employee_id: document.getElementById('editDepedEmployeeId').value,
            plantilla_item_no: document.getElementById('editPlantillaItemNo').value,
            prc_license_no: document.getElementById('editPrcLicenseNo').value,
            employment_status: document.getElementById('editEmploymentStatus').value,
            years_in_service: years ? Number(years) : null,
            assigned_institution: institution,
            division: document.getElementById('editDivision').value,
            department: document.getElementById('editDepartment').value,
            advisory_class: document.getElementById('editAdvisory').value,
            grade_level: document.getElementById('editGradeLevel').value,
            educational_attainment: document.getElementById('editDegree').value,
            contact_number: document.getElementById('editContact').value
        };

        const middleName = document.getElementById('editMiddleName').value;
        const { error: metadataError } = await window.supabaseClient.auth.updateUser({
            data: { middle_name: middleName }
        });
        if (metadataError) {
            console.error('Middle name update failed:', metadataError);
            alert(`Could not update middle name: ${metadataError.message}`);
            return;
        }
        session.user.user_metadata = { ...session.user.user_metadata, middle_name: middleName };

        const { error } = await window.supabaseClient
            .from('profiles')
            .update(updatedData)
            .eq('id', session.user.id);

        if (error) {
            console.error('Principal profile update failed:', error);
            alert(`Could not update profile: ${error.message}`);
            return;
        }

        if (await loadProfile()) toggleModal(false);
    });

    if (await loadProfile() && new URLSearchParams(window.location.search).get('completeProfile') === '1') {
        toggleModal(true);
    }
}
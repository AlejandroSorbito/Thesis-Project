// Principal profile page: shows the signed-in principal's profile and lets them edit it.

const REQUIRED_HR_FIELDS = [
    'deped_employee_id',
    'plantilla_item_no',
    'prc_license_no',
    'employment_status',
    'year_started',
    'educational_attainment',
    'contact_number'
];

const EDIT_FIELDS = {
    editFirstName: 'first_name',
    editLastName: 'last_name',
    editDepedEmployeeId: 'deped_employee_id',
    editPlantillaItemNo: 'plantilla_item_no',
    editPrcLicenseNo: 'prc_license_no',
    editEmploymentStatus: 'employment_status',
    editInstitution: 'assigned_institution',
    editDivision: 'division',
    editDepartment: 'department',
    editAdvisory: 'advisory_class',
    editGradeLevel: 'grade_level',
    editDegree: 'educational_attainment',
    editContact: 'contact_number'
};

document.addEventListener('DOMContentLoaded', async () => {
    if (!window.supabaseClient) {
        console.error('Supabase client not loaded.');
        return;
    }

    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (sessionError || !session?.user) {
        console.error('No active session for the principal profile:', sessionError);
        return;
    }

    const user = session.user;
    let profile = null;

    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value || 'Not set';
    };

    const isFilled = (value) => value !== null && value !== undefined && String(value).trim() !== '';

    async function loadProfile() {
        const { data, error } = await window.supabaseClient
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if (error || !data) {
            console.error('Unable to load the principal profile:', error || 'No profile row found.');
            return false;
        }
        profile = data;

        const middleName = profile.middle_name || user.user_metadata?.middle_name;
        const fullName = [profile.first_name, middleName, profile.last_name].filter(Boolean).join(' ');
        const role = profile.role ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1) : 'Principal';

        setText('displayFullName', fullName || 'Principal');
        setText('displayRoleTitle', role);
        setText('displayEmail', user.email || profile.email);
        setText('displayEmployeeId', profile.deped_employee_id || profile.teacher_code);
        setText('displayPlantilla', profile.plantilla_item_no);
        setText('displayPrcLicense', profile.prc_license_no);
        setText('displayEmploymentStatus', profile.employment_status);
        setText('displayYearsService', window.yearStartedLabel(profile));
        setText('displayInstitution', profile.assigned_institution || profile.school);
        setText('displayDivision', profile.division);
        setText('displayDepartment', profile.department);
        setText('displayAdvisory', profile.advisory_class);
        setText('displayGradeLevel', profile.grade_level);
        setText('displayDegree', profile.educational_attainment);
        setText('displayContact', profile.contact_number);
        setText('displayLastLogin', user.last_sign_in_at
            ? new Date(user.last_sign_in_at).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })
            : null);

        const avatarImg = document.getElementById('profileImageDisplay');
        if (avatarImg) {
            const initialsName = `${profile.first_name || 'Principal'} ${profile.last_name || ''}`.trim();
            avatarImg.src = profile.avatar_url
                || `https://ui-avatars.com/api/?name=${encodeURIComponent(initialsName)}&background=0038A8&color=fff&size=128`;
        }

        const status = String(profile.verification_status || profile.account_status || profile.status || '').toLowerCase();
        const flag = String(profile.is_verified || profile.is_approved || profile.verified || '').toLowerCase();
        const isVerified = ['true', '1', 'yes'].includes(flag) || ['verified', 'approved'].includes(status);
        const badge = document.getElementById('verificationBadge');
        if (badge) {
            badge.textContent = isVerified ? 'Verified' : 'Pending Admin Verification';
            badge.className = `status-badge ${isVerified ? 'status-verified' : 'status-pending-verification'}`;
        }

        const reminder = document.getElementById('profileCompletionReminder');
        if (reminder) reminder.hidden = REQUIRED_HR_FIELDS.every((field) => isFilled(profile[field]));

        return true;
    }

    // Edit profile modal
    const editModal = document.getElementById('editProfileModal');
    const editForm = document.getElementById('editProfileForm');

    function openEditModal() {
        if (!editModal || !profile) return;
        Object.entries(EDIT_FIELDS).forEach(([inputId, column]) => {
            const input = document.getElementById(inputId);
            if (input) input.value = profile[column] || '';
        });
        document.getElementById('editInstitution').value = profile.assigned_institution || profile.school || '';
        document.getElementById('editMiddleName').value = profile.middle_name || user.user_metadata?.middle_name || '';
        document.getElementById('editYearStarted').value = window.yearStartedInputValue(profile);
        editModal.classList.add('active');
        document.body.style.overflow = 'hidden';
    }

    function closeEditModal() {
        if (!editModal) return;
        editModal.classList.remove('active');
        document.body.style.overflow = '';
    }

    document.getElementById('editProfileBtn')?.addEventListener('click', openEditModal);
    document.getElementById('completeProfileFromBanner')?.addEventListener('click', openEditModal);
    document.getElementById('closeEditModalBtn')?.addEventListener('click', closeEditModal);
    document.getElementById('cancelEditBtn')?.addEventListener('click', closeEditModal);
    editModal?.addEventListener('click', (e) => {
        if (e.target === editModal) closeEditModal();
    });

    editForm?.addEventListener('submit', async (e) => {
        e.preventDefault();

        const updates = {};
        Object.entries(EDIT_FIELDS).forEach(([inputId, column]) => {
            updates[column] = document.getElementById(inputId).value.trim();
        });
        const yearStarted = window.readYearStarted(document.getElementById('editYearStarted'));
        if (yearStarted.error) {
            await window.showMessage(yearStarted.error);
            document.getElementById('editYearStarted').focus();
            return;
        }
        updates.year_started = yearStarted.year;
        updates.years_in_service = yearStarted.year === null ? null : window.yearsInServiceFrom(yearStarted.year);

        const submitBtn = editForm.querySelector('button[type="submit"]');
        const submitLabel = submitBtn?.innerHTML;
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
        }

        try {
            // Middle name lives in auth metadata, not in the profiles table.
            const middleName = document.getElementById('editMiddleName').value.trim();
            const { error: metadataError } = await window.supabaseClient.auth.updateUser({
                data: { middle_name: middleName }
            });
            if (metadataError) throw metadataError;
            user.user_metadata = { ...user.user_metadata, middle_name: middleName };

            const { error } = await window.supabaseClient
                .from('profiles')
                .update(updates)
                .eq('id', user.id);
            if (error) throw error;
            window.logActivity?.('profile.update', 'Profile page');

            if (await loadProfile()) closeEditModal();
        } catch (err) {
            console.error('Principal profile update failed:', err);
            await window.showMessage(`Could not update profile: ${err.message || err}`);
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = submitLabel;
            }
        }
    });

    // Profile photo upload
    const photoInput = document.getElementById('avatarFileInput');
    const photoBtn = document.getElementById('updatePhotoBtn');
    const badgePhotoBtn = document.getElementById('avatarBadgeBtn');

    photoBtn?.addEventListener('click', () => photoInput?.click());
    badgePhotoBtn?.addEventListener('click', () => photoInput?.click());

    photoInput?.addEventListener('change', async () => {
        const file = photoInput.files?.[0];
        if (!file) return;

        if (file.size > 2 * 1024 * 1024) {
            await window.showMessage('File size exceeds 2MB limit. Please choose a smaller image.');
            photoInput.value = '';
            return;
        }
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            await window.showMessage('Invalid file format. Please upload a JPG, PNG, or WebP image.');
            photoInput.value = '';
            return;
        }

        const photoBtnLabel = photoBtn?.innerHTML;
        if (photoBtn) {
            photoBtn.disabled = true;
            photoBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading...';
        }
        if (badgePhotoBtn) badgePhotoBtn.disabled = true;

        try {
            const filePath = `${user.id}/avatar.${file.name.split('.').pop() || 'png'}`;
            const { error: uploadError } = await window.supabaseClient.storage
                .from('profile-pictures')
                .upload(filePath, file, { upsert: true, cacheControl: '3600' });
            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = window.supabaseClient.storage
                .from('profile-pictures')
                .getPublicUrl(filePath);

            const { error: dbError } = await window.supabaseClient
                .from('profiles')
                .update({ avatar_url: publicUrl })
                .eq('id', user.id);
            if (dbError) throw dbError;

            const avatarImg = document.getElementById('profileImageDisplay');
            if (avatarImg) avatarImg.src = `${publicUrl}?t=${Date.now()}`;
            window.logActivity?.('profile.photo', 'Profile page');
            await window.showMessage('Profile picture updated successfully!');
        } catch (err) {
            console.error('Profile photo upload failed:', err);
            await window.showMessage(`Upload failed: ${err.message || err}`);
        } finally {
            photoInput.value = '';
            if (photoBtn) {
                photoBtn.disabled = false;
                photoBtn.innerHTML = photoBtnLabel;
            }
            if (badgePhotoBtn) badgePhotoBtn.disabled = false;
        }
    });

    document.getElementById('refreshBtn')?.addEventListener('click', () => window.location.reload());
    document.getElementById('btnReviewActivityLog')?.addEventListener('click', () => {
        window.location.href = '../general/history.html?origin=principal';
    });

    if (await loadProfile() && new URLSearchParams(window.location.search).get('completeProfile') === '1') {
        openEditModal();
    }
});

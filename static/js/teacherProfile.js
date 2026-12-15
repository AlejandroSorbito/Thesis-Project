document.addEventListener('DOMContentLoaded', async () => {
    
    // Authenticate and get User Info
    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (sessionError) {
        console.error('Unable to verify the profile session:', sessionError);
        return;
    }
    if (!session) return;

    const userId = session.user.id;
    const userEmail = session.user.email;

    document.getElementById('display-email').innerText = userEmail || 'Not set';
    // Fetch Profile Data from Database
    async function loadProfile() {
        const { data: profile, error } = await window.supabaseClient
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .single();

        if (error || !profile) {
            console.error("Error fetching profile:", error || 'No profile row found.');
            return;
        }

        // Update the display text for core fields
        if (profile.first_name || profile.last_name) {
            document.getElementById('display-name').innerText = [profile.first_name, profile.middle_name || session.user.user_metadata?.middle_name, profile.last_name].filter(Boolean).join(' ');
        } else {
            document.getElementById('display-name').innerText = "New Teacher";
        }
        
        if (profile.role) {
            document.getElementById('display-role').innerText = profile.role.charAt(0).toUpperCase() + profile.role.slice(1);
        }

        // Inject data into display IDs, falling back to "Not set" if null
        document.getElementById('display-deped').innerText = profile.deped_employee_id || "Not set";
        document.getElementById('display-plantilla').innerText = profile.plantilla_item_no || "Not set";
        document.getElementById('display-prc').innerText = profile.prc_license_no || "Not set";
        document.getElementById('display-status').innerText = profile.employment_status || "Not set";
        document.getElementById('display-years').innerText = window.yearStartedLabel(profile) || "Not set";
        
        document.getElementById('display-institution').innerText = profile.assigned_institution || "Not set";
        document.getElementById('display-division').innerText = profile.division || "Not set";
        document.getElementById('display-department').innerText = profile.department || "Not set";
        document.getElementById('display-grade').innerText = profile.grade_level || "Not set";
        document.getElementById('display-advisory').innerText = profile.advisory_class || "Not set";
        
        document.getElementById('display-education').innerText = profile.educational_attainment || "Not set";
        document.getElementById('display-contact').innerText = profile.contact_number || "Not set";

        // Update Pill Badges in Header
        document.getElementById('display-department-pill').innerText = profile.department || "No Department";
        document.getElementById('display-advisory-pill').innerText = profile.advisory_class || "No Advisory";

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
            profile.year_started ?? profile.years_in_service,
            profile.educational_attainment,
            profile.contact_number
        ];
        document.getElementById('profileCompletionReminder').hidden = requiredHrFields.every(value => value !== null && value !== undefined && String(value).trim() !== '');

        // Avatar Image
        const avatarImg = document.getElementById('profileImageDisplay');
        if (avatarImg) {
            if (profile.avatar_url) {
                avatarImg.src = profile.avatar_url;
            } else {
                const initialsName = `${profile.first_name || 'Teacher'} ${profile.last_name || ''}`.trim();
                avatarImg.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(initialsName)}&background=0038A8&color=fff&size=128`;
            }
        }

        // Pre-fill the hidden form inputs for editing
        document.getElementById('input-firstName').value = profile.first_name || "";
        document.getElementById('input-middleName').value = profile.middle_name || session.user.user_metadata?.middle_name || "";
        document.getElementById('input-lastName').value = profile.last_name || "";
        document.getElementById('input-depedId').value = profile.deped_employee_id || "";
        document.getElementById('input-plantilla').value = profile.plantilla_item_no || "";
        document.getElementById('input-prc').value = profile.prc_license_no || "";
        document.getElementById('input-status').value = profile.employment_status || "";
        document.getElementById('input-year-started').value = window.yearStartedInputValue(profile);
        document.getElementById('input-institution').value = profile.assigned_institution || "";
        document.getElementById('input-division').value = profile.division || "";
        document.getElementById('input-department').value = profile.department || "";
        document.getElementById('input-gradeLevel').value = profile.grade_level || "";
        document.getElementById('input-advisory').value = profile.advisory_class || "";
        document.getElementById('input-education').value = profile.educational_attainment || "";
        document.getElementById('input-contact').value = profile.contact_number || "";
    }

    // Run immediately on page load
    await loadProfile();

    // Toggle the Edit Form
    const editBtn = document.getElementById('edit-profile-btn');
    const cancelBtn = document.getElementById('cancel-edit-btn');
    const editSection = document.getElementById('edit-profile-section');

    const openEditSection = () => {
        editSection.style.display = 'block';
        editSection.scrollIntoView({ behavior: 'smooth' });
    };

    editBtn?.addEventListener('click', openEditSection);
    document.getElementById('completeProfileFromBanner')?.addEventListener('click', openEditSection);

    cancelBtn?.addEventListener('click', () => {
        editSection.style.display = 'none';
    });

    if (new URLSearchParams(window.location.search).get('completeProfile') === '1') {
        openEditSection();
    }

    // Handle Form Submission
    const editForm = document.getElementById('editProfileForm');
    
    editForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const yearStarted = window.readYearStarted(document.getElementById('input-year-started'));
        if (yearStarted.error) {
            await window.showMessage(yearStarted.error);
            document.getElementById('input-year-started').focus();
            return;
        }

        // Gather all inputs
        const updatedData = {
            first_name: document.getElementById('input-firstName').value,
            last_name: document.getElementById('input-lastName').value,
            deped_employee_id: document.getElementById('input-depedId').value,
            plantilla_item_no: document.getElementById('input-plantilla').value,
            prc_license_no: document.getElementById('input-prc').value,
            employment_status: document.getElementById('input-status').value,
            year_started: yearStarted.year,
            years_in_service: yearStarted.year === null ? null : window.yearsInServiceFrom(yearStarted.year),
            assigned_institution: document.getElementById('input-institution').value,
            division: document.getElementById('input-division').value,
            department: document.getElementById('input-department').value,
            grade_level: document.getElementById('input-gradeLevel').value,
            advisory_class: document.getElementById('input-advisory').value,
            educational_attainment: document.getElementById('input-education').value,
            contact_number: document.getElementById('input-contact').value
        };

        const middleName = document.getElementById('input-middleName').value;
        const { error: metadataError } = await window.supabaseClient.auth.updateUser({
            data: { middle_name: middleName }
        });
        if (metadataError) {
            console.error("Middle name update failed:", metadataError);
            await window.showMessage("Could not update middle name: " + metadataError.message);
            return;
        }
        session.user.user_metadata = { ...session.user.user_metadata, middle_name: middleName };

        const { error } = await window.supabaseClient
            .from('profiles')
            .update(updatedData)
            .eq('id', userId);

        if (error) {
            console.error("Update failed:", error);
            await window.showMessage("Could not update profile: " + error.message);
        } else {
            window.logActivity?.('profile.update', 'Profile page');
            editSection.style.display = 'none';
            await loadProfile();
            await window.showMessage("Profile successfully updated!");
        }
    });

    // Photo Picker & Upload Operations
    const photoInput = document.getElementById('avatarFileInput');
    const updatePhotoBtn = document.getElementById('updatePhotoBtn');
    const imageDisplay = document.getElementById('profileImageDisplay');

    updatePhotoBtn?.addEventListener('click', () => photoInput?.click());

    photoInput?.addEventListener('change', async function () {
        if (!this.files || !this.files[0]) return;
        const file = this.files[0];

        // Validate size (<= 2MB)
        if (file.size > 2 * 1024 * 1024) {
            await window.showMessage("File size exceeds 2MB limit. Please choose a smaller image.");
            this.value = '';
            return;
        }

        // Validate MIME type
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.type)) {
            await window.showMessage("Invalid file format. Please upload a JPG, PNG, or WebP image.");
            this.value = '';
            return;
        }

        const originalBtnText = updatePhotoBtn ? updatePhotoBtn.innerHTML : '';
        if (updatePhotoBtn) {
            updatePhotoBtn.disabled = true;
            updatePhotoBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Uploading...`;
        }

        try {
            const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
            if (sessionError || !session?.user?.id) {
                await window.showMessage("Session expired. Please log in again.");
                return;
            }

            const fileExt = file.name.split('.').pop() || 'png';
            const filePath = `${session.user.id}/avatar.${fileExt}`;

            const { error: uploadError } = await window.supabaseClient.storage
                .from('profile-pictures')
                .upload(filePath, file, { upsert: true, cacheControl: '3600' });

            if (uploadError) {
                console.error("Storage upload error:", uploadError);
                await window.showMessage("Upload failed: " + uploadError.message);
                return;
            }

            const { data: { publicUrl } } = window.supabaseClient.storage
                .from('profile-pictures')
                .getPublicUrl(filePath);

            const { error: dbError } = await window.supabaseClient
                .from('profiles')
                .update({ avatar_url: publicUrl })
                .eq('id', session.user.id);

            if (dbError) {
                console.error("Database update error:", dbError);
                await window.showMessage("Failed to save profile picture: " + dbError.message);
                return;
            }

            if (imageDisplay) {
                imageDisplay.src = publicUrl + '?t=' + Date.now();
            }
            window.logActivity?.('profile.photo', 'Profile page');
            await window.showMessage("Profile picture updated successfully!");
        } catch (err) {
            console.error("Unexpected error during photo upload:", err);
            await window.showMessage("An unexpected error occurred during upload.");
        } finally {
            photoInput.value = '';
            if (updatePhotoBtn) {
                updatePhotoBtn.disabled = false;
                updatePhotoBtn.innerHTML = originalBtnText;
            }
        }
    });
});
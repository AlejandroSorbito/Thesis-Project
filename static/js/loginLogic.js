const loginForm = document.getElementById('loginForm');

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    const roleSelect = document.getElementById('role');
    const selectedDashboard = roleSelect ? (
        roleSelect.value.includes('/') 
            ? (roleSelect.options[roleSelect.selectedIndex]?.text || '') 
            : roleSelect.value
    ) : '';

    const { data, error } = await window.supabaseClient.auth.signInWithPassword({
        email: email,
        password: password,
    });

    if (error) {
        console.error("Login failed:", error.message);
        await window.showMessage("Error: " + error.message);
        return;
    }

    // Pull verified profile information from security environment
    const { profile, error: profileError } = await window.loadAccount(data.user.id);

    if (profileError || !profile) {
        console.error("Could not load profile:", profileError ? profileError.message : "no profile row found");
        await window.showMessage("Login succeeded, but we couldn't find your profile. Please contact an administrator.");
        return;
    }

    const normalizedRole = (profile.role || '').trim().toLowerCase();
    sessionStorage.setItem('kandili_user_role', normalizedRole);

    let targetDashboard = null;
    if (normalizedRole === 'admin') {
        targetDashboard = '../admin/admindashboard.html';
    } else if (window.isUnapprovedAccount(profile)) {
        targetDashboard = 'account-pending.html';
    } else if (normalizedRole === 'principal') {
        targetDashboard = '../principal/principaldashboard.html';
    } else if (normalizedRole === 'teacher') {
        targetDashboard = '../teacher/teacherdashboard.html';
    } else {
        console.error("Unknown or unauthorized user role:", profile.role);
        await window.showMessage("Unauthorized role. Please contact an administrator.");
        await window.supabaseClient.auth.signOut();
        return;
    }

    // STRICT CROSS-VERIFICATION VALIDATION
    const normalizedSelection = (selectedDashboard || '').trim().toLowerCase();
    if (normalizedSelection && normalizedSelection !== normalizedRole) {
        console.warn(`Role Mismatch: Selected "${normalizedSelection}" but database dictates "${normalizedRole}".`);
        await window.showMessage("Login Error: The selected role does not match your authorized account profile details.");
        await window.supabaseClient.auth.signOut();
        return;
    }

    window.location.href = targetDashboard;
});
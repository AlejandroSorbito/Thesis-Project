async function handleLogout(event) {
    if (event) event.preventDefault();
    
    const confirmLogout = await window.askConfirm('Are you sure you want to log out?', { confirmLabel: 'Log out' });
    if (!confirmLogout) return false;

    try {
        const { error } = await window.supabaseClient.auth.signOut();
        if (error) {
            console.error("Logout error:", error.message);
            await window.showMessage("Error signing out: " + error.message);
        }
    } catch (err) {
        console.error("Unexpected logout failure:", err);
    } finally {
    // Deterministic: works from any /kandili/*/ page
    window.location.href = '/kandili/general/login.html';
}
}

// Global window alias so inline onclick="return kandiliLogout(event)" or onclick="kandiliLogout()" works seamlessly
window.kandiliLogout = handleLogout;

document.addEventListener('DOMContentLoaded', () => {
    const logoutElements = document.querySelectorAll('#logoutLink, .btn-logout, a[href="login.html"], #sidebarLogoutBtn, .link-logout');
    logoutElements.forEach(element => {
        element.removeAttribute('onclick');
        element.addEventListener('click', handleLogout);
    });
});
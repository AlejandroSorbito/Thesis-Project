// Admin dashboard: the signed-in admin's name in the welcome banner. The rest of
// the page is in js/superadminLogic.js and the scripts for each section.
document.addEventListener('DOMContentLoaded', loadAdminWelcomeProfile);

async function loadAdminWelcomeProfile() {
    const nameEl = document.getElementById('adminFullName');
    if (!nameEl || !window.supabaseClient) return;

    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session?.user) return;

        const { data: profile, error } = await window.supabaseClient
            .from('profiles')
            .select('first_name, last_name')
            .eq('id', session.user.id)
            .single();

        if (!error && profile) {
            const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
            if (fullName) {
                nameEl.textContent = fullName;
            }
        }
    } catch (err) {
        console.error('Failed to load admin profile name:', err);
    }
}

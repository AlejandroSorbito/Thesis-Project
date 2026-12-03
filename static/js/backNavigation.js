// Back button on shared pages: return to the dashboard for the user's role.
(function () {
    const DASHBOARDS = {
        teacher: '../teacher/teacherdashboard.html',
        principal: '../principal/principaldashboard.html',
        admin: '../admin/admindashboard.html'
    };

    async function resolveRole() {
        const cached = sessionStorage.getItem('kandili_user_role')
            || new URLSearchParams(window.location.search).get('origin');
        if (cached || !window.supabaseClient) return cached;

        try {
            const { data: { session } } = await window.supabaseClient.auth.getSession();
            if (!session?.user?.id) return null;

            const { data: profile } = await window.supabaseClient
                .from('profiles')
                .select('role')
                .eq('id', session.user.id)
                .single();
            if (profile?.role) sessionStorage.setItem('kandili_user_role', profile.role);
            return profile?.role || null;
        } catch (err) {
            console.warn('Role check error:', err);
            return null;
        }
    }

    const backBtn = document.getElementById('navBackBtn') || document.getElementById('btnBackDashboard');
    if (!backBtn) return;

    backBtn.removeAttribute('onclick');
    backBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();

        const role = ((await resolveRole()) || '').trim().toLowerCase();
        const fallback = window.location.pathname.includes('/principal/') ? 'principal' : 'teacher';
        window.location.href = DASHBOARDS[role] || DASHBOARDS[fallback];
    });
})();

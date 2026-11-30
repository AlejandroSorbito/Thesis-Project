document.addEventListener('DOMContentLoaded', async () => {
    const pendingUserId = localStorage.getItem('kandili_profile_completion_pending');
    const modal = document.getElementById('profileCompletionModal');
    if (!pendingUserId || !modal) return;

    sessionStorage.setItem('kandili_profile_completion_prompt_active', 'true');

    const finishPrompt = () => {
        sessionStorage.removeItem('kandili_profile_completion_prompt_active');
        document.dispatchEvent(new CustomEvent('kandili:profile-prompt-closed'));
    };

    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (sessionError) {
        console.error('Unable to check the profile completion prompt session:', sessionError);
        finishPrompt();
        return;
    }

    if (!session || session.user.id !== pendingUserId) {
        finishPrompt();
        return;
    }

    const { data: profile, error: profileError } = await window.supabaseClient
        .from('profiles')
        .select('role')
        .eq('id', session.user.id)
        .single();

    if (profileError || !profile) {
        console.error('Unable to load the role for the profile completion prompt:', profileError);
        finishPrompt();
        return;
    }

    const profileRoutes = {
        teacher: '../teacher/teacherprofilepage.html?origin=teacher&completeProfile=1',
        principal: '../principal/principalprofilepage.html?origin=principal&completeProfile=1'
    };
    const profileRoute = profileRoutes[profile.role];
    if (!profileRoute) {
        localStorage.removeItem('kandili_profile_completion_pending');
        finishPrompt();
        return;
    }

    const closeButton = document.getElementById('remindProfileLaterBtn');
    const completeButton = document.getElementById('completeProfileNowBtn');

    closeButton?.addEventListener('click', () => {
        localStorage.removeItem('kandili_profile_completion_pending');
        modal.classList.remove('active');
        finishPrompt();
    });

    completeButton?.addEventListener('click', () => {
        localStorage.removeItem('kandili_profile_completion_pending');
        window.location.href = profileRoute;
    });

    modal.classList.add('active');
});

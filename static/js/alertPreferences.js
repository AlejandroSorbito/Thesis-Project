// The alerts a person can turn off on the Settings page. The choice is kept in
// this browser, per account.
//
//   notifAssessment  the "assessment due" pop-up on the teacher dashboard
//   notifWorkload    the high-workload notice on the teacher dashboard
//   notifBurnout     the high burnout risk notice on the teacher dashboard
//   notifMessages    the unread count beside Messages on the dashboards

(function () {
    const key = (userId, id) => `kandili_alert_${id}_${userId}`;

    window.alertEnabled = (userId, id) => localStorage.getItem(key(userId, id)) !== 'false';
    window.setAlertEnabled = (userId, id, on) => localStorage.setItem(key(userId, id), String(Boolean(on)));

    // Unread message count beside the sidebar's Messages link.
    document.addEventListener('DOMContentLoaded', async () => {
        const link = document.querySelector('.app-sidebar a[href*="general/message.html"]');
        if (!link || !window.supabaseClient) return;
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session || !window.alertEnabled(session.user.id, 'notifMessages')) return;
        const { count, error } = await window.supabaseClient
            .from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('recipient_id', session.user.id)
            .eq('is_read', false);
        if (error || !count) return;
        const badge = document.createElement('span');
        badge.className = 'sidebar-unread';
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.setAttribute('aria-label', `${count} unread`);
        badge.style.cssText = 'margin-left:auto; background:#c8102e; color:#fff; border-radius:999px; padding:0.1rem 0.5rem; font-size:0.72rem; font-weight:700;';
        link.appendChild(badge);
    });
})();
